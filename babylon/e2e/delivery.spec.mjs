import { test, expect } from '@playwright/test';

async function open(page, query = '') {
  const requests = [];
  const errors = [];
  page.on('request', (req) => requests.push(req.url()));
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`/${query}`);
  await expect(page.getByRole('button', { name: 'Jugar' })).toBeVisible({ timeout: 25_000 });
  return () => {
    expect(errors).toEqual([]);
    expect(
      requests.filter(
        (u) => !u.startsWith(new URL(page.url()).origin) && !u.startsWith('data:') && !u.startsWith('blob:'),
      ),
    ).toEqual([]);
    if (!query) expect(requests.filter((u) => u.includes('/__private/'))).toEqual([]);
    return requests;
  };
}
const shoot = (page, info, name) => page.screenshot({ path: info.outputPath(`${name}.png`) });
const atTime = (page, s) =>
  page.waitForFunction((s) => Number(document.querySelector('#time').textContent.split(':')[1]) >= s, s);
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

test('desktop: collision, retry, real time jump and landing', async ({ page }, info) => {
  const check = await open(page);
  await shoot(page, info, 'intro');
  await page.getByRole('button', { name: 'Jugar' }).click();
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
test('portrait: touch steering and jump', async ({ browser }, info) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  await page.goto(info.project.use.baseURL);
  await expect(page.locator('#start')).toBeVisible({ timeout: 25_000 });
  await shoot(page, info, 'portrait-intro');
  await page.locator('#start').tap();
  await expect(page.getByRole('button', { name: 'Moverte a la izquierda' })).toBeVisible();
  const stopSteer = await touchStart(page, '#right');
  await expect(page.getByRole('heading', { name: 'Lo esquivaste.' })).toBeVisible({ timeout: 25_000 });
  await stopSteer();
  await page.locator('#retry').tap();
  const release = await jumpAtCue(page, true);
  await expect(page.getByRole('heading', { name: '¡Entrega hecha!' })).toBeVisible();
  await release();
  await shoot(page, info, 'portrait-delivered');
  await context.close();
});
test('private pack: title playback, approach, neutral impact and successful jump', async ({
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
  await shoot(page, info, 'private-title');
  expect(check().some((u) => u.endsWith('/title.wav'))).toBe(false);
  await page.getByRole('button', { name: 'Escuchar tema' }).click();
  await page.waitForFunction(() => {
    const a = document.querySelector('audio');
    return !a.paused && a.currentTime > 0.1;
  });
  await page.locator('#start').click();
  await page.waitForFunction(() => {
    const a = document.querySelector('audio');
    return a.paused && !a.hasAttribute('src');
  });
  await atTime(page, 3.4);
  await shoot(page, info, 'private-street');
  await atTime(page, 5.1);
  await shoot(page, info, '01-private-approach');
  await page.waitForFunction(() => document.querySelector('#cue').textContent === '¡Choque!');
  await shoot(page, info, '02-private-impact');
  await page.locator('#retry').click();
  const release = await jumpAtCue(page);
  await atTime(page, 5.55);
  await shoot(page, info, '03-private-jump');
  await expect(page.getByRole('heading', { name: '¡Entrega hecha!' })).toBeVisible();
  await shoot(page, info, '04-private-landed');
  await release();
  expect(check().some((u) => u.endsWith('/__private/courier.json'))).toBe(true);
  expect(check().some((u) => u.endsWith('/__private/stage-original.glb'))).toBe(true);
  expect((await request.get('/__private/')).status()).toBe(404);
});
