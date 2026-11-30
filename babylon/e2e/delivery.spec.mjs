import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';

async function open(page, query = '') {
  const requests = [];
  const errors = [];
  page.on('request', (req) => requests.push(req.url()));
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`/${query}`);
  await expect(page.getByRole('button', { name: 'Ver introducción' })).toBeVisible({ timeout: 25_000 });
  return () => {
    expect(errors).toEqual([]);
    expect(
      requests.filter(
        (u) => !u.startsWith(new URL(page.url()).origin) && !u.startsWith('blob:') && !u.startsWith('data:'),
      ),
    ).toEqual([]);
    if (!query) expect(requests.filter((u) => u.includes('/__private/'))).toEqual([]);
    return requests;
  };
}
const shoot = (page, info, name) => page.screenshot({ path: info.outputPath(`${name}.png`) });
const phase = (page, value) =>
  expect(page.locator('#title-frame')).toHaveAttribute('data-phase', value, { timeout: 15_000 });
const atTime = (page, s) =>
  page.waitForFunction((s) => Number(document.querySelector('#time').textContent.split(':')[1]) >= s, s);
const movieAt = (page, s) =>
  page.waitForFunction((s) => {
    const m = document.querySelector('#movie');
    return !m.hidden && !m.paused && m.currentTime >= s;
  }, s);
async function recordAudio(page, info, name) {
  const result = await page.evaluate(async () => {
    const movie = document.querySelector('#movie');
    const sourceUrl = movie.currentSrc;
    const stream = new MediaStream(movie.captureStream().getAudioTracks());
    const ctx = new AudioContext();
    await ctx.resume();
    const input = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    input.connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    const recorder = new MediaRecorder(stream, { mimeType: 'audio/webm;codecs=opus' });
    const chunks = [];
    recorder.ondataavailable = (e) => chunks.push(e.data);
    const recorded = new Promise((resolve) => {
      recorder.onstop = () => resolve(new Blob(chunks));
    });
    recorder.start();
    let peakRms = 0;
    for (let i = 0; i < 12; i++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      analyser.getFloatTimeDomainData(samples);
      peakRms = Math.max(
        peakRms,
        Math.sqrt(samples.reduce((sum, value) => sum + value ** 2, 0) / samples.length),
      );
    }
    recorder.stop();
    const audio = new Uint8Array(await (await recorded).arrayBuffer());
    input.disconnect();
    await ctx.close();
    return { peakRms, sourceUrl, muted: movie.muted, volume: movie.volume, audio: [...audio] };
  });
  expect(result.muted).toBe(false);
  expect(result.volume).toBeGreaterThan(0);
  expect(result.peakRms).toBeGreaterThan(0.001);
  const { audio, ...measurement } = result;
  await writeFile(info.outputPath(`${name}.webm`), Buffer.from(audio));
  await writeFile(info.outputPath(`${name}.json`), JSON.stringify(measurement));
}
async function touchStart(page, selector) {
  const box = await page.locator(selector).boundingBox();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
  });
  return () => cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
async function jumpAtCue(page, touch = false) {
  await page.waitForFunction(() => document.querySelector('#cue').textContent === '¡Saltá ahora!');
  if (touch) return touchStart(page, '#jump');
  await page.keyboard.down('Space');
  return () => page.keyboard.up('Space');
}
async function throughMenus(page, activate, info) {
  await activate('#start');
  await expect(page.locator('#menu-new')).toBeFocused();
  await activate('#menu-new');
  await expect(page.locator('#menu-level-barrio')).toBeFocused();
  if (info) {
    await page.waitForTimeout(300);
    await shoot(page, info, 'level-select');
  }
  await activate('#menu-level-barrio');
  await expect(page.locator('#race')).toBeVisible();
  await expect(page.locator('#movie')).not.toHaveAttribute('src', /.+/);
}

