import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const port = Number(process.env.PORT ?? 4175);
const dist = await realpath(resolve(root, 'babylon/dist'));
const privateMode = process.argv.includes('--private');
const pack = privateMode && process.env.KUSNEMAN_PACK ? await realpath(process.env.KUSNEMAN_PACK) : null;
const inside = (base, path) => {
  const rel = relative(base, path);
  return !rel || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`));
};
if (privateMode && (!pack || inside(root, pack)))
  throw new Error('Set KUSNEMAN_PACK to a generated asset directory outside this checkout.');
const files = new Set(['courier.json', 'stage-original.glb', 'title.wav', 'intro.mp4', 'kusne-head.webp']);
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.glb': 'model/gltf-binary',
  '.json': 'application/json',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
};

function byteRange(header, size) {
  if (header === undefined) return undefined;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || size === 0 || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start <= end ? { start, end } : null;
}

const server = createServer(async (req, res) => {
  const fail = (code, headers = {}) => {
    res.writeHead(code, headers);
    res.end();
  };
  const origin = `http://127.0.0.1:${server.address().port}`;
  if (`http://${req.headers.host}` !== origin) return fail(403);
  if (req.method !== 'GET' && req.method !== 'HEAD') return fail(405);
  try {
    const path = decodeURIComponent(new URL(req.url, origin).pathname);
    const isPack = path.startsWith('/__private/');
    const name = isPack ? path.slice('/__private/'.length) : path === '/' ? 'index.html' : path.slice(1);
    if (isPack && (!pack || !files.has(name))) return fail(404);
    const base = isPack ? pack : dist;
    const file = await realpath(resolve(base, name));
    if (!inside(base, file) || (isPack && file !== resolve(pack, name))) return fail(404);
    const info = await stat(file);
    if (!info.isFile()) return fail(404);
    const ext = extname(file);
    const media = ext === '.mp4' || ext === '.wav';
    const range = media && req.method === 'GET' ? byteRange(req.headers.range, info.size) : undefined;
    if (range === null) return fail(416, { 'Content-Range': `bytes */${info.size}` });
    res.writeHead(range ? 206 : 200, {
      'Content-Type': mime[ext] ?? 'application/octet-stream',
      'Content-Length': range ? range.end - range.start + 1 : info.size,
      ...(media && { 'Accept-Ranges': 'bytes' }),
      ...(range && { 'Content-Range': `bytes ${range.start}-${range.end}/${info.size}` }),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Content-Security-Policy':
        "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
    });
    if (req.method === 'HEAD') return res.end();
    const stream = createReadStream(file, range);
    res.on('close', () => stream.destroy());
    stream.on('error', () => res.destroy())
      .pipe(res);
  } catch {
    fail(404);
  }
});
server.listen(port, '127.0.0.1', () => {
  console.log(`http://127.0.0.1:${server.address().port}/${privateMode ? '?art=original' : ''}`);
});
