import { execFile, execFileSync } from 'node:child_process';
import { createServer, isIPv4, isIPv6 } from 'node:net';
import { isDeepStrictEqual, parseArgs, promisify } from 'node:util';

const loopback = '127.0.0.1';
const loginHeader = 'tailscale-user-login';

function port(value) {
  if (!/^\d+$/.test(value) || +value < 1 || +value > 65535) throw Error('Invalid port');
  if ([8451, 8449, 18967].includes(+value))
    throw Error(`Port ${+value} is reserved for the source; choose an unused port`);
  return +value;
}

function tailnetIPv4(ip) {
  return isIPv4(ip) && /^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip);
}

function humanLogin(value) {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    !/[^\x21-\x7e]|[,:]/.test(value) &&
    !/^tagged-devices$/i.test(value)
  );
}

function singleHeader(req, name) {
  if (!req.rawHeaders) return req.headers[name];
  let value;
  for (let i = 0; i < req.rawHeaders.length; i += 2) {
    if (req.rawHeaders[i].toLowerCase() !== name) continue;
    if (value !== undefined) return null;
    value = req.rawHeaders[i + 1];
  }
  return value;
}

export function allowsRequest(config, req) {
  const localHost = `${loopback}:${config.webPort}`;
  const host = singleHeader(req, 'host');
  const login = singleHeader(req, loginHeader);
  const origin = new URL(config.origin);
  if (singleHeader(req, 'tailscale-funnel-request') !== undefined) return false;
  if (origin.protocol === 'https:') {
    return (
      (host === localHost || host === origin.host) &&
      humanLogin(login) &&
      (!config.friends.size || config.friends.has(login))
    );
  }
  return (
    origin.protocol === 'http:' &&
    origin.hostname === loopback &&
    config.origin === origin.origin &&
    (host === localHost || host === origin.host) &&
    !config.friends.size &&
    login === undefined &&
    !['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto'].some(
      (name) => singleHeader(req, name) !== undefined,
    )
  );
}

const exec = promisify(execFile);
async function realWhois(ip) {
  const { stdout } = await exec('tailscale', ['whois', '--json', ip], { timeout: 3000, maxBuffer: 1 << 20 });
  return JSON.parse(stdout);
}

export async function verifiedSeat(config, req, lookup = realWhois) {
  if (!allowsRequest(config, req)) return false;
  if (new URL(config.origin).protocol !== 'https:') return true;
  const ip = singleHeader(req, 'x-forwarded-for');
  if (
    typeof ip !== 'string' ||
    !(tailnetIPv4(ip) || (isIPv6(ip) && /^fd7a:115c:a1e0:/i.test(ip) && !ip.includes('%')))
  )
    return false;
  try {
    const { Node, UserProfile } = await lookup(ip);
    return (
      Node !== null &&
      typeof Node === 'object' &&
      !Array.isArray(Node) &&
      (Node.Tags == null || (Array.isArray(Node.Tags) && Node.Tags.length === 0)) &&
      UserProfile?.LoginName === singleHeader(req, loginHeader)
    );
  } catch {
    return false;
  }
}

function tailscale(...command) {
  return JSON.parse(execFileSync('tailscale', [...command, '--json'], { timeout: 5000, maxBuffer: 8 << 20 }));
}

function checkServePort(serve, port, tcp, web = {}) {
  const onPort = ([key]) => key.endsWith(`:${port}`);
  if (Object.entries(serve.AllowFunnel ?? {}).some((entry) => onPort(entry) && entry[1]))
    throw Error(`Refusing Funnel on port ${port}`);
  const existingWeb = Object.fromEntries(Object.entries(serve.Web ?? {}).filter(onPort));
  if (serve.TCP?.[port] !== undefined || Object.keys(existingWeb).length) {
    if (!tcp || !isDeepStrictEqual(serve.TCP?.[port], tcp) || !isDeepStrictEqual(existingWeb, web)) {
      throw Error(`Tailscale port ${port} is already in use by a different service`);
    }
  }
  for (const session of Object.values(serve.Foreground ?? {})) checkServePort(session, port, tcp, web);
}

