import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';

const moviePath = '/__private/opening-full.mp4';
const shoot = (page, info, name) => page.screenshot({ path: info.outputPath(`${name}.png`) });
const atTime = (page, s) => page.waitForFunction((s) => Number(document.querySelector('#time').textContent.split(':')[1]) >= s, s);
const movieAt = (page, s) => page.waitForFunction((s) => {
  const video = document.querySelector('#movie');
  return !video.hidden && !video.paused && video.currentTime >= s;
}, s);

async function touchStart(page, selector) {
  const box = await page.locator(selector).boundingBox();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart', touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
  });
  return () => cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

async function movieTrace(page) {
  await page.evaluate(() => {
    const movie = document.querySelector('#movie');
    const frame = document.querySelector('#title-frame');
    window.openingTrace = [];
    const record = (event) => window.openingTrace.push({
      event, phase: frame.dataset.phase, url: movie.currentSrc, time: movie.currentTime,
      duration: movie.duration, speed: movie.playbackRate, at: performance.now(),
    });
    for (const kind of ['playing', 'ended', 'seeking', 'ratechange'])
      movie.addEventListener(kind, () => record(kind), { capture: true });
    new MutationObserver(() => record('phase')).observe(frame, { attributes: true, attributeFilter: ['data-phase'] });
  });
}

async function recordFilmAudio(page, info) {
  const data = await page.locator('#movie').evaluate(async (video) => {
    const stream = new MediaStream(video.captureStream().getAudioTracks());
    const ctx = new AudioContext();
    await ctx.resume();
    const analyser = ctx.createAnalyser();
    ctx.createMediaStreamSource(stream).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    const recorder = new MediaRecorder(stream, { mimeType: 'audio/webm;codecs=opus' });
    const chunks = [];
    recorder.ondataavailable = (e) => chunks.push(e.data);
    const recorded = new Promise((resolve) => { recorder.onstop = () => resolve(new Blob(chunks)); });
    recorder.start();
    let peakRms = 0;
    for (let i = 0; i < 12; i++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      analyser.getFloatTimeDomainData(samples);
      peakRms = Math.max(peakRms, Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length));
    }
    recorder.stop();
    const bytes = [...new Uint8Array(await (await recorded).arrayBuffer())];
    await ctx.close();
    return { bytes, peakRms, muted: video.muted };
  });
  expect(data.muted).toBe(false);
  expect(data.peakRms).toBeGreaterThan(0.001);
  await writeFile(info.outputPath('movie-audio.webm'), Buffer.from(data.bytes));
  return data.peakRms;
}

