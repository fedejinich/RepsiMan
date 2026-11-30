import { expect, test } from '@playwright/test';

async function expectCapClear(page) {
  const clear = await page.locator('#menu canvas').evaluate(async (canvas) => {
    const ctx = canvas.getContext('2d');
    for (let frame = 0; frame < 30; frame++) {
      await new Promise((resolve) => setTimeout(resolve, 35));
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      let left = canvas.width, top = canvas.height, right = -1, bottom = -1;
      for (let i = 0; i < data.length; i += 4) {
        const [r, g, b] = data.subarray(i, i + 3);
        if (r < 45 || r < g * 1.8 || g < b) continue;
        const x = (i / 4) % canvas.width, y = Math.floor(i / 4 / canvas.width);
        left = Math.min(left, x); right = Math.max(right, x);
        top = Math.min(top, y); bottom = Math.max(bottom, y);
      }
      if (right < left) return false;
      for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) {
        const i = (y * canvas.width + x) * 4;
        if (data[i] > 245 && data[i + 1] > 185) return false;
      }
    }
    return true;
  });
  expect(clear, 'white or selected yellow menu lettering must stay outside the cap').toBe(true);
}

test('explicit skips, mute, menu navigation, and return to a silent launch', async ({ page }) => {
  test.skip(!process.env.KUSNEMAN_PACK, 'Requires the local disc pack.');
  await page.route('**/__private/kusne-head.webp', (route) => route.fulfill({ status: 404, body: '' }));
  await page.goto('/');
  const start = page.getByRole('button', { name: 'Iniciar juego' });
  await expect(start).toBeFocused();
  await page.getByRole('button', { name: 'Sonido: sí' }).click();
  await start.click();
  await expect(page.locator('#movie')).toHaveJSProperty('muted', true);
  await page.keyboard.press('Escape');
  await expect(page.locator('#title-frame')).toHaveAttribute('data-phase', 'approach');
  await page.locator('#skip').click();
  const newGame = page.getByRole('button', { name: 'Nueva partida' });
  const level = page.getByRole('button', { name: 'Nivel 1 · El barrio' });
  const back = page.getByRole('button', { name: 'Volver' });
  await expect(newGame).toBeFocused();
  await expectCapClear(page);
  await page.keyboard.press('ArrowDown');
  await expect(back).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect(level).toBeFocused();
  await expectCapClear(page);
  await page.keyboard.press('Escape');
  await expect(newGame).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(start).toBeFocused();
  await expect(page.locator('#movie')).not.toHaveAttribute('src', /.+/);
  await expect(page.locator('#menu')).toBeHidden();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await start.click();
  await page.keyboard.press('Escape');
  await expect(newGame).toBeFocused();
});
