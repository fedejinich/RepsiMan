import { chromium } from 'playwright';

const viewport = { width: 960, height: 720 };
const privateMedia = new Set(['/__private/opening-full.mp4', '/__private/title.wav']);

async function capture({ turn, viewport }) {
  const handle = crypto.randomUUID();
  navigator.mediaDevices.setCaptureHandleConfig({ handle, permittedOrigins: [location.origin] });
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { displaySurface: 'browser', frameRate: { ideal: 60 }, cursor: 'never' },
    audio: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: 2,
      suppressLocalAudioPlayback: true,
    },
    preferCurrentTab: true,
    selfBrowserSurface: 'include',
    systemAudio: 'exclude',
    surfaceSwitching: 'exclude',
  });
  const [video] = stream.getVideoTracks();
  const [audio] = stream.getAudioTracks();
  const settings = audio?.getSettings();
  if (
    video?.getSettings().displaySurface !== 'browser' ||
    video.getCaptureHandle()?.handle !== handle ||
    !settings ||
    settings.channelCount !== 2 ||
    settings.echoCancellation !== false ||
    settings.noiseSuppression !== false ||
    settings.autoGainControl !== false ||
    settings.suppressLocalAudioPlayback !== true
  )
    throw Error('Tab capture unavailable');

  await video.applyConstraints({
    width: { exact: viewport.width },
    height: { exact: viewport.height },
    frameRate: { ideal: 60 },
  });
  audio.contentHint = 'music';
  video.contentHint = 'detail';
  const pc = new RTCPeerConnection({
    iceServers: [turn],
    iceTransportPolicy: 'relay',
    bundlePolicy: 'max-bundle',
  });
  for (const track of [audio, video]) {
    track.addEventListener('ended', () => window.endGameSession(), { once: true });
    const transceiver = pc.addTransceiver(track, { direction: 'sendonly', streams: [stream] });
    if (track === video) {
      // Prefer the hardware encoder on the Mac host; keep fallbacks for other receivers.
      const codecs = RTCRtpSender.getCapabilities('video').codecs;
      const h264 = (c) => c.mimeType.toLowerCase() === 'video/h264';
      transceiver.setCodecPreferences([...codecs.filter(h264), ...codecs.filter((c) => !h264(c))]);
      const params = transceiver.sender.getParameters();
      params.degradationPreference = 'maintain-resolution';
      await transceiver.sender.setParameters(params);
    } else {
      transceiver.setCodecPreferences(
        RTCRtpSender.getCapabilities('audio').codecs.filter((c) => c.mimeType.toLowerCase() === 'audio/opus'),
      );
    }
  }
  pc.oniceconnectionstatechange = () => {
    if (pc.iceConnectionState === 'failed') window.endGameSession();
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed') window.endGameSession();
  };
  const offer = await pc.createOffer();
  const opus = offer.sdp.match(/^a=rtpmap:(\d+) opus\/48000\/2\r?$/im);
  if (!opus) throw Error('Stereo Opus unavailable');
  offer.sdp = offer.sdp.replace(
    new RegExp(`(a=fmtp:${opus[1]} [^\\r\\n]+)`),
    '$1;sprop-stereo=1;stereo=1;maxaveragebitrate=192000',
  );
  await pc.setLocalDescription(offer);
  if (pc.iceGatheringState !== 'complete') {
    await new Promise((resolve) => {
      pc.onicegatheringstatechange = () => {
        if (pc.iceGatheringState === 'complete') resolve();
      };
    });
  }
  const sdp = pc.localDescription.sdp;
  const candidates = sdp.match(/^a=candidate:.*$/gm) ?? [];
  if (!candidates.length || candidates.some((line) => !line.includes(' typ relay')))
    throw Error('Relay unavailable');
  return { sdp, pc };
}

function controls(page, cdp) {
  const keys = new Set();
  let contacts = new Map();
  const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  return async (msg) => {
    if (msg.type === 'key') {
      if (keys.has(msg.code) === msg.down) return;
      if (msg.down) {
        await page.keyboard.down(msg.code);
        keys.add(msg.code);
      } else {
        await page.keyboard.up(msg.code);
        keys.delete(msg.code);
      }
      return;
    }
    if (msg.type === 'reset') {
      if (contacts.size) await touch('touchCancel', []);
      contacts.clear();
      for (const key of keys) await page.keyboard.up(key);
      keys.clear();
      return;
    }
    const next = new Map(
      msg.points.map(({ id, x, y }) => [
        id,
        {
          id,
          x: Math.min(viewport.width - 1, x * viewport.width),
          y: Math.min(viewport.height - 1, y * viewport.height),
        },
      ]),
    );
    const ended = [...contacts.values()].filter((p) => !next.has(p.id));
    const moved = [...next.values()].filter(
      (p) => contacts.has(p.id) && (contacts.get(p.id).x !== p.x || contacts.get(p.id).y !== p.y),
    );
    const started = [...next.values()].filter((p) => !contacts.has(p.id));
    if (ended.length) await touch('touchEnd', ended);
    if (moved.length) await touch('touchMove', moved);
    if (started.length) await touch('touchStart', started);
    contacts = next;
  };
}

function watchControls() {
  const title = document.querySelector('#title-frame');
  let previous;
  function update() {
    const view = document.body.dataset.view;
    const mode =
      view === 'intro' ? (['film', 'approach'].includes(title.dataset.phase) ? 'skip' : 'start') : view;
    if (previous !== mode) window.showGameControls(mode);
    previous = mode;
  }
  const observer = new MutationObserver(update);
  observer.observe(document.body, { attributes: true, attributeFilter: ['data-view'] });
  observer.observe(title, { attributes: true, attributeFilter: ['data-phase'] });
  update();
}

