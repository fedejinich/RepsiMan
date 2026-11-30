function sole(context: AudioContext, left: boolean) {
  const rate = context.sampleRate;
  const buffer = context.createBuffer(1, Math.ceil(.21 * rate), rate);
  const samples = buffer.getChannelData(0);
  let seed = left ? 8417 : 21371;
  let grit = 0;
  for (let i = 0; i < samples.length; i++) {
    const t = i / rate;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const noise = seed / 2147483648 - 1;
    grit += .42 * (noise - grit);
    const attack = 1 - Math.exp(-t * 640);
    const heel = .78 * Math.sin(2 * Math.PI * (53 * t + 2.7 * (1 - Math.exp(-29 * t)))) * Math.exp(-t * 32);
    const toe = Math.max(0, t - (left ? .043 : .051));
    const scrape = (1 - Math.exp(-toe * 190)) * Math.exp(-toe * 43);
    samples[i] = attack * (heel + (.9 * Math.exp(-t * 88) + .68 * scrape) * grit)
      * Math.min(1, (samples.length - 1 - i) / (.006 * rate));
  }
  return buffer;
}

export function approachFootsteps() {
  let audio: { ctx: AudioContext; soles: readonly [AudioBuffer, AudioBuffer] } | undefined;
  let muted = false;
  const voices = new Set<GainNode>();
  function silence() {
    for (const voice of voices) {
      const now = voice.context.currentTime;
      voice.gain.setTargetAtTime(0, now, .003);
      voice.gain.setValueAtTime(0, now + .03);
    }
  }
  return {
    unlockSound() {
      if (muted || !window.AudioContext) return;
      if (!audio) {
        const ctx = new AudioContext();
        audio = { ctx, soles: [sole(ctx, true), sole(ctx, false)] };
      }
      void audio.ctx.resume().catch(() => {});
    },
    mute(value: boolean) { muted = value; if (muted) silence(); },
    silence,
    strike(left: boolean, distance: number) {
      if (muted || document.hidden || audio?.ctx.state !== 'running') return;
      const { ctx, soles } = audio;
      const presence = Math.min(1, 3.9 / (distance + 2.5));
      const hit = ctx.createBufferSource();
      hit.buffer = soles[left ? 0 : 1];
      hit.playbackRate.value = left ? 1.045 : .96;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.Q.value = .55;
      filter.frequency.value = 260 + 5700 * presence;
      const voice = ctx.createGain();
      voice.gain.value = .88 * presence ** 1.42;
      hit.connect(filter).connect(voice).connect(ctx.destination);
      voices.add(voice);
      hit.onended = () => { voices.delete(voice); voice.disconnect(); filter.disconnect(); hit.disconnect(); };
      hit.start();
    },
    dispose() { if (audio) void audio.ctx.close().catch(() => {}); },
  };
}
