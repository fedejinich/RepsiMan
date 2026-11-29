import { expect, test } from '@playwright/test';

test('menu navigates with arrows and cancels one screen at a time', async ({ page }) => {
  const privateRequests = [];
  page.on('request', (req) => {
    if (new URL(req.url()).pathname.startsWith('/__private/')) privateRequests.push(req.url());
  });
  await page.goto('/');
  const start = page.locator('#start');
  await start.click();
  await page.locator('#skip').click();
  await start.click();
  const newGame = page.getByRole('button', { name: 'Nueva partida' });
  const level = page.getByRole('button', { name: 'Nivel 1 · El barrio' });
  const back = page.getByRole('button', { name: 'Volver' });
  await expect(newGame).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(back).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect(level).toBeFocused();
  await expect(page.locator('#menu button')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await expect(newGame).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(start).toBeFocused();
  await expect(page.locator('#menu')).toBeHidden();
  expect(privateRequests).toEqual([]);
});
