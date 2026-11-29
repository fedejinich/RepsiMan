// Run with Node 22.13+ and miniflare@4 on NODE_PATH. D1 is ephemeral and local.
const { strict: assert } = require('node:assert');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { test } = require('node:test');
const { Miniflare } = require('miniflare');

const { onRequest } = require('../functions/api/[[path]].js');

test('Pages keeps 1-1 read-only, including recovery-window clients', async t => {
  const mf = new Miniflare({ modules: true, script: 'export default {}',
    d1Databases: ['LEADERBOARD_DB'], d1Persist: false, compatibilityDate: '2026-01-01' });
  t.after(() => mf.dispose());
  const db = await mf.getD1Database('LEADERBOARD_DB');
  for (const migration of ['0001_leaderboard.sql', '0002_leaderboard_recovery.sql']) {
    const sql = readFileSync(resolve(__dirname, '../migrations', migration), 'utf8');
    await db.exec(sql.replaceAll('\n', ' '));
  }
  const now = Date.UTC(2026, 7, 1);
  t.mock.method(Date, 'now', () => now);
  const playerId = crypto.randomUUID(), token = crypto.randomUUID();
  const board = { level: '1-1', route: 'campaign', ruleset: 'enhanced' };
  const run = { playerId, token, name: 'Early clear', ticks: 120, flags: 0, build: 'old' };
  const entry = { ...board, ticks: 120, achievedAt: now };
  await db.prepare('INSERT INTO leaderboard_tokens VALUES (?, ?, ?, ?, ?, ?, ?, NULL)')
    .bind(token, playerId, '1-1', 'campaign', 'enhanced', now - 100, now + 1000).run();
  await db.prepare('INSERT INTO leaderboard_runs VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(playerId, 'Early clear', '1-1', 'campaign', 'enhanced', 900, 0, 'old', now - 100).run();

  async function api(path, body) {
    const request = new Request('https://local.example/api/' + path, body && { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const response = await onRequest({ request, env: { LEADERBOARD_DB: db } });
    return [response.status, await response.json()];
  }
  async function snapshot() {
    return Promise.all(['tokens', 'submissions', 'runs', 'recoveries'].map(async table =>
      (await db.prepare(`SELECT * FROM leaderboard_${table} ORDER BY rowid`).all()).results));
  }
  const before = await snapshot();
  for (const [path, body] of [['runs/start', { ...board, playerId }], ['runs', run],
    ['recovery', { playerId, name: run.name, entries: [{ ...entry, level: '1-2' }, entry] }]]) {
    assert.equal((await api(path, body))[0], 403, path);
    assert.deepEqual(await snapshot(), before);
  }
  const query = new URLSearchParams({ ...board, playerId });
  assert.deepEqual(await api('leaderboard?' + query), [200, { entries: [
    { name: 'Early clear', ticks: 900, recovered: false }], playerRank: 1, playerBest: 900 }]);
  const [status, next] = await api('runs/start', { ...board, level: '1-2', playerId });
  assert.equal(status, 201);
  assert.deepEqual(await api('runs', { ...run, token: next.token }), [200, { ok: true, rank: 1, bestTicks: 120 }]);
  assert.deepEqual(await api('recovery', { playerId, name: run.name, entries: [{ ...entry, level: '1-3' }] }),
    [201, { ok: true, imported: 1 }]);
});
