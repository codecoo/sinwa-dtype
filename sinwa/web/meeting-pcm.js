class MeetingPcm extends AudioWorkletProcessor {
  constructor() {
    super();
    this.chunk = new Float32Array(16000);
    this.offset = 0;
    this.ended = false;
    this.port.onmessage = ({data}) => {
      if (data !== 'flush' || this.ended) return;
      this.ended = true;
      if (this.offset) {
        const tail = this.chunk.slice(0, this.offset);
        this.port.postMessage(tail.buffer, [tail.buffer]);
      }
      this.port.postMessage('flushed');
    };
  }

  process(inputs) {
    if (this.ended) return false;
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
