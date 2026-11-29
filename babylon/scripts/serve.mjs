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
const files = new Set(['courier.json', 'stage-original.glb', 'title.wav']);
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.glb': 'model/gltf-binary',
  '.json': 'application/json',
  '.wav': 'audio/wav',
};

createServer(async (req, res) => {
  const fail = (code) => {
    res.writeHead(code);
    res.end();
  };
  if (req.headers.host !== `127.0.0.1:${port}`) return fail(403);
  if (req.method !== 'GET' && req.method !== 'HEAD') return fail(405);
  try {
    const path = decodeURIComponent(new URL(req.url, `http://127.0.0.1:${port}`).pathname);
    const isPack = path.startsWith('/__private/');
    const name = isPack ? path.slice('/__private/'.length) : path === '/' ? 'index.html' : path.slice(1);
    if (isPack && (!pack || !files.has(name))) return fail(404);
    const base = isPack ? pack : dist;
    const file = await realpath(resolve(base, name));
    if (!inside(base, file) || (isPack && file !== resolve(pack, name)) || !(await stat(file)).isFile())
      return fail(404);
    res.writeHead(200, {
      'Content-Type': mime[extname(file)] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Content-Security-Policy':
        "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
    });
    if (req.method === 'HEAD') return res.end();
    createReadStream(file)
      .on('error', () => res.destroy())
      .pipe(res);
  } catch {
    fail(404);
  }
}).listen(port, '127.0.0.1', () => {
  console.log(`http://127.0.0.1:${port}/${privateMode ? '?art=original' : ''}`);
});
