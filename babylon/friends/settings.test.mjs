import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:net';
import test from 'node:test';
import { allowsRequest, checkMediaBind, settings, verifiedSeat } from './settings.mjs';

const authority = 'console.example.ts.net:8452';
const localHost = '127.0.0.1:18971';
const self = { DNSName: 'console.example.ts.net.', TailscaleIPs: ['fd7a:115c:a1e0::1', '100.64.1.2'] };
function config(args = ['--tailnet'], serve = {}, status = { Self: self, BackendState: 'Running' }) {
  return settings(args, (...cmd) => {
    if (cmd.join(' ') === 'status') return status;
    if (cmd.join(' ') === 'serve status') return serve;
    assert.fail(`Unexpected Tailscale operation: ${cmd}`);
  });
}

const request = (host, login, ...moreHeaders) => ({
  rawHeaders: ['Host', host, ...(login === undefined ? [] : ['Tailscale-User-Login', login]), ...moreHeaders],
});

test('local preview stays local; tailnet and friend modes both require Serve identity', () => {
  const local = settings([], () => assert.fail('local preview must not require Tailscale'));
  const previewHost = new URL(local.origin).host;
  assert.notEqual(local.webPort, config().webPort);
  assert.notEqual(local.mediaPort, config().mediaPort);
  assert.ok(allowsRequest(local, request(previewHost)));
  const qa = { ...local, origin: 'http://127.0.0.1:19245' };
  for (const host of [previewHost, '127.0.0.1:19245']) assert.ok(allowsRequest(qa, request(host)));
  for (const bad of [
    'http://localhost:19245',
    'http://user@127.0.0.1:19245',
    qa.origin + '/file',
    qa.origin + '?a=1',
    qa.origin + '#path',
  ]) {
    assert.equal(allowsRequest({ ...qa, origin: bad }, request(previewHost)), false);
  }
  assert.equal(allowsRequest(local, request(authority, 'alice')), false);
  assert.equal(allowsRequest(local, request(previewHost, 'alice')), false);
  assert.equal(allowsRequest(local, request(previewHost, undefined, 'X-Forwarded-For', '100.90.0.1')), false);
  assert.throws(() => config(['--media-via-serve']), /requires?/);
  assert.throws(() => config(['--https-port=8452']), /requires?/);

  for (const args of [
    ['--tailnet'],
    ['--friend=alice', '--friend=bob'],
    ['--tailnet', '--friend=alice', '--friend=bob'],
  ]) {
    const cfg = config(args);
    assert.equal(cfg.origin, `https://${authority}`);
    for (const host of [authority, localHost]) {
      assert.ok(allowsRequest(cfg, request(host, 'alice')));
      assert.ok(allowsRequest(cfg, request(host, 'bob')));
      assert.equal(allowsRequest(cfg, request(host)), false);
      assert.equal(
        allowsRequest(cfg, request(host, 'ALICE')),
        !args.some((arg) => arg.startsWith('--friend')),
      );
    }
    for (const host of [
      'localhost:18971',
      'other.example.ts.net:8452',
      authority + '.',
      authority.toUpperCase(),
    ]) {
      assert.equal(allowsRequest(cfg, request(host, 'alice')), false);
    }
  }
});

test('only one exact Host and one human login from the official header are eligible', () => {
  const cfg = config();
  for (const login of [
    '',
    '  ',
    ' alice',
    'alice ',
    'alice,bob',
    'alice\tbob',
    'tag:console',
    'tagged-devices',
    'a\0b',
    'a\x7fb',
    'a\rb',
    'a\nb',
  ]) {
    assert.equal(allowsRequest(cfg, request(authority, login)), false, JSON.stringify(login));
    assert.throws(() => config(['--friend', login]), /human Tailscale login/);
  }
  for (const req of [
    request(authority, 'alice', 'TAILSCALE-USER-LOGIN', 'alice'),
    request(authority, 'alice', 'hOsT', authority),
    request(authority, 'alice', 'Tailscale-Funnel-Request', '?1'),
    request(authority, undefined, 'Tailscale_User_Login', 'alice'),
    request(authority, undefined, 'X-Forwarded-User', 'alice'),
  ]) {
    assert.equal(allowsRequest(cfg, req), false);
  }
  assert.ok(allowsRequest(cfg, request(authority, 'a.l+ice@example.org')));
});

