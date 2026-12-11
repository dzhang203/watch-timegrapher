class PulseCapture extends AudioWorkletProcessor {
  constructor({ processorOptions }) {
    super();
    this.length = processorOptions.frames;
    this.skip = Math.round(sampleRate * 0.35);
    this.buffer = new Float32Array(this.length);
    this.position = 0;
    this.nextUpdate = Math.round(sampleRate / 15);
    this.peak = 0;
  }

  process(inputs) {
    if (this.position >= this.length) return false;
    const channel = inputs[0]?.[0];
    if (!channel?.length) return true;
    let start = Math.min(this.skip, channel.length);
    this.skip -= start;
    while (start < channel.length && this.position < this.length) {
      const sample = channel[start++];
      this.buffer[this.position++] = sample;
      this.peak = Math.max(this.peak, Math.abs(sample));
    }
    if (this.position >= this.length) {
      this.port.postMessage({ samples: this.buffer }, [this.buffer.buffer]);
      return false;
    }
    if (this.position >= this.nextUpdate) {
      this.port.postMessage({ elapsed: this.position / sampleRate, peak: this.peak });
      this.nextUpdate += Math.round(sampleRate / 15);
      this.peak = 0;
    }
    return true;
  }
}

registerProcessor("pulse-capture", PulseCapture);
