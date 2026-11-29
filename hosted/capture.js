async () => {
  const audio = Module.psxWebAudio;
  const worklet = URL.createObjectURL(new Blob([`
    class OutputTap extends AudioWorkletProcessor {
      constructor() { super(); this.chunk = new Int16Array(2048); this.offset = 0; }
      process(inputs) {
        const channel = inputs[0][0];
        if (channel) for (const sample of channel) {
          this.chunk[this.offset++] = Math.round(Math.max(-1, Math.min(1, sample)) * 32767);
          if (this.offset === this.chunk.length) {
            this.port.postMessage(this.chunk.buffer, [this.chunk.buffer]);
            this.chunk = new Int16Array(2048);
            this.offset = 0;
          }
        }
        return true;
      }
    }
    registerProcessor('hosted-output', OutputTap);
  `], {type: 'text/javascript'}));
  try { await audio.context.audioWorklet.addModule(worklet); }
  finally { URL.revokeObjectURL(worklet); }
  const tap = new AudioWorkletNode(audio.context, 'hosted-output', {
    channelCount: 1, channelCountMode: 'explicit'
  });
  const packets = [];
  tap.port.onmessage = ({data}) => {
    if (packets.length === 4) packets.shift();
    packets.push(new Uint8Array(data).toBase64());
  };
  tap.connect(audio.context.destination);
  audio.output = tap;
  window.drainHostedAudio = () => packets.splice(0);
  return audio.context.sampleRate;
}
