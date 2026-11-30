import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, devices } from 'playwright';
import { drivePhoneRace } from './qa/phone-controls.mjs';
import { raceMedia } from './qa/race-media.mjs';
import { openGame } from './game.mjs';
import { start } from './server.mjs';
import { settings } from './settings.mjs';

if (!process.env.KUSNEMAN_PACK) throw Error('Set KUSNEMAN_PACK to the private pack outside the repository.');
const artifacts =
  process.env.SAVE_VIEWER_FRAMES === '1' ? await mkdtemp(join(tmpdir(), 'private-viewer-')) : null;
const preview = spawn(process.execPath, ['scripts/serve.mjs', '--private'], {
  cwd: new URL('../', import.meta.url),
  env: { ...process.env, PORT: '0' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
const ended = once(preview, 'close');
let service, browser;
try {
  const address = await Promise.race([
    once(preview.stdout, 'data').then(([bytes]) => new URL(bytes.toString().trim())),
    ended.then(() => {
      throw Error('Preview failed to start. Build babylon/ first.');
    }),
  ]);
  const gamePort = Number(address.port);
  assert.equal(address.hostname, '127.0.0.1');
  assert(![18967, 8451, 8449].includes(gamePort));
  let host;
  const config = settings(['--port', '19180', '--media-port', '19181']);
  service = await start(config, async (args) => {
    const game = await openGame({ ...args, gamePort });
    host = game.page;
    return game;
  });
  browser = await chromium.launch({ channel: 'chrome', headless: true, chromiumSandbox: true });
  const client = await browser.newPage(devices['iPhone 13']);
  await client.addInitScript(() => {
    const NativePeer = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends NativePeer {
      constructor(options) {
        super(options);
        window.receiver = this;
      }
    };
  });
  const routes = new Set();
  client.on('request', (req) => {
    const url = new URL(req.url());
    if (url.protocol.startsWith('http')) routes.add(url.origin + url.pathname);
  });
  client.on('pageerror', (error) => console.error('Viewer:', error.message));
  assert.equal(service.url, config.origin + '/');
  await client.goto(service.url);
  try {
    await client.waitForFunction(
      () => document.querySelector('video').videoWidth > 0 && document.querySelector('#panel').hidden,
      null,
      { timeout: 55000 },
    );
  } catch (error) {
    throw Error('No decoded video: ' + (await client.locator('#status').textContent()), { cause: error });
  }
  assert.equal(host.url(), `http://127.0.0.1:${gamePort}/?art=original&presentation=stream`);
  assert.equal(new URL(client.url()).hash, '');
  assert.equal(await client.locator('form').count(), 0);
  const other = await browser.newPage();
  await other.goto(service.url + '#invite=obsolete');
  await other.getByText(/alguien jugando/).waitFor();
  assert.equal(other.url(), service.url);

  async function pixelsMatch(label, threshold) {
    // Compare decoded pixels to the real tab compositor, not to the WebGL canvas.
    const jpeg = await host.screenshot({ type: 'jpeg', quality: 90 });
    const score = await client.locator('video').evaluate(async (video, base64) => {
      const ref = await createImageBitmap(
        new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], { type: 'image/jpeg' }),
      );
      const ctx = new OffscreenCanvas(64, 48).getContext('2d', { willReadFrequently: true });
      function rgb(source) {
        ctx.drawImage(source, 0, 0, 64, 48);
        return ctx.getImageData(0, 0, 64, 48).data;
      }
      const a = rgb(ref),
        count = 64 * 48 * 3;
      let brightness = 0;
      for (let i = 0; i < a.length; i++) if (i % 4 !== 3) brightness += a[i];
      // The decoded frame trails the host screenshot. Compare within the playout window.
      let best = Infinity;
      for (let sample = 0; sample < 22; sample++) {
        const b = rgb(video);
        let error = 0;
        for (let i = 0; i < a.length; i++) if (i % 4 !== 3) error += Math.abs(a[i] - b[i]);
        best = Math.min(best, error / count);
        if (best < 5) break;
        await new Promise((resolve) => setTimeout(resolve, 35));
      }
      return { difference: best, brightness: brightness / count };
    }, jpeg.toString('base64'));
    assert(score.brightness > 3 && score.difference < threshold, label + ' ' + JSON.stringify(score));
    if (artifacts) await client.screenshot({ path: join(artifacts, label + '.png') });
    console.log(`${label}: decoded video matches host (mean RGB error ${score.difference.toFixed(1)}/255)`);
  }
  async function point(selector) {
    const target = await host.locator(selector).boundingBox();
    assert(target, selector + ' is visible in the host frame');
    const v = await client.locator('video').evaluate((video) => {
      const { x, y, width, height } = video.getBoundingClientRect(),
        w = video.videoWidth,
        h = video.videoHeight;
      const scale = Math.min(width / w, height / h);
      return { x: x + (width - w * scale) / 2, y: y + (height - h * scale) / 2, scale, w, h };
    });
    return {
      x: v.x + ((target.x + target.width / 2) / 960) * v.w * v.scale,
      y: v.y + ((target.y + target.height / 2) / 720) * v.h * v.scale,
    };
  }
  async function tap(selector) {
    const { x, y } = await point(selector);
    await client.touchscreen.tap(x, y);
  }
  await pixelsMatch('title', 12);
  await client.getByRole('button', { name: 'Iniciar' }).tap();
  assert.equal(await client.locator('video').evaluate((v) => v.muted), false);
  await client.locator('video').evaluate(async (v) => {
    const ctx = new AudioContext();
    await ctx.resume();
    const analyser = ctx.createAnalyser();
    ctx.createMediaStreamSource(v.srcObject).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    window.measurePeak = () => {
      analyser.getFloatTimeDomainData(samples);
      return samples.reduce((p, s) => Math.max(p, Math.abs(s)), 0);
    };
  });
  async function hear(label) {
    await client.waitForFunction(() => window.measurePeak() > 0.012, null, { timeout: 6500, polling: 20 });
    console.log(`${label}: non-silent decoded audio`);
  }
  await host.waitForFunction(
    () =>
      document.querySelector('#movie').currentSrc.endsWith('/__private/opening-full.mp4') &&
      document.querySelector('#movie').currentTime > 1,
  );
  assert(await host.locator('#skip').isHidden());
  assert(await host.locator('#sound').isHidden());
  await hear('full disc film');
  await pixelsMatch('opening-film', 35);
  await host.waitForFunction(() => document.querySelector('#movie').currentTime > 50, null, {
    timeout: 65000,
  });
  await host.waitForFunction(() => document.querySelector('#title-frame').dataset.phase === 'approach');
  await hear('approach footsteps');
  await host.locator('#menu-new:visible').waitFor({ timeout: 18000 });
  await host.waitForTimeout(700);
  await pixelsMatch('new-game-menu', 12);
  await client.getByRole('button', { name: 'Silenciar' }).tap();
  await client.getByRole('button', { name: 'Derecha' }).tap();
  await host.waitForFunction(() => document.activeElement.id === 'menu-back');
  await client.getByRole('button', { name: 'Izquierda' }).tap();
  await host.waitForFunction(() => document.activeElement.id === 'menu-new');
  assert(await client.locator('video').evaluate((v) => v.muted));
  await client.getByRole('button', { name: 'Activar sonido' }).tap();
  await client.getByRole('button', { name: 'Elegir' }).tap();
  const level = host.getByRole('button', { name: 'Nivel 1 · El barrio' });
  await level.waitFor();
  await host.waitForTimeout(600);
  await pixelsMatch('level-menu', 12);
  await tap('#' + (await level.getAttribute('id')));
  await host.locator('#race:visible').waitFor();
  await host.waitForFunction(
    () => parseFloat(document.querySelector('#time').textContent.split(':')[1]) > 1.2,
  );
  await hear('race Web Audio');
  await pixelsMatch('textured-race', 30);
  const media = await raceMedia(host, client);
  console.log('Race media:', JSON.stringify(media));
  assert.equal(media.view, 'race');
  assert.equal(media.endView, 'race');
  assert.deepEqual(media.presentedSizes, ['960x720']);
  for (const stage of ['render', 'capture', 'encoded', 'decoded', 'inbound'])
    assert.deepEqual(media[stage], [960, 720], stage);
  assert(media.fps >= 25 && media.callbacks >= 45 && media.intervalP95ms < 120);
  assert(media.samples > 80000 && media.concealed < media.samples * 0.01);
  await client.keyboard.down('ArrowRight');
  await host.getByRole('heading', { name: 'Lo esquivaste.' }).waitFor({ timeout: 15000 });
  await client.keyboard.up('ArrowRight');
  await pixelsMatch('result', 15);
  const stats = await client.evaluate(async () => {
    const report = await window.receiver.getStats();
    const rows = [...report.values()];
    const pair = report.get(rows.find((r) => r.type === 'transport').selectedCandidatePairId);
    const local = report.get(pair.localCandidateId),
      remote = report.get(pair.remoteCandidateId);
    const media = rows.filter((r) => r.type === 'inbound-rtp');
    return {
      candidateTypes: [local.candidateType, remote.candidateType],
      transport: local.relayProtocol,
      codecs: media.map((r) => report.get(r.codecId).mimeType),
      frames: media.find((r) => r.kind === 'video').framesDecoded,
      samples: media.find((r) => r.kind === 'audio').totalSamplesReceived,
    };
  });
  assert.deepEqual(stats.candidateTypes, ['relay', 'relay']);
  assert.equal(stats.transport, 'tcp');
  assert(stats.codecs.includes('audio/opus') && stats.frames > 0 && stats.samples > 0);
  console.log('Negotiated transport:', JSON.stringify(stats));
  for (const orientation of ['portrait', 'landscape'])
    await drivePhoneRace({ client, host, orientation, artifacts, tap });
  assert.deepEqual(
    [...routes].sort(),
    ['/', '/client.js', '/style.css'].map((p) => config.origin + p).sort(),
  );
  await client.goto('about:blank');
  await other.locator('#retry').click();
  const reconnectStart = Date.now();
  for (let i = 0; i < 65; i++) {
    if (await other.locator('#panel').isHidden()) break;
    if (await other.getByText(/alguien jugando/).isVisible()) await other.locator('#retry').click();
    await other.waitForTimeout(400);
  }
  assert(
    await other.locator('#panel').isHidden(),
    'seat not reusable: ' + (await other.locator('#status').textContent()),
  );
  console.log(
    `Fresh decoded title after disconnect in ${((Date.now() - reconnectStart) / 1000).toFixed(1)}s`,
  );
  assert.equal(await host.locator('#title-frame').getAttribute('data-phase'), 'ready');
  await other.keyboard.press('Enter');
  await host.waitForFunction(() => document.querySelector('#movie').currentTime > 0.2);
  await other.keyboard.press('Escape');
  await host.waitForFunction(() => document.querySelector('#title-frame').dataset.phase === 'approach');
  console.log(
    'PASS: one reusable seat, full film, Web Audio, touch, keyboard, textured race, viewer files only.',
  );
  if (artifacts) console.log('Private viewer frames: ' + artifacts);
} finally {
  try {
    await browser?.close();
  } finally {
    try {
      await service?.close();
    } finally {
      preview.kill();
      await ended;
    }
  }
}