for (const touch of [false, true]) {
  test.describe(touch ? 'portrait touch' : 'desktop keyboard', () => {
    if (touch) test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
    test('complete film and approach open the menu, then play the textured level', async ({ page }, info) => {
      test.skip(!process.env.KUSNEMAN_PACK, 'Requires the local disc pack.');
      test.setTimeout(135_000);
      const paths = [];
      const errors = [];
      const external = [];
      page.on('request', (req) => {
        const url = new URL(req.url());
        if (url.protocol === 'http:' || url.protocol === 'https:') {
          paths.push(url.pathname);
          if (url.origin !== info.project.use.baseURL) external.push(url.origin);
        }
      });
      page.on('pageerror', (e) => errors.push(String(e)));
      const activate = (button) => touch ? button.tap() : page.keyboard.press('Enter');
      await page.goto(touch ? '/?art=original' : '/');
      const start = page.getByRole('button', { name: 'Iniciar juego' });
      await expect(start).toBeFocused({ timeout: 25_000 });
      await shoot(page, info, '01-launch');
      expect(paths.filter((p) => /\.(mp4|wav)$/.test(p))).toEqual([]);
      await expect(page.locator('#movie')).not.toHaveAttribute('src', /.+/);
      await movieTrace(page);
      await activate(start);
      await movieAt(page, 1);
      await shoot(page, info, '02-opening');
      const rms = await recordFilmAudio(page, info);
      await movieAt(page, 27);
      await shoot(page, info, '03-full-movie-midpoint');
      await movieAt(page, 50);
      await shoot(page, info, '04-final-shot');
      const frame = page.locator('#title-frame');
      await expect(frame).toHaveAttribute('data-phase', 'approach', { timeout: 12_000 });
      await expect(page.locator('#movie')).not.toHaveAttribute('src', /.+/);
      await shoot(page, info, '05-approach-far');
      await page.waitForTimeout(4000);
      await shoot(page, info, '06-approach-mid');
      await page.waitForTimeout(3400);
      await shoot(page, info, '07-approach-near');
      const newGame = page.getByRole('button', { name: 'Nueva partida' });
      await expect(newGame).toBeFocused({ timeout: 10_000 });
      const trace = await page.evaluate(() => window.openingTrace);
      const ended = trace.find((e) => e.event === 'ended');
      expect(new URL(ended.url).pathname).toBe(moviePath);
      expect(ended.duration).toBeCloseTo(53.44, 1);
      expect(ended.time).toBeCloseTo(ended.duration, 1);
      const playing = trace.find((e) => e.event === 'playing');
      expect(ended.at - playing.at).toBeGreaterThan(52_000);
      expect(trace.filter((e) => e.event === 'seeking' || e.event === 'ratechange')).toEqual([]);
      expect(trace.filter((e) => e.event === 'phase').map((e) => e.phase)).toEqual(['film', 'approach', 'menu']);
      const approach = trace.find((e) => e.phase === 'approach');
      expect(trace.find((e) => e.phase === 'menu').at - approach.at).toBeGreaterThan(8200);
      await page.waitForTimeout(320);
      await shoot(page, info, '08-nueva-partida');
      await activate(newGame);
      const level = page.getByRole('button', { name: 'Nivel 1 · El barrio' });
      await expect(level).toBeFocused();
      await page.waitForTimeout(350);
      await shoot(page, info, '09-level-select');
      await activate(level);
      await atTime(page, 3.4);
      await shoot(page, info, '10-textured-street');
      await atTime(page, 5.05);
      await shoot(page, info, '11-first-car');
      await expect(page.getByRole('heading', { name: '¡Chocaste!' })).toBeVisible({ timeout: 15_000 });
      const retry = page.getByRole('button', { name: 'Reintentar' });
      if (!touch) {
        await page.keyboard.press('Tab');
        await expect(retry).toBeFocused();
      }
      await activate(retry);
      await page.waitForFunction(() => document.querySelector('#cue').textContent === '¡Saltá ahora!');
      let release;
      if (touch) release = await touchStart(page, '#jump');
      else {
        await page.keyboard.down('Space');
        release = () => page.keyboard.up('Space');
      }
      await atTime(page, 5.55);
      await shoot(page, info, '12-jump');
      await expect(page.getByRole('heading', { name: '¡Entrega hecha!' })).toBeVisible();
      await release();
      await shoot(page, info, '13-delivered');
      if (touch) {
        await retry.tap();
        await expect(page.locator('#race')).toBeVisible();
        const stop = await touchStart(page, '#right');
        await expect(page.getByRole('heading', { name: 'Lo esquivaste.' })).toBeVisible({ timeout: 15_000 });
        await stop();
      }
      expect(paths).toEqual(expect.arrayContaining(['/__private/courier.json', '/__private/stage-original.glb', moviePath]));
      expect(new Set(paths.filter((p) => p.endsWith('.mp4')))).toEqual(new Set([moviePath]));
      expect(external).toEqual([]);
      expect(errors).toEqual([]);
      await writeFile(info.outputPath('playback.json'), JSON.stringify({ rms, trace, assets: [...new Set(paths.filter((p) => p.startsWith('/__private/')))] }, null, 2));
    });
  });
}

test('missing pack reports a local error on both launch URLs', async ({ page }) => {
  await page.route('**/__private/**', (route) => route.fulfill({ status: 404, body: '' }));
  for (const route of ['/', '/?art=original']) {
    await page.goto(route);
    await expect(page.getByRole('status')).toContainText('paquete del disco PS1');
    await expect(page.locator('#start')).toBeHidden();
    await expect(page.locator('#race')).toBeHidden();
  }
});

test('a playback interruption does not truncate the movie', async ({ page }) => {
  test.skip(!process.env.KUSNEMAN_PACK, 'Requires the local disc pack.');
  await page.goto('/');
  await page.getByRole('button', { name: 'Iniciar juego' }).click();
  await movieAt(page, 0.3);
  await page.locator('#movie').evaluate((v) => v.pause());
  await page.waitForTimeout(11_000);
  await expect(page.locator('#title-frame')).toHaveAttribute('data-phase', 'film');
  await page.locator('#movie').evaluate((v) => v.play());
  await movieAt(page, 1.5);
});

test('missing film offers retry, without substituting a clip or starting the level', async ({ page }) => {
  test.skip(!process.env.KUSNEMAN_PACK, 'Requires the local models.');
  const films = [];
  page.on('request', (req) => { if (req.url().endsWith('.mp4')) films.push(new URL(req.url()).pathname); });
  await page.route(`**${moviePath}`, (route) => route.fulfill({ status: 404, body: '' }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Iniciar juego' }).click();
  await expect(page.getByRole('alert')).toContainText('opening-full.mp4');
  await expect(page.locator('#menu')).toBeHidden();
  await page.unroute(`**${moviePath}`);
  await page.getByRole('button', { name: 'Reintentar' }).click();
  await movieAt(page, 0.3);
  expect(new Set(films)).toEqual(new Set([moviePath]));
});