export async function openGame({ turn, signal, onFailure, onControls, gamePort = 18967 }) {
  if (!Number.isInteger(gamePort) || gamePort < 1 || gamePort > 65535) throw Error('Invalid game port');
  const game = new URL(`http://127.0.0.1:${gamePort}/?art=original&presentation=stream`);
  signal.throwIfAborted();
  const launching = chromium.launch({
    channel: 'chrome',
    headless: true,
    chromiumSandbox: true,
    args: ['--auto-accept-this-tab-capture'],
    ignoreDefaultArgs: ['--mute-audio'],
  });
  let closing, peer;
  function close() {
    signal.removeEventListener('abort', close);
    return (closing ??= launching.then(
      async (browser) => {
        if (peer)
          await Promise.race([
            peer
              .evaluate(({ pc }) => {
                for (const sender of pc.getSenders()) sender.track?.stop();
                pc.close();
              })
              .catch(() => {}),
            new Promise((resolve) => setTimeout(resolve, 500).unref()),
          ]);
        await browser.close();
      },
      () => {},
    ));
  }
  function fail(reason) {
    if (closing) return;
    void close();
    onFailure(reason);
  }
  signal.addEventListener('abort', close, { once: true });
  const deadline = setTimeout(() => fail('Game setup timed out'), 45_000);
  try {
    const browser = await launching;
    signal.throwIfAborted();
    browser.once('disconnected', () => fail('Browser disconnected'));
    const context = await browser.newContext({
      viewport,
      hasTouch: true,
      acceptDownloads: false,
      serviceWorkers: 'block',
    });
    const page = await context.newPage();
    for (const event of ['crash', 'close', 'filechooser', 'dialog', 'download', 'pageerror']) {
      page.on(event, () => fail('Game unavailable'));
    }
    context.on('page', () => fail('Unexpected game window'));
    page.on('framenavigated', (frame) => {
      if (frame !== page.mainFrame() || frame.url() !== game.href) fail('Unexpected navigation');
    });
    await page.exposeFunction('endGameSession', () => fail('Game stream unavailable'));
    let initial = true;
    await context.routeWebSocket('**/*', (ws) => {
      ws.close();
      fail('Unexpected connection');
    });
    async function gameRequest(route) {
      const request = route.request();
      const url = new URL(request.url());
      const document = request.isNavigationRequest();
      if (
        url.origin !== game.origin ||
        !['GET', 'HEAD'].includes(request.method()) ||
        (document && (!initial || url.href !== game.href)) ||
        (!document && !url.pathname.startsWith('/assets/') && !url.pathname.startsWith('/__private/')) ||
        (request.resourceType() === 'media' && !privateMedia.has(url.pathname))
      ) {
        await route.abort();
        fail('Unexpected game request');
        return;
      }
      if (!document) return route.continue();
      initial = false;
      const response = await route.fetch({ maxRedirects: 0 });
      if (!response.ok()) {
        await route.abort();
        fail('Game unavailable');
        return;
      }
      const headers = response.headers();
      const media = [...privateMedia].map((path) => game.origin + path).join(' ');
      const policy = `media-src ${media}; connect-src 'self'; frame-src 'none'; form-action 'none'; object-src 'none'; base-uri 'none'`;
      headers['content-security-policy'] = [headers['content-security-policy'], policy]
        .filter(Boolean)
        .join(', ');
      await route.fulfill({ response, headers });
    }
    await context.route('**/*', (route) => gameRequest(route).catch(() => fail('Game asset unavailable')));
    page.on('requestfailed', (request) => {
      if (request.failure()?.errorText !== 'net::ERR_ABORTED') fail('Game asset unavailable');
    });
    page.on('response', (response) => {
      const url = new URL(response.url());
      // The game's optional menu portrait has no replacement asset when absent.
      if (response.status() === 404 && url.pathname === '/__private/kusne-head.webp') return;
      if (response.status() >= 300) fail('Game asset unavailable');
    });
    await page.addInitScript(() => {
      document.addEventListener('securitypolicyviolation', (event) => {
        if (event.effectiveDirective === 'media-src') window.endGameSession();
      });
      window.addEventListener(
        'error',
        (event) => {
          if (event.target instanceof HTMLMediaElement) window.endGameSession();
        },
        true,
      );
    });
    await page.goto(game.href);
    await page.locator('body[data-view="intro"]').waitFor();
    await page.evaluate(
      async (paths) => {
        await Promise.all(
          paths.map(async (path) => {
            const response = await fetch(path, { method: 'HEAD', redirect: 'error' });
            if (!response.ok) throw Error('Private media unavailable');
          }),
        );
      },
      [...privateMedia],
    );
    if ((await page.locator('body').getAttribute('data-presentation')) !== 'stream') {
      console.error('The source preview needs the matching stream presentation build.');
      throw Error('Source build mismatch');
    }
    if (onControls) {
      await page.exposeFunction('showGameControls', onControls);
      await page.evaluate(watchControls);
    }
    peer = await page.evaluateHandle(capture, { turn, viewport });
    const offer = await peer.evaluate(({ sdp }) => sdp);
    const dispatch = controls(page, await context.newCDPSession(page));
    let queue = Promise.resolve();
    return {
      page,
      offer,
      close,
      answer: (sdp) => peer.evaluate(({ pc }, sdp) => pc.setRemoteDescription({ type: 'answer', sdp }), sdp),
      input(msg) {
        return (queue = queue.then(() => dispatch(msg)));
      },
    };
  } catch {
    if (!signal.aborted) fail('Game setup failed');
    await close();
    throw Error('Game unavailable');
  } finally {
    clearTimeout(deadline);
  }
}
