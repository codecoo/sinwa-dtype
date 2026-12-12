class MeetingPcm extends AudioWorkletProcessor {
  constructor() {
    super();
    this.chunk = new Float32Array(16000);
    this.offset = 0;
  }

  process(inputs) {
    const input = inputs[0]?.[0];
    if (!input) return true;
    let start = 0;
    while (start < input.length) {
      const count = Math.min(input.length - start, this.chunk.length - this.offset);
      this.chunk.set(input.subarray(start, start + count), this.offset);
      this.offset += count;
      start += count;
      if (this.offset === this.chunk.length) {
        this.port.postMessage(this.chunk.buffer, [this.chunk.buffer]);
        this.chunk = new Float32Array(16000);
        this.offset = 0;
      }
    }
    return true;
  }
}

registerProcessor('meeting-pcm', MeetingPcm);
