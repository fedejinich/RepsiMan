class DecodedMeter extends AudioWorkletProcessor {
  constructor() {
    super();
    this.rows = [];
    this.first = 0;
    this.samples = 0;
    this.sum = 0;
    this.peak = 0;
    this.missing = 0;
  }
  process([channels], [output]) {
    if (!this.samples) this.first = currentFrame;
    const count = output[0].length;
    if (!channels.length) this.missing += count;
    for (const channel of channels) {
      for (const x of channel) {
        this.peak = Math.max(this.peak, Math.abs(x));
        this.sum += (x * x) / channels.length;
      }
    }
    this.samples += count;
    if (this.samples >= sampleRate * 0.02) {
      this.rows.push([this.first, this.samples, Math.sqrt(this.sum / this.samples), this.peak, this.missing]);
      this.sum = this.peak = this.samples = this.missing = 0;
      if (this.rows.length === 8) {
        this.port.postMessage(this.rows);
        this.rows = [];
      }
    }
    return true;
  }
}
registerProcessor('decoded-meter', DecodedMeter);