test('seat verification binds the Serve login to the tailnet source node owner', async () => {
  const cfg = config(['--friend=alice']);
  const who = { Node: { ID: 12 }, UserProfile: { LoginName: 'alice' } };
  for (const ip of ['100.64.0.0', '100.127.255.255', 'FD7A:115C:A1E0::1']) {
    const req = request(authority, 'alice', 'X-Forwarded-For', ip);
    const seen = [];
    assert.ok(
      await verifiedSeat(cfg, req, (addr) => {
        seen.push(addr);
        return who;
      }),
    );
    assert.deepEqual(seen, [ip]);
    for (const invalid of [
      null,
      {},
      { Node: who.Node },
      { UserProfile: who.UserProfile },
      { ...who, Node: null },
      { ...who, Node: { Tags: ['tag:game'] } },
      { ...who, Node: { Tags: 'bad' } },
      { ...who, UserProfile: { LoginName: 'Alice' } },
    ]) {
      assert.equal(await verifiedSeat(cfg, req, () => invalid), false);
    }
    assert.equal(await verifiedSeat(cfg, req, () => Promise.reject(Error('unavailable'))), false);
  }
});

test('local seats never need whois; in tailnet mode ambiguous or non-tailnet sources never reach it', async () => {
  let calls = 0;
  const lookup = () => {
    calls++;
    return { Node: {}, UserProfile: { LoginName: 'alice' } };
  };
  assert.ok(await verifiedSeat(config([]), request(new URL(config([]).origin).host), lookup));
  assert.equal(await verifiedSeat(config([]), request(authority), lookup), false);
  const cfg = config(['--friend=alice']);
  const forwarded = (...v) => request(authority, 'alice', ...v.flatMap((ip) => ['X-Forwarded-For', ip]));
  for (const req of [
    request(authority, undefined, 'X-Forwarded-For', '100.64.1.1'),
    request(authority, 'bob', 'X-Forwarded-For', '100.64.1.1'),
    forwarded(),
    forwarded('100.64.1.1', '100.64.1.1'),
    ...[
      '',
      '100.64.1.1, 100.64.1.1',
      '100.64.1.1:1234',
      ' 100.64.1.1',
      '127.0.0.1',
      '100.63.255.255',
      '100.128.0.0',
      '::ffff:100.64.1.1',
      'fd7a:115c:a1e1::1',
      'fd7a:115c:a1e0::1%utun0',
    ].map((ip) => forwarded(ip)),
  ]) {
    assert.equal(await verifiedSeat(cfg, req, lookup), false);
  }
  assert.equal(calls, 0);
});

test('media advertises the same self IP for direct and manual TCP Serve modes', () => {
  assert.equal(config().mediaIP, '100.64.1.2');
  const via = config(['--tailnet', '--media-via-serve', '--media-port=19172']);
  assert.equal(via.mediaIP, '127.0.0.1');
  assert.equal(via.guestMediaAddress, '100.64.1.2:19172');
  assert.equal(via.mediaServeCommand, 'tailscale serve --tcp=19172 tcp://127.0.0.1:19172');
  for (const ips of [[], ['127.0.0.1'], ['100.0.1.2'], ['100.128.1.2'], ['100.64.1.256']]) {
    assert.throws(
      () => config(['--tailnet'], {}, { BackendState: 'Running', Self: { ...self, TailscaleIPs: ips } }),
      /Tailscale IPv4/,
    );
  }
});

