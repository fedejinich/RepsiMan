import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { WebSocket } from 'ws';
import { inputMessage, answerSdp } from './protocol.mjs';
import { start } from './server.mjs';
import { settings } from './settings.mjs';

const local = settings(['--port', '19182', '--media-port', '19183']);

test('launcher prints only the plain URL without creating handoff files', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'friends-cli-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const child = spawn(process.execPath, ['server.mjs', '--port', '19328', '--media-port', '19329'], {
    cwd: new URL('.', import.meta.url),
    env: { ...process.env, TMPDIR: dir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const closed = once(child, 'close');
  let output = '';
  child.stdout.on('data', (chunk) => {
    output += chunk;
  });
  try {
    await Promise.race([
      once(child.stdout, 'data'),
      closed.then(() => {
        throw Error('Test launcher exited early');
      }),
    ]);
    assert.deepEqual(await readdir(dir), []);
  } finally {
    child.kill();
    await closed;
  }
  assert.equal(output, 'http://127.0.0.1:19328/\n');
});

test('only game controls and private relay candidates cross the seat boundary', () => {
  for (const msg of [
    { type: 'key', code: 'F12', down: true },
    { type: 'key', code: 'KeyA', down: 1 },
    { type: 'url' },
    { type: 'touch', points: [{ id: 0, x: 1.01, y: 0 }] },
    {
      type: 'touch',
      points: [
        { id: 2, x: 0, y: 0 },
        { id: 2, x: 1, y: 1 },
      ],
    },
  ])
    assert.throws(() => inputMessage(msg));
  const keys = { type: 'key', code: 'ArrowRight', down: true };
  assert.deepEqual(inputMessage({ ...keys, arbitrary: 'discarded' }), keys);
  const sdp = [
    'v=0',
    'm=audio 9 UDP/TLS/RTP/SAVPF 111',
    'm=video 9 UDP/TLS/RTP/SAVPF 96',
    'c=IN IP4 192.0.2.1',
    'a=candidate:1 1 udp 100 192.0.2.1 12345 typ relay',
  ].join('\r\n');
  assert.equal(answerSdp({ type: 'answer', sdp }), sdp);
  for (const bad of [
    sdp.replace('typ relay', 'typ host'),
    sdp.replaceAll('192.0.2.1', '127.0.0.1'),
    sdp.replace('m=audio', 'm=application'),
    sdp + '\r\na=remote-candidates:1 127.0.0.1 80',
  ])
    assert.throws(() => answerSdp({ type: 'answer', sdp: bad }));
});

test('HTTP serves only viewer resources on the configured hostname', async (t) => {
  const service = await start(local);
  t.after(() => service.close());
  for (const path of ['/', '/client.js', '/style.css'])
    assert.equal((await fetch(local.origin + path)).status, 200);
  for (const path of [
    '/__private/courier.json',
    '/__private/opening-full.mp4',
    '/assets/index.js',
    '/game.mjs',
    '/seat',
    '/index.html',
  ])
    assert.equal((await fetch(local.origin + path)).status, 404);
  assert.equal((await fetch(local.origin, { method: 'POST' })).status, 405);
  assert.equal((await fetch(local.origin.replace('127.0.0.1', 'localhost'))).status, 403);
  assert.equal(service.url, `${local.origin}/`);
});

const seat = (origin, headers = {}) =>
  new WebSocket(`ws://127.0.0.1:${local.webPort}/seat`, { origin, headers });
const offer = 'v=0\r\ns=test\r\n';
const openGame = () => ({ offer, close() {} });
const firstMessage = async (ws) =>
  JSON.parse((await once(ws, 'message', { signal: AbortSignal.timeout(5000) }))[0]);

async function expectForbidden(ws) {
  const [error] = await once(ws, 'error', { signal: AbortSignal.timeout(5000) });
  assert.match(error.message, /403/);
}

async function expectDenied(ws) {
  const messages = [];
  ws.on('message', (data) => messages.push(JSON.parse(data).type));
  await once(ws, 'close', { signal: AbortSignal.timeout(5000) });
  assert.deepEqual(messages, ['error']);
}

test('loopback admits one direct local seat and refuses forwarded requests', async (t) => {
  let launches = 0;
  const service = await start(local, () => {
    launches++;
    return openGame();
  });
  t.after(() => service.close());
  for (const headers of [{ 'x-forwarded-for': '100.64.0.7' }, { 'tailscale-funnel-request': '1' }]) {
    assert.equal((await fetch(local.origin, { headers })).status, 403);
    await expectForbidden(seat(local.origin, headers));
  }
  assert.equal(launches, 0);
  const first = await firstMessage(seat(local.origin));
  assert.equal(first.type, 'offer');
  assert.equal(first.sdp, offer);
  await expectDenied(seat(local.origin));
  assert.equal(launches, 1);
});

test('a tailnet seat starts only for a matching untagged allowlisted identity', async (t) => {
  const config = {
    ...local,
    origin: 'https://game.example.ts.net:8452',
    friends: new Set(['player@example.test']),
  };
  const login = 'player@example.test';
  const ip = '100.64.0.7';
  const headers = { 'tailscale-user-login': login, 'x-forwarded-for': ip };
  const profile = { Node: { Tags: [] }, UserProfile: { LoginName: login } };
  let identity;
  let launches = 0;
  const service = await start(
    config,
    () => {
      launches++;
      return openGame();
    },
    (address) => (address === ip ? identity : undefined),
  );
  t.after(() => service.close());
  assert.equal((await fetch(local.origin)).status, 403);
  assert.equal(
    (await fetch(local.origin, { headers: { 'Tailscale-User-Login': 'other@example.test' } })).status,
    403,
  );
  assert.equal(
    (await fetch(local.origin, { headers: { 'Tailscale-User-Login': 'player@example.test' } })).status,
    200,
  );
  await expectForbidden(seat(config.origin));
  identity = profile;
  await expectForbidden(seat(local.origin, headers));
  await expectForbidden(seat(config.origin, { ...headers, 'tailscale-funnel-request': '1' }));
  await expectDenied(seat(config.origin, { 'tailscale-user-login': login }));
  const other = { LoginName: 'other@example.test' };
  identity = { Node: {}, UserProfile: other };
  await expectForbidden(seat(config.origin, { ...headers, 'tailscale-user-login': other.LoginName }));
  for (identity of [
    undefined,
    { ...profile, UserProfile: other },
    { ...profile, Node: { Tags: ['tag:test'] } },
  ]) {
    await expectDenied(seat(config.origin, headers));
  }
  assert.equal(launches, 0);
  identity = profile;
  const first = await firstMessage(seat(config.origin, headers));
  assert.equal(first.type, 'offer');
  assert.equal(first.sdp, offer);
  assert.equal(launches, 1);
});
