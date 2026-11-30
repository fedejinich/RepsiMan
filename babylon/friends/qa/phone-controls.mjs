import assert from 'node:assert/strict';
import { join } from 'node:path';

export async function drivePhoneRace({ client, host, orientation, artifacts, tap }) {
  assert(await client.locator('#action').isHidden(), 'The receipt already provides the retry button');
  await tap('#retry');
  const jump = client.getByRole('button', { name: 'Saltar', exact: true });
  await jump.waitFor();
  const right = client.getByRole('button', { name: 'Derecha' });
  const video = await client.locator('video').boundingBox();
  assert(Math.abs(video.width / video.height - 4 / 3) < 0.01);
  const viewport = client.viewportSize();
  async function finger(button, id) {
    const b = await button.boundingBox();
    assert(b.width >= 44 && b.height >= 44 && b.x >= 0 && b.y >= 0);
    assert(b.x + b.width <= viewport.width + 1 && b.y + b.height <= viewport.height + 1);
    assert(
      b.y >= video.y + video.height - 1 || b.x >= video.x + video.width - 1 || b.x + b.width <= video.x + 1,
    );
    return { id, x: b.x + b.width / 2, y: b.y + b.height / 2 };
  }
  assert(await host.locator('.touchpad').isHidden());
  assert(await client.locator('.keyboard').isHidden());
  const steer = await finger(right, 1),
    hop = await finger(jump, 2);
  await host.evaluate(() => {
    if (!window.padEvents) {
      window.padEvents = [];
      for (const type of ['keydown', 'keyup'])
        document.addEventListener(
          type,
          (e) => {
            if (['ArrowRight', 'Space'].includes(e.code)) window.padEvents.push([type, e.code, e.isTrusted]);
          },
          true,
        );
    }
    window.padEvents.length = 0;
  });
  const cdp = await client.context().newCDPSession(client);
  const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  await touch('touchStart', [steer]);
  await touch('touchStart', [hop]);
  await host.getByText('Prepará la caída', { exact: true }).waitFor({ timeout: 2000 });
  assert.equal(await client.locator('button[data-held]').count(), 2);
  if (artifacts) {
    await client.waitForTimeout(220);
    await client.screenshot({ path: join(artifacts, `held-${orientation}.png`) });
  }
  await touch('touchEnd', [hop]);
  assert.equal(await client.locator('button[data-held]').count(), 1);
  await client.waitForTimeout(450);
  if (orientation === 'portrait') {
    await client.setViewportSize({ width: 844, height: 390 });
    await host.waitForFunction(() => window.padEvents.length >= 4);
    await touch('touchEnd', [steer]);
  } else {
    await touch('touchCancel', []);
  }
  await host.waitForFunction(() => window.padEvents.length >= 4);
  assert.deepEqual(await host.evaluate(() => window.padEvents), [
    ['keydown', 'ArrowRight', true],
    ['keydown', 'Space', true],
    ['keyup', 'Space', true],
    ['keyup', 'ArrowRight', true],
  ]);
  assert.equal(await client.locator('button[data-held]').count(), 0);
  await cdp.detach();
  await host.getByRole('heading', { name: 'Lo esquivaste.' }).waitFor({ timeout: 15000 });
  console.log(`${orientation}: two held controls, trusted host keys, airborne cue, release and dodge`);
}