test('source ports are reserved and each listener needs a separate port', () => {
  for (const port of [8449, 8451, 18967]) {
    for (const opt of ['--port', '--media-port', '--https-port'])
      assert.throws(() => config(['--tailnet', opt, `${port}`]), /reserved/);
  }
  assert.throws(() => config(['--media-port=19177']), /distinct/);
  assert.throws(() => config(['--tailnet', '--https-port=18972']), /dedicated/);
});

const httpsRoute = {
  TCP: { 8452: { HTTPS: true } },
  Web: { [authority]: { Handlers: { '/': { Proxy: `http://${localHost}` } } } },
};
const mediaRoute = { TCP: { 18972: { TCPForward: '127.0.0.1:18972' } } };
const via = ['--tailnet', '--media-via-serve'];
test('matching HTTPS and media Serve routes may remain in place; other routes are untouched', () => {
  config(via, {
    TCP: { 8449: { HTTPS: true }, ...httpsRoute.TCP, ...mediaRoute.TCP },
    Web: httpsRoute.Web,
    AllowFunnel: { 'other.ts.net:443': true },
  });
  config(via, { Foreground: { one: httpsRoute, two: mediaRoute } });
  assert.throws(() => config(['--tailnet'], mediaRoute), /already in use/);
  for (const serve of [
    { Web: httpsRoute.Web },
    { TCP: httpsRoute.TCP },
    { TCP: { 8452: { HTTP: true } }, Web: httpsRoute.Web },
    { ...httpsRoute, Web: { ...httpsRoute.Web, 'other.ts.net:8452': { Handlers: {} } } },
    {
      ...httpsRoute,
      Web: {
        [authority]: { Handlers: { ...httpsRoute.Web[authority].Handlers, '/other': { Text: 'occupied' } } },
      },
    },
    { ...httpsRoute, Web: { [authority]: { Handlers: { '/': { Proxy: 'http://127.0.0.1:18967' } } } } },
    { TCP: { 18972: { TCPForward: '127.0.0.1:18967' } } },
    { TCP: { 18972: { ...mediaRoute.TCP[18972], TerminateTLS: 'example.ts.net' } } },
  ]) {
    assert.throws(() => config(via, serve), /already in use/);
    assert.throws(() => config(via, { Foreground: { one: serve } }), /already in use/);
  }
  for (const port of [8452, 18972]) {
    assert.throws(
      () => config(via, { Foreground: { one: { AllowFunnel: { [`other.ts.net:${port}`]: true } } } }),
      /Funnel/,
    );
  }
});

test('preflight reports unavailable direct binds and never falls back to a wildcard', async () => {
  for (const code of ['EADDRNOTAVAIL', 'EADDRINUSE']) {
    const calls = [];
    await assert.rejects(
      checkMediaBind(config(), (ip, port) => {
        calls.push([ip, port]);
        throw Object.assign(Error(code), { code });
      }),
      new RegExp(`100\\.64\\.1\\.2:18972.*${code}.*--media-via-serve`),
    );
    assert.deepEqual(calls, [['100.64.1.2', 18972]]);
  }
  for (const mediaPort of [0, undefined, 8449, 8451, 18967]) {
    await assert.rejects(
      checkMediaBind({ mediaIP: '127.0.0.1', mediaPort }, () => assert.fail('unexpected bind')),
      /reserved|Invalid port/,
    );
  }
  for (const ip of ['0.0.0.0', '::', '', undefined, 'localhost']) {
    await assert.rejects(
      checkMediaBind({ mediaIP: ip, mediaPort: 18972 }, () => assert.fail('unexpected bind')),
      /must bind/,
    );
  }
});

test('preflight detects an occupied loopback port and releases a successful bind', async () => {
  const held = createServer();
  held.listen(0, '127.0.0.1');
  await once(held, 'listening');
  const cfg = { mediaIP: '127.0.0.1', mediaPort: held.address().port };
  try {
    await assert.rejects(checkMediaBind(cfg), /EADDRINUSE.*--media-port/);
  } finally {
    await new Promise((resolve) => held.close(resolve));
  }
  await checkMediaBind(cfg);
  await checkMediaBind(cfg);
});