export function settings(args = process.argv.slice(2), ts = tailscale) {
  const { values } = parseArgs({
    args,
    options: {
      port: { type: 'string' },
      'media-port': { type: 'string' },
      'https-port': { type: 'string' },
      friend: { type: 'string', multiple: true, default: [] },
      tailnet: { type: 'boolean' },
      'media-via-serve': { type: 'boolean' },
    },
  });
  const sharing = values.tailnet || values.friend.length > 0;
  const webPort = port(values.port ?? (sharing ? '18971' : '19177'));
  const mediaPort = port(values['media-port'] ?? (sharing ? '18972' : '19178'));
  if (webPort === mediaPort) throw Error('Use distinct signaling and media ports');
  const origin = `http://${loopback}:${webPort}`;
  const friends = new Set(values.friend);
  const base = { webPort, mediaPort, origin: new URL(origin).origin, mediaIP: loopback, friends };
  if (values.friend.some((login) => !humanLogin(login))) throw Error('Expected a human Tailscale login');
  const viaServe = values['media-via-serve'];
  if (!sharing) {
    if (values['https-port'] !== undefined || viaServe)
      throw Error('--https-port and --media-via-serve require --tailnet or --friend LOGIN');
    return base;
  }
  const httpsPort = port(values['https-port'] ?? '8452');
  if ([mediaPort, webPort].includes(httpsPort)) throw Error('Use a dedicated HTTPS port');
  const { Self, BackendState } = ts('status');
  const dns = Self?.DNSName?.replace(/\.$/, '');
  const ip = Self?.TailscaleIPs?.find(tailnetIPv4);
  if (BackendState !== 'Running' || !ip || !/^(?:[a-z0-9-]+\.)+ts\.net$/i.test(dns))
    throw Error('Tailscale IPv4 and HTTPS DNS name required');
  const authority = `${dns}:${httpsPort}`;
  const serve = ts('serve', 'status') ?? {};
  checkServePort(
    serve,
    httpsPort,
    { HTTPS: true },
    { [authority]: { Handlers: { '/': { Proxy: origin } } } },
  );
  const target = `${loopback}:${mediaPort}`;
  checkServePort(serve, mediaPort, viaServe ? { TCPForward: target } : null);
  return {
    ...base,
    origin: new URL(`https://${authority}`).origin,
    mediaIP: viaServe ? loopback : ip,
    ...(viaServe && {
      guestMediaAddress: `${ip}:${mediaPort}`,
      mediaServeCommand: `tailscale serve --tcp=${mediaPort} tcp://${target}`,
    }),
  };
}

function probeTCP(host, port) {
  return new Promise((resolve, reject) => {
    const probe = createServer((socket) => socket.destroy());
    probe.once('error', reject);
    probe.listen({ host, port, exclusive: true }, () =>
      probe.close((error) => (error ? reject(error) : resolve())),
    );
  });
}

export async function checkMediaBind(config, bind = probeTCP) {
  const { mediaIP } = config;
  const mediaPort = port(config.mediaPort);
  if (mediaIP !== loopback && !tailnetIPv4(mediaIP))
    throw Error('Media must bind to loopback or the Tailscale IPv4 address');
  try {
    await bind(mediaIP, mediaPort);
  } catch (error) {
    const direct = mediaIP !== loopback;
    const advice =
      error.code === 'EADDRINUSE'
        ? 'Choose an unused --media-port.'
        : error.code === 'EADDRNOTAVAIL'
          ? 'The address is not bindable on this host.'
          : null;
    if (!advice) throw error;
    throw Error(
      `Cannot bind media TCP ${mediaIP}:${mediaPort} (${error.code}). ${advice}` +
        (direct ? ' Use --media-via-serve to bind on loopback with a manual Tailscale TCP forward.' : ''),
      { cause: error },
    );
  }
}