test('authored opening, audible film, approach, title, menus, impact and delivery', async ({
  page,
}, info) => {
  const check = await open(page);
  await phase(page, 'ready');
  await page.keyboard.press('Enter');
  await movieAt(page, 0.3);
  await shoot(page, info, 'authored-film');
  await recordAudio(page, info, 'authored-film-audio');
  await phase(page, 'approach');
  await page.waitForTimeout(1200);
  await shoot(page, info, 'authored-approach');
  await phase(page, 'title');
  await shoot(page, info, 'authored-title');
  await page.keyboard.press('Enter');
  await expect(page.locator('#menu-new')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#menu-level-barrio')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('#menu-new')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('#start')).toBeFocused();
  await throughMenus(page, () => page.keyboard.press('Enter'), info);
  await expect(page.getByRole('heading', { name: '¡Chocaste!' })).toBeVisible({ timeout: 25_000 });
  await shoot(page, info, 'impact');
  await page.getByRole('button', { name: 'Reintentar' }).click();
  const release = await jumpAtCue(page);
  await atTime(page, 5.5);
  await shoot(page, info, 'jump');
  await expect(page.getByRole('heading', { name: '¡Entrega hecha!' })).toBeVisible();
  await release();
  await shoot(page, info, 'delivered');
  check();
});

test('portrait: mute, skip, replay, back, touch steering and jump', async ({ browser }, info) => {
  const context = await browser.newContext({
    baseURL: info.project.use.baseURL,
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 1,
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  const check = await open(page);
  await page.locator('#sound').tap();
  await page.locator('#start').tap();
  await movieAt(page, 0.1);
  await expect(page.locator('#movie')).toHaveJSProperty('muted', true);
  await page.locator('#skip').tap();
  await phase(page, 'title');
  await page.locator('#replay').tap();
  await movieAt(page, 0.2);
  await phase(page, 'title');
  expect(await page.locator('audio,video').count()).toBe(1);
  await shoot(page, info, 'portrait-title');
  const box = await page.locator('#title-frame').boundingBox();
  expect(box.width / box.height).toBeCloseTo(4 / 3, 2);
  await page.locator('#start').tap();
  await page.locator('#menu-back').tap();
  await expect(page.locator('#start')).toBeFocused();
  await throughMenus(page, (selector) => page.locator(selector).tap());
  const stop = await touchStart(page, '#right');
  await expect(page.getByRole('heading', { name: 'Lo esquivaste.' })).toBeVisible({ timeout: 25_000 });
  await stop();
  await page.locator('#retry').tap();
  const release = await jumpAtCue(page, true);
  await expect(page.getByRole('heading', { name: '¡Entrega hecha!' })).toBeVisible();
  await release();
  await shoot(page, info, 'portrait-delivered');
  check();
  await context.close();
});

test('unavailable movie: land on title without entering the menus or race', async ({ page }) => {
  await page.route('**/*.mp4', (route) => route.fulfill({ status: 404, body: '' }));
  await open(page);
  await page.locator('#start').click();
  await phase(page, 'title');
  await expect(page.locator('#menu')).toBeHidden();
  await expect(page.locator('#race')).toBeHidden();
});

test('private pack: opening film, native approach, title cue, first car and successful jump', async ({
  page,
  request,
}, info) => {
  if (!process.env.KUSNEMAN_PACK) {
    await page.goto('/?art=original');
    await expect(page.locator('#loading')).toContainText('No se pudo cargar el arte del disco');
    await expect(page.locator('#start')).toBeHidden();
    expect((await request.get('/__private/courier.json')).status()).toBe(404);
    return;
  }
  const check = await open(page, '?art=original');
  expect(check().some((u) => u.endsWith('/title.wav') || u.endsWith('/intro.mp4'))).toBe(false);
  const nativeFilm = (await request.head('/__private/intro.mp4')).ok();
  await page.locator('#start').click();
  await movieAt(page, 0.4);
  await recordAudio(page, info, 'private-film-audio');
  if (nativeFilm) {
    await movieAt(page, 6.55);
    await shoot(page, info, '01-native-running-approach');
  }
  await phase(page, 'title');
  await recordAudio(page, info, 'private-title-audio');
  await shoot(page, info, '02-private-title');
  await page.locator('#start').click();
  await expect(page.locator('#menu-new')).toBeFocused();
  await page.waitForTimeout(350);
  await shoot(page, info, '03-private-new-game');
  await page.locator('#menu-new').click();
  await expect(page.locator('#menu-level-barrio')).toBeFocused();
  await page.waitForTimeout(350);
  await shoot(page, info, '04-private-level');
  await page.locator('#menu-level-barrio').click();
  await expect(page.locator('#movie')).not.toHaveAttribute('src', /.+/);
  await atTime(page, 3.4);
  await shoot(page, info, '05-private-street');
  await atTime(page, 5.1);
  await shoot(page, info, '06-private-first-car');
  await page.waitForFunction(() => document.querySelector('#cue').textContent === '¡Choque!');
  await shoot(page, info, '07-private-impact');
  await page.locator('#retry').click();
  const release = await jumpAtCue(page);
  await atTime(page, 5.55);
  await shoot(page, info, '08-private-jump');
  await expect(page.getByRole('heading', { name: '¡Entrega hecha!' })).toBeVisible();
  await shoot(page, info, '09-private-delivery');
  await release();
  expect(check().some((u) => u.endsWith('/__private/courier.json'))).toBe(true);
  expect(check().some((u) => u.endsWith('/__private/stage-original.glb'))).toBe(true);
  expect((await request.get('/__private/')).status()).toBe(404);
});
