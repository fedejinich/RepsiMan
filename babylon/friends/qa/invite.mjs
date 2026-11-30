import assert from 'node:assert/strict';
import { once } from 'node:events';
import { chromium } from 'playwright';
import { WebSocket } from 'ws';
import { start } from '../server.mjs';
import { settings } from '../settings.mjs';

// Hold the one seat so the real server can confirm a matching secret without launching a game.
const config = settings(['--port', '19326', '--media-port', '19327']);
const admitted = Promise.withResolvers();
const service = await start(config, async ({ signal }) => {
  admitted.resolve();
  await once(signal, 'abort');
  throw Error('Test seat closed');
});
let browser, holder;
try {
  const { origin, hash } = new URL(service.invite);
  const secret = hash.slice('#invite='.length);
  const wrong = (secret[0] === 'A' ? 'B' : 'A') + secret.slice(1);
  holder = new WebSocket(origin.replace('http:', 'ws:') + '/seat', { origin });
  await once(holder, 'open');
  holder.send(JSON.stringify({ type: 'join', token: secret }));
  await Promise.race([
    admitted.promise,
    new Promise((_, reject) => setTimeout(() => reject(Error('Test seat did not start')), 5000).unref()),
  ]);
  browser = await chromium.launch({ channel: 'chrome', headless: true, chromiumSandbox: true });
  const page = await browser.newPage({
    isMobile: true,
    hasTouch: true,
    viewport: { width: 390, height: 844 },
  });
  let connections = 0,
    httpLeak = false;
  page.on('websocket', () => connections++);
  page.on('request', (r) => {
    if (r.url().split('#')[0].includes(secret)) httpLeak = true;
  });
  const form = page.locator('#invitation:visible');
  const busy = () => page.getByText(/Hay alguien jugando/).waitFor();
  const paste = async (link) => {
    await page.locator('#original-link').fill(link);
    await form.getByRole('button').click();
    assert((await page.locator('#original-link').inputValue()) === '', 'pasted secret not cleared');
  };
  await page.goto(origin);
  await form.waitFor();
  assert.equal(connections, 0);
  for (const bad of [
    origin + '/',
    'https://other.invalid/' + hash,
    origin + '/?invite=' + secret,
    service.invite + '.',
    service.invite + '%E2%80%8B',
    service.invite + '&invite=' + secret,
    origin + '/#invite=' + secret.slice(0, 16) + '\n' + secret.slice(16),
    service.invite + '%',
    origin + '/#invite=' + secret.slice(0, -1),
  ]) {
    await paste(bad);
    await form.waitFor();
  }
  assert.equal(connections, 0, 'Malformed input must not reach the socket');
  await paste(origin + '/#invite=' + wrong);
  await page.getByText('La sala no reconoce esta invitación.').waitFor();
  assert.equal(connections, 1);
  assert(await page.locator('#retry').isHidden(), 'do not resend rejected values');
  await paste(' \n' + service.invite + '%20%C2%A0\n');
  await busy();
  await page.locator('#retry').click();
  await busy();
  assert.equal(connections, 3, 'busy retries retain matching token only in memory');
  await page.reload();
  await form.waitFor();
  assert.equal(connections, 3, 'clean URL reload has no credential');
  await page.evaluate((fragment) => {
    location.hash = fragment;
  }, '#invite=' + wrong);
  await page.getByText('La sala no reconoce esta invitación.').waitFor();
  assert((await page.evaluate(() => location.hash)) === '', 'fragment must be removed');
  await page.evaluate((fragment) => {
    location.hash = fragment;
  }, hash);
  await busy();
  assert.equal(connections, 5, 'corrected same-document navigation authenticates');
  assert(!httpLeak, 'secret in an outgoing HTTP URL');
  console.log(
    'PASS: clean root, malformed links, secret mismatch, padded original, busy retry, reload and same-document recovery. No media session launched.',
  );
} finally {
  holder?.terminate();
  try {
    await browser?.close();
  } finally {
    await service.close();
  }
}
