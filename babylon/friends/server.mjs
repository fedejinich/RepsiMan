import { spawn } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { openGame } from './game.mjs';
import { answerSdp, inputMessage } from './protocol.mjs';
import { allowsRequest, checkMediaBind, settings, verifiedSeat } from './settings.mjs';

const relay = fileURLToPath(new URL('node_modules/.bin/friends-turn', import.meta.url));
const randomSecret = () => randomBytes(32).toString('base64url');
const sameSecret = (text, secret) =>
  typeof text === 'string' &&
  Buffer.byteLength(text) === secret.length &&
  timingSafeEqual(Buffer.from(text), Buffer.from(secret));

async function withRelay(config, signal, onExit, run) {
  const password = randomSecret();
  const address = `${config.mediaIP}:${config.mediaPort}`;
  const child = spawn(relay, ['-listen', address], {
    env: { FRIENDS_TURN_PASSWORD: password },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const closed = once(child, 'close');
  // A failed spawn also emits close. Consume the error here so shutdown still settles.
  closed.catch(() => {});
  const stop = () => child.kill();
  signal.addEventListener('abort', stop, { once: true });
  try {
    if (signal.aborted) throw Error('Seat closed');
    const ready = await Promise.race([
      once(child.stdout, 'data'),
      closed.then(() => {
        throw Error('Media relay exited');
      }),
    ]);
    if (ready[0].toString().trim() !== 'ready') throw Error('Unexpected relay status');
    signal.removeEventListener('abort', stop);
    closed.then(onExit, onExit);
    await run({ urls: `turn:${address}?transport=tcp`, username: 'seat', credential: password });
  } finally {
    signal.removeEventListener('abort', stop);
    stop();
    await closed.catch(() => {});
  }
}

export async function start(config, launch = openGame) {
  await checkMediaBind(config);
  const token = randomSecret();
  const files = new Map();
  for (const [route, name, mime] of [
    ['/', 'index.html', 'text/html'],
    ['/client.js', 'client.js', 'text/javascript'],
    ['/style.css', 'style.css', 'text/css'],
  ])
    files.set(route, [await readFile(new URL(`viewer/${name}`, import.meta.url)), `${mime}; charset=utf-8`]);
  const allowed = (req) => allowsRequest(config, req);
  const server = createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), display-capture=(), geolocation=()');
    if (!allowed(req)) {
      res.writeHead(403).end();
      return;
    }
    if (!['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(405).end();
      return;
    }
    const file = files.get(req.url);
    if (!file) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': file[1] }).end(req.method === 'HEAD' ? undefined : file[0]);
  });
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 36 * 1024, perMessageDeflate: false });
  let occupied = null,
    starts = [];
  server.on('upgrade', (req, socket, head) => {
    if (
      !allowed(req) ||
      req.headers.origin !== config.origin ||
      req.url !== '/seat' ||
      sockets.clients.size >= 12
    ) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    sockets.handleUpgrade(req, socket, head, (ws) => sockets.emit('connection', ws, req));
  });
  sockets.on('connection', (ws, req) => {
    const controller = new AbortController();
    const { signal } = controller;
    const send = (data) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data));
    };
    let state = 'join',
      game,
      queue = Promise.resolve(),
      pending = 0,
      alive = true,
      lastInput = Date.now();
    let windowAt = lastInput,
      received = 0;
    const timer = setTimeout(() => fail('Expiró el tiempo para entrar.'), 5000);
    const heartbeat = setInterval(() => {
      if (!alive || Date.now() - lastInput > 5 * 60000) {
        ws.terminate();
        return;
      }
      alive = false;
      ws.ping();
    }, 15000);
    ws.on('pong', () => {
      alive = true;
    });
    ws.on('error', () => ws.terminate());
    ws.once('close', () => {
      clearTimeout(timer);
      clearInterval(heartbeat);
      controller.abort();
    });
    function fail(message, code) {
      if (signal.aborted) return;
      send({ type: 'error', message, code });
      controller.abort();
      ws.close(1000);
    }
    let bootTimer;
    async function session() {
      bootTimer = setTimeout(() => fail('No se pudo iniciar la transmisión.'), 45000);
      const limit = setTimeout(() => fail('Terminó el turno.'), 30 * 60000);
      try {
        await withRelay(
          config,
          signal,
          () => fail('Se cortó el enlace de medios.'),
          async (turn) => {
            game = await launch({ turn, signal, onFailure: () => fail('Se cortó la transmisión.') });
            try {
              if (signal.aborted) return;
              state = 'answer';
              const guestTurn = config.guestMediaAddress
                ? { ...turn, urls: `turn:${config.guestMediaAddress}?transport=tcp` }
                : turn;
              send({ type: 'offer', sdp: game.offer, turn: guestTurn });
              await once(signal, 'abort');
            } finally {
              await game.close();
            }
          },
        );
      } catch (error) {
        if (!signal.aborted) {
          console.error('Seat failed:', error.message);
          fail('No se pudo iniciar la consola privada.');
        }
      } finally {
        clearTimeout(bootTimer);
        clearTimeout(limit);
        occupied = null;
      }
    }
    ws.on('message', async (data, binary) => {
      if (signal.aborted) return;
      try {
        if (binary) throw Error();
        const msg = JSON.parse(data.toString());
        if (state === 'join') {
          if (msg?.type !== 'join' || !sameSecret(msg.token, token)) {
            fail('Invitación inválida.', 'invite-mismatch');
            return;
          }
          state = 'verifying';
          if (!(await verifiedSeat(config, req))) {
            fail('No se pudo verificar tu identidad de Tailscale.');
            return;
          }
          if (signal.aborted) return;
          clearTimeout(timer);
          if (occupied) {
            fail('La consola está ocupada. Probá en un rato.');
            return;
          }
          const now = Date.now();
          starts = starts.filter((time) => now - time < 60000);
          if (starts.length >= 8) {
            fail('Muchas partidas seguidas. Probá en un minuto.');
            return;
          }
          starts.push(now);
          state = 'boot';
          occupied = session();
          return;
        }
        if (state === 'answer') {
          const sdp = answerSdp(msg);
          state = 'connecting';
          queue = game
            .answer(sdp)
            .then(() => {
              state = 'play';
              clearTimeout(bootTimer);
            })
            .catch(() => fail('No se pudo conectar el video.'));
          return;
        }
        const now = Date.now();
        if (now - windowAt >= 1000) {
          windowAt = now;
          received = 0;
        }
        if (!['play', 'connecting'].includes(state) || pending >= 32 || ++received > 120) throw Error();
        const input = inputMessage(msg);
        lastInput = now;
        pending++;
        queue = queue
          .then(() => {
            if (!signal.aborted) return game.input(input);
          })
          .catch(() => fail('Se perdió el control de la consola.'))
          .finally(() => pending--);
      } catch {
        fail('Entrada de consola inválida.');
      }
    });
  });
  server.listen(config.webPort, '127.0.0.1');
  await once(server, 'listening');
  return {
    invite: `${config.origin}/#invite=${token}`,
    async close() {
      const done = once(server, 'close');
      server.close();
      for (const ws of sockets.clients) ws.terminate();
      await done;
      await occupied;
      sockets.close();
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = settings();
  const service = await start(config);
  const directory = await mkdtemp(join(tmpdir(), 'kusneman-invite-'));
  const file = join(directory, 'invitation.txt');
  try {
    await writeFile(file, service.invite, { mode: 0o600, flag: 'wx' });
  } catch (error) {
    await service.close();
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
  console.log(`Private invitation file: ${file}`);
  if (config.origin.startsWith('https:')) {
    console.log(
      `Serve is not changed. Expected HTTPS proxy to http://127.0.0.1:${config.webPort}, tailnet media TCP ${config.mediaPort}.`,
    );
    if (config.mediaServeCommand)
      console.log(`Manual tailnet media forward required: ${config.mediaServeCommand}`);
  }
  let stopping = false;
  const stop = () => {
    if (!stopping) {
      stopping = true;
      void service.close().finally(() => rm(directory, { recursive: true, force: true }));
    }
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
