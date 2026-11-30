import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import net from 'node:net';
import { once } from 'node:events';

const loopback = '127.0.0.1';
export const profile = { latencyMs: 30, downMbps: 10, upMbps: 2 };

export async function shape(routes) {
  // One serialization clock per direction, shared by control and media sockets.
  const lanes = Object.fromEntries(['up', 'down'].map((dir) => [dir, { freeAt: 0, queue: [], timer: null }]));
  function schedule(dir, bytes, write) {
    const lane = lanes[dir];
    lane.freeAt = Math.max(lane.freeAt, performance.now()) + bytes / (profile[dir + 'Mbps'] * 125);
    lane.queue.push({ at: lane.freeAt + profile.latencyMs, write });
    function pump() {
      while (lane.queue.length && lane.queue[0].at <= performance.now()) lane.queue.shift().write();
      lane.timer = lane.queue.length
        ? setTimeout(pump, Math.max(1, Math.ceil(lane.queue[0].at - performance.now())))
        : null;
    }
    if (!lane.timer) pump();
  }
  const servers = [],
    sockets = new Set(),
    counters = {};
  async function close() {
    for (const lane of Object.values(lanes)) {
      clearTimeout(lane.timer);
      lane.queue.length = 0;
    }
    for (const socket of sockets) socket.destroy();
    await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))));
  }
  try {
    for (const [name, listen, target] of routes) {
      const count = (counters[name] = { connections: 0, up: 0, down: 0 });
      const server = net.createServer({ allowHalfOpen: true }, (client) => {
        const upstream = net.connect({ host: loopback, port: target, allowHalfOpen: true });
        count.connections++;
        for (const socket of [client, upstream]) {
          sockets.add(socket);
          socket.setNoDelay(true);
          socket.on('error', () => {
            client.destroy();
            upstream.destroy();
          });
          socket.on('close', () => sockets.delete(socket));
        }
        function pipe(source, dest, dir) {
          let pending = 0,
            ended = false;
          source.on('data', (data) => {
            for (let offset = 0; offset < data.length; offset += 1500) {
              const chunk = data.subarray(offset, offset + 1500);
              pending += chunk.length;
              schedule(dir, chunk.length, () => {
                pending -= chunk.length;
                if (dest.destroyed) return;
                dest.write(chunk);
                count[dir] += chunk.length;
                if (!pending && ended) dest.end();
                else if (pending < 65536 && !dest.writableNeedDrain) source.resume();
              });
            }
            if (pending >= 131072 || dest.writableNeedDrain) source.pause();
          });
          dest.on('drain', () => {
            if (pending < 131072) source.resume();
          });
          source.on('end', () => {
            ended = true;
            if (!pending && !dest.destroyed) dest.end();
          });
        }
        pipe(client, upstream, 'up');
        pipe(upstream, client, 'down');
      });
      servers.push(server);
      server.listen(listen, loopback);
      await once(server, 'listening');
    }
    return { snapshot: () => structuredClone(counters), close };
  } catch (error) {
    await close();
    throw error;
  }
}

export async function calibrate(target, proxy) {
  const size = 256000;
  const payload = randomBytes(size);
  const sink = net.createServer((socket) => {
    socket.setNoDelay(true);
    let pending = 0;
    socket.on('data', (chunk) => {
      if (!pending) {
        if (chunk[0] === 1) {
          socket.write(Buffer.alloc(1));
          return;
        }
        if (chunk[0] === 2) {
          socket.write(payload);
          return;
        }
        pending = size;
        chunk = chunk.subarray(1);
      }
      const offset = size - pending;
      assert(
        chunk.equals(payload.subarray(offset, offset + chunk.length)),
        'Upload bytes changed or reordered',
      );
      pending -= chunk.length;
      if (!pending) socket.write(Buffer.alloc(1));
    });
  });
  sink.listen(target, loopback);
  await once(sink, 'listening');
  let link, socket;
  try {
    link = await shape([['probe', proxy, target]]);
    socket = net.connect(proxy, loopback);
    await once(socket, 'connect');
    socket.setNoDelay(true);
    async function transfer(command, request, response) {
      const bytes = request === 1 ? Buffer.from([command]) : Buffer.concat([Buffer.from([command]), payload]);
      let received = 0;
      const start = performance.now();
      socket.write(bytes);
      while (received < response) {
        const [chunk] = await once(socket, 'data');
        if (response > 1)
          assert(
            chunk.equals(payload.subarray(received, received + chunk.length)),
            'Download bytes changed or reordered',
          );
        received += chunk.length;
      }
      return performance.now() - start;
    }
    const rttsMs = [];
    for (let i = 0; i < 5; i++) rttsMs.push(await transfer(1, 1, 1));
    const median = [...rttsMs].sort((a, b) => a - b)[2];
    const downMs = await transfer(2, 1, size),
      upMs = await transfer(3, size + 1, 1);
    const mbps = (ms) => (size * 8) / (ms - median) / 1000;
    return {
      rttsMs,
      bytesPerTransfer: size,
      upMs,
      downMs,
      upMbps: mbps(upMs),
      downMbps: mbps(downMs),
      counters: link.snapshot(),
    };
  } finally {
    socket?.destroy();
    await link?.close();
    await new Promise((resolve) => sink.close(resolve));
  }
}
