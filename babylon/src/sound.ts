import type { Cue } from './run';

export class Sounds {
  enabled = true;
  private audio?: AudioContext;
  private sole?: AudioBuffer;
  private left = false;

  unlock() {
    if (!this.enabled || !window.AudioContext) return;
    this.audio ??= new AudioContext();
    const ctx = this.audio;
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
    if (!this.sole) {
      this.sole = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.15), ctx.sampleRate);
      let seed = 9849;
      const wave = this.sole.getChannelData(0);
      for (let i = 0; i < wave.length; i++) {
        seed = (1664525 * seed + 1013904223) >>> 0;
        const t = i / ctx.sampleRate;
        wave[i] =
          (seed / 2147483648 - 1) * (Math.exp(-t * 64) + 0.25 * Math.exp(-(((t - 0.036) / 0.01) ** 2)));
      }
    }
  }

  play(cue: Cue) {
    const ctx = this.audio;
    if (!ctx || !this.enabled || ctx.state !== 'running') return;
    const t = ctx.currentTime;
    const tone = (
      start: number,
      end: number,
      duration: number,
      level: number,
      type: OscillatorType,
      delay = 0,
    ) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(start, t + delay);
      osc.frequency.exponentialRampToValueAtTime(end, t + delay + duration);
      gain.gain.setValueAtTime(0.001, t + delay);
      gain.gain.linearRampToValueAtTime(level, t + delay + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.001, t + delay + duration);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t + delay);
      osc.stop(t + delay + duration);
    };
    if (cue === 'step' || cue === 'land' || cue === 'crash') {
      if (!this.sole) return;
      this.left = !this.left;
      const noise = ctx.createBufferSource();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      noise.buffer = this.sole;
      noise.playbackRate.value = this.left ? 1.04 : 0.93;
      filter.type = 'lowpass';
      filter.frequency.value = cue === 'crash' ? 2600 : this.left ? 1050 : 850;
      gain.gain.value = cue === 'step' ? 0.26 : 0.5;
      noise.connect(filter).connect(gain).connect(ctx.destination);
      noise.start();
      tone(cue === 'step' ? 116 : 150, 44, 0.09, cue === 'step' ? 0.11 : 0.18, 'sine');
    } else if (cue === 'jump') {
      tone(160, 620, 0.13, 0.075, 'triangle');
    } else {
      tone(392, 392, 0.11, 0.09, 'triangle');
      tone(587, 587, 0.22, 0.07, 'triangle', 0.09);
    }
  }
}
