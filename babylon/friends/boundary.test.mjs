import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { test } from 'node:test';
import { WebSocket } from 'ws';
import { inputMessage, answerSdp } from './protocol.mjs';
import { start } from './server.mjs';
import { settings } from './settings.mjs';

const local = settings(['--port', '19182', '--media-port', '19183']);

test('launcher hands off the exact link in a private file, never in stdout', async () => {
  const child = spawn(process.execPath, ['server.mjs', '--port', '19328', '--media-port', '19329'], {
    cwd: new URL('.', import.meta.url),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const closed = once(child, 'close');
  let file;
  try {
    const [line] = await Promise.race([
      once(child.stdout, 'data'),
      closed.then(() => {
        throw Error('Test launcher exited early');
      }),
    ]);
    const output = line.toString().trim();
    assert(output.startsWith('Private invitation file: ') && !output.includes('#invite='));
    file = output.slice('Private invitation file: '.length);
    const contents = await readFile(file, 'utf8');
    assert(
      /^http:\/\/127\.0\.0\.1:19328\/#invite=[A-Za-z0-9_-]{43}$/.test(contents) &&
        contents === contents.trim(),
    );
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    assert.equal((await stat(dirname(file))).mode & 0o777, 0o700);
  } finally {
    child.kill();
    await closed;
  }
  await assert.rejects(stat(file), { code: 'ENOENT' });
});

test('only game controls and private relay candidates cross the seat boundary', () => {
  for (const msg of [
    { type: 'key', code: 'F12', down: true },
    { type: 'key', code: 'KeyA', down: 1 },
    { type: 'url' },
    { type: 'touch', points: [{ id: 0, x: 1.01, y: 0 }] },
    {
      type: 'touch',
      points: [
        { id: 2, x: 0, y: 0 },
        { id: 2, x: 1, y: 1 },
      ],
    },
  ])
    assert.throws(() => inputMessage(msg));
  const keys = { type: 'key', code: 'ArrowRight', down: true };
  assert.deepEqual(inputMessage({ ...keys, arbitrary: 'discarded' }), keys);
  const sdp = [
    'v=0',
    'm=audio 9 UDP/TLS/RTP/SAVPF 111',
    'm=video 9 UDP/TLS/RTP/SAVPF 96',
    'c=IN IP4 192.0.2.1',
    'a=candidate:1 1 udp 100 192.0.2.1 12345 typ relay',
  ].join('\r\n');
  assert.equal(answerSdp({ type: 'answer', sdp }), sdp);
  for (const bad of [
    sdp.replace('typ relay', 'typ host'),
    sdp.replaceAll('192.0.2.1', '127.0.0.1'),
    sdp.replace('m=audio', 'm=application'),
    sdp + '\r\na=remote-candidates:1 127.0.0.1 80',
  ])
    assert.throws(() => answerSdp({ type: 'answer', sdp: bad }));
});

test('only viewer resources, configured hostname, same origin and valid invites are admitted', async (t) => {
  const service = await start(local);
  t.after(() => service.close());
  for (const path of ['/', '/client.js', '/style.css'])
    assert.equal((await fetch(local.origin + path)).status, 200);
  for (const path of [
    '/__private/courier.json',
    '/__private/opening-full.mp4',
    '/assets/index.js',
    '/game.mjs',
    '/seat',
    '/index.html',
  ])
    assert.equal((await fetch(local.origin + path)).status, 404);
  assert.equal((await fetch(local.origin, { method: 'POST' })).status, 405);
  assert.equal((await fetch(local.origin.replace('127.0.0.1', 'localhost'))).status, 403);
  const endpoint = local.origin.replace('http:', 'ws:') + '/seat';
  const wrongOrigin = new WebSocket(endpoint, { origin: 'http://another.example' });
  const [error] = await once(wrongOrigin, 'error');
  assert.match(error.message, /403/);
  const ws = new WebSocket(endpoint, { origin: local.origin });
  await once(ws, 'open');
  ws.send(JSON.stringify({ type: 'join', token: 'not an invite' }));
  const [data] = await once(ws, 'message');
  assert.match(JSON.parse(data).message, /inválida/);
  await once(ws, 'close');
});

test('tailnet mode requires a matching Serve login for the landing and the socket', async (t) => {
  const config = {
    ...local,
    origin: 'https://game.example.ts.net:8452',
    friends: new Set(['player@example.test']),
  };
  const service = await start(config);
  t.after(() => service.close());
  assert.equal((await fetch(local.origin)).status, 403);
  assert.equal(
    (await fetch(local.origin, { headers: { 'Tailscale-User-Login': 'other@example.test' } })).status,
    403,
  );
  assert.equal(
    (await fetch(local.origin, { headers: { 'Tailscale-User-Login': 'player@example.test' } })).status,
    200,
  );
  const ws = new WebSocket(local.origin.replace('http:', 'ws:') + '/seat', { origin: config.origin });
  assert.match((await once(ws, 'error'))[0].message, /403/);
  const unverified = new WebSocket(local.origin.replace('http:', 'ws:') + '/seat', {
    origin: config.origin,
    headers: { 'Tailscale-User-Login': 'player@example.test' },
  });
  await once(unverified, 'open');
  const token = new URLSearchParams(new URL(service.invite).hash.slice(1)).get('invite');
  unverified.send(JSON.stringify({ type: 'join', token }));
  assert.match(JSON.parse((await once(unverified, 'message'))[0]).message, /identidad/);
  await once(unverified, 'close');
});
