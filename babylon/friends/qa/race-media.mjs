// Observe the running peers without instrumenting the game or requesting a second capture.
export async function raceMedia(host, client) {
  const cdp = await host.context().newCDPSession(host);
  let source;
  try {
    const { result } = await cdp.send('Runtime.evaluate', { expression: 'RTCPeerConnection.prototype' });
    const { objects } = await cdp.send('Runtime.queryObjects', { prototypeObjectId: result.objectId });
    const { result: measurement } = await cdp.send('Runtime.callFunctionOn', {
      objectId: objects.objectId,
      awaitPromise: true,
      functionDeclaration: `async function () {
        const sender = this[0].getSenders().find(s => s.track?.kind === 'video');
        const track = sender.track.getSettings();
        const stats = [...(await sender.getStats()).values()];
        const out = stats.find(r => r.type === 'outbound-rtp' && r.kind === 'video');
        const canvas = document.querySelector('#world');
        const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
        return {
          render: [gl.drawingBufferWidth, gl.drawingBufferHeight], capture: [track.width, track.height],
          encoded: [out.frameWidth, out.frameHeight], encoder: out.encoderImplementation,
          limitedBy: out.qualityLimitationReason, limitationSeconds: out.qualityLimitationDurations,
          view: document.body.dataset.view,
        };
      }`,
      returnByValue: true,
    });
    source = measurement.value;
  } finally {
    await cdp.detach();
  }
  const received = await client.evaluate(async () => {
    async function sample() {
      const report = [...(await window.receiver.getStats()).values()].filter((r) => r.type === 'inbound-rtp');
      return [report.find((r) => r.kind === 'video'), report.find((r) => r.kind === 'audio')];
    }
    const video = document.querySelector('video');
    const frames = [],
      sizes = new Set();
    let callback;
    function frame(t, { width, height }) {
      frames.push(t);
      sizes.add(`${width}x${height}`);
      callback = video.requestVideoFrameCallback(frame);
    }
    callback = video.requestVideoFrameCallback(frame);
    const [v0, a0] = await sample();
    await new Promise((resolve) => setTimeout(resolve, 2000));
    const [v, a] = await sample();
    video.cancelVideoFrameCallback(callback);
    const intervals = frames
      .slice(1)
      .map((t, i) => t - frames[i])
      .sort((a, b) => a - b);
    return {
      presentedSizes: [...sizes],
      callbacks: frames.length,
      intervalP95ms: Math.round(intervals[Math.floor(intervals.length * 0.95)]),
      decoded: [video.videoWidth, video.videoHeight],
      inbound: [v.frameWidth, v.frameHeight],
      fps: Math.round((1000 * (v.framesDecoded - v0.framesDecoded)) / (v.timestamp - v0.timestamp)),
      dropped: v.framesDropped - v0.framesDropped,
      samples: a.totalSamplesReceived - a0.totalSamplesReceived,
      concealed: a.concealedSamples - a0.concealedSamples,
    };
  });
  return { ...source, ...received, endView: await host.locator('body').getAttribute('data-view') };
}
