() => {
  const data = window.pacing = { frames: [], states: [], bytesAtTick: {}, audio: [], pcm: [], keys: [], errors: [], events: [] };
  const WS = window.WebSocket;
  window.WebSocket = class extends WS {
    constructor(...args) {
      super(...args);
      let bytes = 0;
      this.addEventListener('message', ({ data: payload }) => {
        if (typeof payload !== 'string') {
          bytes += payload.byteLength || 0;
          return;
        }
        const msg = JSON.parse(payload);
        if (msg.type === 'state') {
          const tick = msg.active && msg.level === '1-1' ? msg.ticks : null;
          data.states.push([performance.now(), tick]);
          if (tick !== null) data.bytesAtTick[tick] = bytes;
        }
        if (msg.type !== 'state') data.events.push([Math.round(performance.now()), msg.type, msg.message]);
        if (msg.type === 'result' || msg.type === 'error') data.errors.push(msg.message);
      });
    }
  };
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function(when, ...args) {
    const result = start.call(this, when, ...args);
    if (this.buffer?.length > 1 && this.context.state === 'running') {
      const time = this.context.getOutputTimestamp();
      const wall = time.performanceTime + (when - time.contextTime) * 1000;
      data.audio.push([wall, wall + this.buffer.duration * 1000]);
    }
    return result;
  };
  window.addEventListener('keydown', e => data.keys.push([performance.now(), e.code]), true);
  let stream;
  data.arm = async () => {
    stream = await navigator.mediaDevices.getDisplayMedia({preferCurrentTab: true,
      video: {frameRate: {ideal: 60, max: 60}}, audio: {suppressLocalAudioPlayback: true,
        echoCancellation: false, autoGainControl: false, noiseSuppression: false}});
  };
  data.capture = () => {
    const track = stream.getVideoTracks()[0];
    const audio = stream.getAudioTracks()[0];
    if (!audio) throw Error('No tab audio');
    const pcmReader = new MediaStreamTrackProcessor({track: audio}).readable.getReader();
    const readAudio = async () => {
      for (;;) {
        const {done, value: chunk} = await pcmReader.read();
        if (done) return;
        try {
          const buffer = new Float32Array(chunk.numberOfFrames);
          chunk.copyTo(buffer, {planeIndex: 0, format: 'f32-planar'});
          let peak = 0;
          for (const v of buffer) peak = Math.max(peak, Math.abs(v));
          data.pcm.push([performance.now(), chunk.timestamp / 1000, chunk.numberOfFrames*1000/chunk.sampleRate, peak]);
        } finally { chunk.close(); }
      }
    };
    readAudio().catch(e => data.errors.push(String(e)));
    data.settings = track.getSettings();
    if (data.settings.displaySurface !== 'browser') throw Error('Expected tab capture');
    const reader = new MediaStreamTrackProcessor({track}).readable.getReader();
    const sample = new OffscreenCanvas(128, 96).getContext('2d', {willReadFrequently: true});
    const rect = document.getElementById('screen').getBoundingClientRect();
    if (rect.top < 0 || rect.bottom > innerHeight || rect.left < 0 || rect.right > innerWidth || !rect.width) throw Error('Game not fully visible');
    let lastScene = null, scene = 0;
    const loop = async () => {
      for (;;) {
        const {done, value: frame} = await reader.read();
        if (done) break;
        try {
          const received = performance.now();
          const sx = frame.displayWidth / innerWidth, sy = frame.displayHeight / innerHeight;
          sample.drawImage(frame, rect.x*sx, rect.y*sy, rect.width*sx, rect.height*sy, 0, 0, 128, 96);
          const rgba = sample.getImageData(0, 0, 128, 96).data;
          let hash = 2166136261, difference = 0, changed = 0;
          const orangeX = [], orangeY = [];
          // Exclude the HUD, timer and letterbox. The courier wears a saturated orange backpack.
          for (let y=32; y<80; y++) for (let x=10; x<118; x++) {
            const i = (y*128+x)*4, r=rgba[i], g=rgba[i+1], b=rgba[i+2];
            hash = Math.imul(hash ^ ((r>>3)<<10 | (g>>3)<<5 | b>>3), 16777619);
            if (lastScene) {
              const d = (Math.abs(r-lastScene[i]) + Math.abs(g-lastScene[i+1]) + Math.abs(b-lastScene[i+2])) / 3;
              difference += d;
              if (d >= 8) changed++;
            }
            if (x>48 && x<80 && r>170 && g>45 && r>1.6*g && g>1.5*b) {
              orangeX.push(x);
              orangeY.push(y);
            }
          }
          const center = values => values.length >= 5 ? values.sort((a,b)=>a-b)[values.length>>1] : null;
          if (!lastScene || (difference >= 1.5*108*48 && changed >= .02*108*48)) {
            lastScene = rgba;
            scene++;
          }
          data.frames.push([received, frame.timestamp / 1000, hash, center(orangeX), center(orangeY), scene]);
        } finally { frame.close(); }
      }
    };
    loop().catch(e => data.errors.push(String(e)));
  };
}
