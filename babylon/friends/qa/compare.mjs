import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

function quantile(values, q) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) * q)];
}

const step = 20;
export function filmEnvelope(path) {
  // The PCM buffer lives in memory only. Return one energy measurement per 20 ms.
  const bytes = execFileSync(
    'ffmpeg',
    ['-v', 'error', '-i', path, '-map', '0:a:0', '-f', 'f32le', '-ar', '16000', '-ac', '2', 'pipe:1'],
    { maxBuffer: 32 * 1024 * 1024 },
  );
  const samples = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
  const rms = [];
  for (let i = 0; i + 640 <= samples.length; i += 640) {
    let sum = 0;
    for (let j = 0; j < 640; j++) sum += samples[i + j] ** 2;
    rms.push(Math.sqrt(sum / 640));
  }
  return rms;
}

function alignAudio({ viewer, host }, reference) {
  const epochs = viewer.anchors.map(([sec, at]) => at - sec * 1000);
  const epoch = quantile(epochs, 0.5);
  const series = new Map();
  for (const [first, n, rms, , missing] of viewer.audio) {
    const t = epoch + (1000 * (first + n / 2)) / viewer.sampleRate - host.start;
    series.set(Math.floor(t / step), missing ? null : rms);
  }
  const nearest = (index) => (series.has(index) ? series.get(index) : series.get(index - 1));
  const db = (x) => Math.max(-70, 20 * Math.log10(x || 1e-9));
  let best = { correlation: -1 };
  for (let lag = -5; lag <= 100; lag++) {
    let n = 0,
      x = 0,
      y = 0,
      xx = 0,
      yy = 0,
      xy = 0;
    for (let i = 0; i < reference.length; i++) {
      const sample = nearest(i + lag);
      if (sample == null) continue;
      const a = db(reference[i]),
        b = db(sample);
      n++;
      x += a;
      y += b;
      xx += a * a;
      yy += b * b;
      xy += a * b;
    }
    const r = (xy - (x * y) / n) / Math.sqrt((xx - (x * x) / n) * (yy - (y * y) / n));
    if (r > best.correlation) best = { lagBins: lag, lagMs: lag * step, correlation: r };
  }
  assert(best.correlation > 0.65, 'Decoded PCM does not match the reference film: ' + JSON.stringify(best));
  const aligned = reference.map((_, i) => nearest(i + best.lagBins) ?? null);
  assert(
    aligned.filter((x) => x != null).length > reference.length * 0.99,
    'Opening audio window did not cover the film',
  );
  return { ...best, clockAnchorSpreadMs: quantile(epochs, 0.99) - quantile(epochs, 0.01), aligned };
}

function runs(mask, minimum) {
  const spans = [];
  let from = 0;
  for (let i = 0; i <= mask.length; i++)
    if (!mask[i]) {
      if ((i - from) * step >= minimum) spans.push({ atMs: from * step, durationMs: (i - from) * step });
      from = i + 1;
    }
  return spans;
}

function videoWindow({ viewer, host }, from, to) {
  const frames = viewer.frames.filter(([at]) => at >= host.start + from && at < host.start + to);
  const gaps = frames.slice(1).map(([at], i) => at - frames[i][0]);
  assert(frames.length >= (to - from) / 1000, 'Not enough compositor callbacks for moving video');
  const changes = frames.slice(1).filter((f, i) => f[1] !== frames[i][1]).length;
  return {
    sourceWindowMs: [from, to],
    callbacks: frames.length,
    fps: (frames.length * 1000) / (to - from),
    differentFromPrevious: changes,
    distinctHashes: new Set(frames.map((f) => f[1])).size,
    meanRgbDifferenceOverOne: frames.slice(1).filter((f) => f[2] > 1).length,
    presentedFrameCounterDelta: frames.at(-1)[3] - frames[0][3],
    p50GapMs: quantile(gaps, 0.5),
    p95GapMs: quantile(gaps, 0.95),
    maxGapMs: Math.max(...gaps),
  };
}

export function summarize(trial, reference) {
  const audio = alignAudio(trial, reference);
  const elapsed = trial.host.end - trial.host.start;
  assert(Math.abs(elapsed - trial.host.duration * 1000) < 1500, 'Host film stalled or skipped');
  const rtcDelta = trial.stats.at(-1).inbound.map((end) => {
    const before = trial.stats[0].inbound.find((r) => r.id === end.id);
    const keys = [
      'bytesReceived',
      'packetsReceived',
      'packetsLost',
      'framesDecoded',
      'framesDropped',
      'freezeCount',
      'totalFreezesDuration',
      'totalSamplesReceived',
      'concealedSamples',
      'silentConcealedSamples',
      'concealmentEvents',
      'insertedSamplesForDeceleration',
      'removedSamplesForAcceleration',
    ];
    return {
      kind: end.kind,
      codec: end.codec,
      ...Object.fromEntries(
        keys
          .filter((k) => typeof before?.[k] === 'number' && typeof end[k] === 'number')
          .map((k) => [k, end[k] - before[k]]),
      ),
    };
  });
  const { aligned, ...alignment } = audio;
  const race = { ...trial, host: { start: trial.host.raceStart } };
  assert(trial.host.resultAt - trial.host.raceStart >= 4500, 'Race ended before the moving window');
  return {
    alignment,
    aligned,
    summary: {
      mode: trial.mode,
      openingSeconds: trial.host.duration,
      audioAlignment: alignment,
      nearSilentOver100ms: runs(
        aligned.map((x) => x != null && x < 0.001),
        100,
      ),
      missingPcmBins: aligned.filter((x) => x == null).length,
      filmVideo: videoWindow(trial, 8000, 28000),
      raceVideo: videoWindow(race, 1000, 4500),
      raceResult: 'Lo esquivaste.',
      inputOneWayMs: trial.inputOneWayMs,
      rtcDelta,
      pair: trial.stats.at(-1).pair,
      counters: trial.counters,
    },
  };
}

export function compare(direct, shaped, reference) {
  return {
    binMs: step,
    quietRmsBelow: 0.001,
    referenceAndDirectRmsAbove: 0.003,
    minimumMs: 100,
    shapedQuietWhileDirectAndReferenceAudible: runs(
      shaped.map((x, i) => x != null && x < 0.001 && direct[i] > 0.003 && reference[i] > 0.003),
      100,
    ),
    directQuietWhileShapedAndReferenceAudible: runs(
      direct.map((x, i) => x != null && x < 0.001 && shaped[i] > 0.003 && reference[i] > 0.003),
      100,
    ),
  };
}
