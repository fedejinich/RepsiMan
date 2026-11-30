import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';

async function serve(t, script, pack, privateMode) {
  const child = spawn(process.execPath, privateMode ? [script, '--private'] : [script], {
    env: { ...process.env, PORT: '0', KUSNEMAN_PACK: pack },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const exited = once(child, 'exit');
  t.after(async () => {
    child.kill();
    await exited;
  });
  const lines = createInterface({ input: child.stdout });
  const [url] = await Promise.race([
    once(lines, 'line'),
    exited.then(() => { throw new Error('Server exited before listening.'); }),
  ]);
  return new URL(url).origin;
}

test('only the loopback pack route streams the full opening', async (t) => {
  const work = await mkdtemp(join(tmpdir(), 'kusneman-media-test-'));
  t.after(() => rm(work, { recursive: true, force: true }));
  const pack = join(work, 'pack');
  const dist = join(work, 'checkout/babylon/dist');
  const scripts = join(work, 'checkout/babylon/scripts');
  const script = join(scripts, 'serve.mjs');
  await Promise.all([pack, join(dist, 'assets'), scripts].map((path) => mkdir(path, { recursive: true })));
  await Promise.all([
    copyFile(new URL('./serve.mjs', import.meta.url), script),
    writeFile(join(pack, 'opening-full.mp4'), '0123456789'),
    writeFile(join(pack, 'intro.mp4'), 'retired short cut'),
    writeFile(join(pack, 'kusne-head.webp'), 'test-head'),
    writeFile(join(pack, 'other.mp4'), 'not-approved'),
    symlink(join(pack, 'other.mp4'), join(pack, 'title.wav')),
    writeFile(join(dist, 'index.html'), 'game'),
  ]);

  const [site, local] = await Promise.all([serve(t, script, pack, false), serve(t, script, pack, true)]);
  const get = (origin, path, options) => fetch(new URL(path, origin), options);
  for (const origin of [site, local]) {
    assert.equal(await (await get(origin, '/')).text(), 'game');
    assert.equal((await get(origin, '/__private/intro.mp4')).status, 404);
    assert.equal((await get(origin, '/__private/other.mp4')).status, 404);
    assert.equal((await get(origin, '/__private/title.wav')).status, 404);
    assert.equal((await get(origin, '/kusne-head.webp')).status, 404);
  }
  for (const name of ['opening-full.mp4', 'kusne-head.webp']) {
    assert.equal((await get(site, `/__private/${name}`)).status, 404);
  }
  const head = await get(local, '/__private/kusne-head.webp');
  assert.equal(head.headers.get('content-type'), 'image/webp');
  assert.equal(await head.text(), 'test-head');

  const movie = '/__private/opening-full.mp4';
  const metadata = await get(local, movie, { method: 'HEAD' });
  assert.equal(metadata.headers.get('accept-ranges'), 'bytes');
  assert.equal(metadata.headers.get('content-length'), '10');
  assert.equal(await metadata.text(), '');
  for (const [range, span, body] of [
    ['bytes=2-4', '2-4', '234'], ['bytes=7-', '7-9', '789'], ['bytes=-3', '7-9', '789'],
  ]) {
    const chunk = await get(local, movie, { headers: { range } });
    assert.equal(chunk.status, 206);
    assert.equal(chunk.headers.get('content-range'), `bytes ${span}/10`);
    assert.equal(await chunk.text(), body);
  }
  const outOfBounds = await get(local, movie, { headers: { range: 'bytes=10-20' } });
  assert.equal(outOfBounds.status, 416);
  assert.equal(outOfBounds.headers.get('content-range'), 'bytes */10');
});
