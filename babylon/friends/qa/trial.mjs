import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir, loadavg, availableParallelism } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { openGame } from '../game.mjs';
import { start } from '../server.mjs';
import { calibrate, shape, profile } from './shape.mjs';
import { watchHost, watchViewer, receiverStats } from './observe.mjs';
import { meterRoute } from './meter-route.mjs';
import { filmEnvelope, summarize, compare } from './compare.mjs';

if (!process.env.KUSNEMAN_PACK) throw Error('Set KUSNEMAN_PACK to the private source game pack.');
const root = new URL('../../', import.meta.url);
const dir = await mkdtemp(join(tmpdir(), 'private-friends-trial-'));
const save = (name, value) => writeFile(join(dir, name + '.json'), JSON.stringify(value), { mode: 0o600 });
const meter = await readFile(new URL('./meter.js', import.meta.url), 'utf8');
const [web, media, guestWeb, guestMedia, probeTarget, probeWeb] = [19240, 19241, 19242, 19243, 19244, 19245];
const loopback = '127.0.0.1';
const address = (port) => `${loopback}:${port}`;
async function trial(mode, gamePort) {
  const shaped = mode === 'shaped';
  const meterPort = 19246;
  const origin = 'http://' + address(shaped ? guestWeb : meterPort);
  const turnURL = `turn:${address(shaped ? guestMedia : media)}?transport=tcp`;
  const link = shaped
    ? await shape([
        ['web', guestWeb, meterPort],
        ['media', guestMedia, media],
      ])
    : null;
  let service, browser, host, closeMeter, client, hostFailure;
  const checkpoints = [];
  let timer;
  try {
    service = await start(
      {
        webPort: web,
        mediaPort: media,
        origin,
        mediaIP: loopback,
        friends: new Set(),
        guestMediaAddress: address(shaped ? guestMedia : media),
      },
      async (args) => {
        assert.equal(args.turn.urls, `turn:${address(media)}?transport=tcp`);
        const game = await openGame({
          ...args,
          gamePort,
          onFailure: (reason) => {
            hostFailure = reason;
            args.onFailure(reason);
          },
        });
        host = game.page;
        await host.evaluate(watchHost);
        return game;
      },
    );
    closeMeter = await meterRoute(meterPort, web, meter);
    browser = await chromium.launch({ channel: 'chrome', headless: true, chromiumSandbox: true });
    client = await browser.newPage({ viewport: { width: 960, height: 720 } });
    const errors = [],
      requests = new Set();
    client.on('pageerror', (error) => errors.push(error.name));
    client.on('request', (req) => {
      const url = new URL(req.url());
      requests.add(url.origin + url.pathname);
    });
    const endpoints = new Set();
    client.on('websocket', (ws) => endpoints.add(ws.url()));
    await client.addInitScript(() => {
      const Peer = window.RTCPeerConnection;
      window.RTCPeerConnection = class extends Peer {
        constructor(cfg) {
          super(cfg);
          window.qaPeer = this;
        }
      };
    });
    await client.goto(service.url);
    await client
      .waitForFunction(
        () =>
          (document.querySelector('#game').videoWidth > 0 && document.querySelector('#panel').hidden) ||
          !document.querySelector('#retry').hidden,
        null,
        { timeout: 55000 },
      )
      .catch(async () => {
        throw Error('Viewer timeout: ' + (await client.locator('#status').textContent()));
      });
    assert(await client.locator('#panel').isHidden(), await client.locator('#status').textContent());
    assert.equal(host.url(), `http://${address(gamePort)}/?art=original&presentation=stream`);
    await client.locator('#sound').click();
    await client.waitForFunction(() => !document.querySelector('#game').muted);
    await client.evaluate(watchViewer);
    await client.waitForFunction(() => window.qaView.audio.length > 16);
    const counters = { before: link?.snapshot() },
      stats = [await client.evaluate(receiverStats)];
    timer = setInterval(async () => {
      const state = await client
        .evaluate(() => ({
          state: window.qaPeer.connectionState,
          ice: window.qaPeer.iceConnectionState,
          frames: window.qaView.frames.length,
        }))
        .catch(() => null);
      checkpoints.push({ at: Date.now(), state, traffic: link?.snapshot() });
    }, 2000);
    await client.keyboard.press('Enter');
    await host.waitForFunction(() => window.qaHost.start);
    console.log(`${mode}: opening playing`);
    for (const t of [2, 3, 4, 5, 6]) {
      await host.waitForFunction((t) => document.querySelector('#movie').currentTime >= t, t, {
        polling: 50,
      });
      await client.keyboard.press('ArrowRight');
    }
    await host.waitForFunction(
      () => window.qaHost.input.filter((e) => e.code === 'ArrowRight' && e.type === 'keyup').length === 5,
    );
    counters.afterInput = link?.snapshot();
    stats.push(await client.evaluate(receiverStats));
    await host.waitForFunction(() => window.qaHost.end, null, { timeout: 65000 });
    await client.waitForTimeout(1600);
    stats.push(await client.evaluate(receiverStats));
    counters.after = link?.snapshot();
    await host.locator('#menu-new:visible').waitFor({ timeout: 18000 });
    await client.keyboard.press('Enter');
    await host.getByRole('button', { name: 'Nivel 1 · El barrio' }).waitFor();
    await client.keyboard.press('Enter');
    await host.waitForFunction(() => window.qaHost.raceStart);
    await client.keyboard.down('ArrowRight');
    await host.getByRole('heading', { name: 'Lo esquivaste.' }).waitFor({ timeout: 15000 });
    await client.keyboard.up('ArrowRight');
    const viewer = await client.evaluate(() => window.qaView),
      hostData = await host.evaluate(() => window.qaHost);
    const arrowDown = ({ type, code, trusted }) => type === 'keydown' && code === 'ArrowRight' && trusted;
    const received = hostData.input.filter((e) => arrowDown(e) && e.at < hostData.end),
      sent = viewer.input.filter((e) => arrowDown(e) && e.at < hostData.end);
    assert.equal(sent.length, 5);
    assert.equal(received.length, 5);
    assert.deepEqual([...endpoints], [origin.replace(/^http/, 'ws') + '/seat']);
    assert(
      [...requests].every((path) =>
        [origin + '/', origin + '/style.css', origin + '/client.js', origin + '/qa-meter.js'].includes(path),
      ),
    );
    assert.deepEqual(errors, []);
    for (const { pair } of stats) {
      assert.equal(pair.local, 'relay');
      assert.equal(pair.remote, 'relay');
      assert.equal(pair.relayProtocol, 'tcp');
      assert.equal(pair.url, turnURL);
    }
    if (link) {
      assert(counters.afterInput.web.up > counters.before.web.up, 'Real input used the web proxy');
      assert(
        counters.after.media.down - counters.before.media.down > 100000,
        'Real media used the TURN proxy',
      );
      assert(counters.after.media.up > counters.before.media.up);
    }
    return {
      mode,
      chrome: browser.version(),
      counters,
      stats,
      checkpoints,
      viewer,
      host: hostData,
      inputOneWayMs: received.map((e, i) => e.at - sent[i].at),
      errors,
    };
  } catch (error) {
    const status = await client
      ?.locator('#status')
      .textContent({ timeout: 500 })
      .catch(() => null);
    await save(mode + '-incomplete', { hostFailure, status, checkpoints, traffic: link?.snapshot() });
    throw error;
  } finally {
    clearInterval(timer);
    try {
      await browser?.close();
    } finally {
      try {
        await link?.close();
        await closeMeter?.();
      } finally {
        await service?.close();
      }
    }
  }
}
console.log('Private metrics directory: ' + dir);
const reference = filmEnvelope(join(process.env.KUSNEMAN_PACK, 'opening-full.mp4'));
const calibration = await calibrate(probeTarget, probeWeb);
await save('calibration', calibration);
assert(
  calibration.rttsMs.every((t) => t >= 55 && t < 110) &&
    calibration.upMbps > 1.7 &&
    calibration.upMbps < 2.3 &&
    calibration.downMbps > 8.5 &&
    calibration.downMbps < 11.5,
  'Shaper calibration out of range',
);
const preview = spawn(process.execPath, ['scripts/serve.mjs', '--private'], {
  cwd: root,
  env: { ...process.env, PORT: '0' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
const ended = once(preview, 'close');
try {
  const url = await Promise.race([
    once(preview.stdout, 'data').then(([b]) => new URL(b.toString().trim())),
    ended.then(() => {
      throw Error('Private source unavailable');
    }),
  ]);
  const gamePort = Number(url.port);
  assert.equal(url.hostname, loopback);
  assert(gamePort > 0 && ![18967, 8451, 8449, 18971, 18972, 19180, 19181, 19182, 19183].includes(gamePort));
  const results = {};
  for (const mode of ['direct', 'shaped']) {
    const baseline = mode === 'direct' && process.env.QA_DIRECT_JSON;
    const data = baseline ? JSON.parse(await readFile(baseline, 'utf8')) : await trial(mode, gamePort);
    assert.equal(data.mode, mode);
    if (baseline) console.log('Reusing explicitly supplied direct baseline.');
    await save(mode, data);
    results[mode] = summarize(data, reference);
    console.log(
      `${mode}: measured ${data.host.duration}s, audio correlation ${results[mode].alignment.correlation.toFixed(3)}`,
    );
  }
  const report = {
    revision: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
    created: new Date().toISOString(),
    profile,
    calibration,
    reusedDirect: Boolean(process.env.QA_DIRECT_JSON),
    host: { loadavg: loadavg(), cores: availableParallelism() },
    referenceBins: reference.length,
    direct: results.direct.summary,
    shaped: results.shaped.summary,
    comparison: compare(results.direct.aligned, results.shaped.aligned, reference),
  };
  await save('summary', report);
  console.log(join(dir, 'summary.json'));
} finally {
  preview.kill();
  await ended;
}
