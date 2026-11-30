import { once } from 'node:events';
import { createServer, request } from 'node:http';
import { connect } from 'node:net';

// Mount the test-only AudioWorklet at the viewer's own origin without relaxing its CSP.
// All other HTTP requests and the WebSocket handshake retain the browser's Host/Origin.
export async function meterRoute(listen, target, meter) {
  const loopback = '127.0.0.1';
  const server = createServer((req, res) => {
    if (req.url === '/qa-meter.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(meter);
      return;
    }
    const forward = request(
      { hostname: loopback, port: target, method: req.method, path: req.url, headers: req.headers },
      (reply) => {
        res.writeHead(reply.statusCode, reply.headers);
        reply.pipe(res);
      },
    );
    forward.on('error', () => res.destroy());
    req.pipe(forward);
  });
  const sockets = new Set();
  server.on('connection', (s) => {
    sockets.add(s);
    s.once('close', () => sockets.delete(s));
  });
  server.on('upgrade', (req, socket, head) => {
    const upstream = connect(target, loopback);
    socket.once('close', () => upstream.destroy());
    upstream.once('close', () => socket.destroy());
    upstream.on('error', () => socket.destroy());
    socket.on('error', () => upstream.destroy());
    const headers = [];
    for (let i = 0; i < req.rawHeaders.length; i += 2)
      headers.push(req.rawHeaders[i] + ': ' + req.rawHeaders[i + 1]);
    upstream.write([`${req.method} ${req.url} HTTP/${req.httpVersion}`, ...headers, '', ''].join('\r\n'));
    if (head.length) upstream.write(head);
    socket.pipe(upstream).pipe(socket);
  });
  server.listen(listen, loopback);
  await once(server, 'listening');
  return async () => {
    for (const s of sockets) s.destroy();
    await new Promise((resolve) => server.close(resolve));
  };
}
