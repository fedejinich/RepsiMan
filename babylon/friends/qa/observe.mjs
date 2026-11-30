// Playwright evaluates each function in the indicated page, never in the game build.
export function watchHost() {
  const video = document.querySelector('#movie');
  const observation = (window.qaHost = { input: [], timeline: [], start: null, end: null });
  const now = () => performance.timeOrigin + performance.now();
  new MutationObserver(() => {
    if (document.body.dataset.view === 'race' && !observation.raceStart) observation.raceStart = now();
    if (document.body.dataset.view === 'result' && !observation.resultAt) observation.resultAt = now();
  }).observe(document.body, { attributes: true, attributeFilter: ['data-view'] });
  for (const type of ['keydown', 'keyup'])
    document.addEventListener(
      type,
      (e) => {
        observation.input.push({ type, code: e.code, trusted: e.isTrusted, at: now() });
      },
      true,
    );
  for (const type of ['playing', 'timeupdate', 'ended', 'waiting', 'stalled'])
    document.addEventListener(
      type,
      (e) => {
        if (e.target !== video || !video.currentSrc.endsWith('/__private/opening-full.mp4')) return;
        const at = now();
        observation.timeline.push([type, at, video.currentTime]);
        if (type === 'playing' && !observation.start) {
          observation.start = at - video.currentTime * 1000;
          observation.duration = video.duration;
        }
        if (type === 'ended') observation.end = at;
      },
      true,
    );
}

export async function watchViewer() {
  const video = document.querySelector('#game');
  const ctx = new AudioContext({ sampleRate: 48000 });
  await ctx.audioWorklet.addModule('/qa-meter.js');
  await ctx.resume();
  const worklet = new AudioWorkletNode(ctx, 'decoded-meter');
  const source = ctx.createMediaStreamSource(video.srcObject);
  source.connect(worklet).connect(ctx.destination); // Worklet output is zero, not a second audible copy.
  const canvas = new OffscreenCanvas(64, 48).getContext('2d', { willReadFrequently: true });
  let last;
  const log = (window.qaView = { frames: [], audio: [], anchors: [], input: [], sampleRate: ctx.sampleRate });
  const now = () => performance.timeOrigin + performance.now();
  worklet.port.onmessage = (e) => {
    log.audio.push(...e.data);
    log.anchors.push([ctx.currentTime, now()]);
  };
  for (const type of ['keydown', 'keyup'])
    document.addEventListener(
      type,
      (e) => {
        log.input.push({ type, code: e.code, trusted: e.isTrusted, at: now() });
      },
      true,
    );
  const frame = (t, metadata) => {
    canvas.drawImage(video, 0, 0, 64, 48);
    const pixels = canvas.getImageData(0, 0, 64, 48).data;
    let hash = 2166136261,
      diff = 0;
    for (let i = 0; i < pixels.length; i++)
      if (i % 4 !== 3) {
        hash = Math.imul(hash ^ pixels[i], 16777619);
        if (last) diff += Math.abs(pixels[i] - last[i]);
      }
    log.frames.push([
      performance.timeOrigin + t,
      hash >>> 0,
      diff / (64 * 48 * 3),
      metadata.presentedFrames,
      metadata.mediaTime,
    ]);
    last = pixels;
    video.requestVideoFrameCallback(frame);
  };
  video.requestVideoFrameCallback(frame);
}

export async function receiverStats() {
  const report = await window.qaPeer.getStats();
  const rows = [...report.values()];
  const transport = rows.find((r) => r.type === 'transport');
  const pair = report.get(transport.selectedCandidatePairId);
  const local = report.get(pair.localCandidateId),
    remote = report.get(pair.remoteCandidateId);
  return {
    at: performance.timeOrigin + performance.now(),
    pair: {
      local: local.candidateType,
      remote: remote.candidateType,
      url: local.url,
      relayProtocol: local.relayProtocol,
      currentRoundTripTime: pair.currentRoundTripTime,
      totalRoundTripTime: pair.totalRoundTripTime,
      responsesReceived: pair.responsesReceived,
      bytesReceived: pair.bytesReceived,
    },
    inbound: rows
      .filter((r) => r.type === 'inbound-rtp')
      .map((r) => ({ ...r, codec: report.get(r.codecId)?.mimeType })),
  };
}
