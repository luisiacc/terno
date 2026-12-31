/**
 * Plan 587: the microphone's samples off the audio thread, about 64 ms at a time, as they are at the context's 16 kHz.
 * "end" sends what's left of the last piece, then null.
 */
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: new () => AudioWorkletProcessor): void;

const FRAME = 1024;

class Capture extends AudioWorkletProcessor {
  private frame = new Float32Array(FRAME);
  private filled = 0;
  private ended = false;

  constructor() {
    super();
    this.port.onmessage = () => {
      if (this.ended) return;
      this.ended = true;
      if (this.filled) this.port.postMessage(this.frame.slice(0, this.filled));
      this.port.postMessage(null);
    };
  }

  process(inputs: Float32Array[][]): boolean {
    const channel = inputs[0]?.[0];
    if (this.ended) return false;
    if (!channel) return true;
    for (let at = 0; at < channel.length; ) {
      const n = Math.min(FRAME - this.filled, channel.length - at);
      this.frame.set(channel.subarray(at, at + n), this.filled);
      this.filled += n;
      at += n;
      if (this.filled < FRAME) break;
      this.port.postMessage(this.frame, [this.frame.buffer]);
      this.frame = new Float32Array(FRAME);
      this.filled = 0;
    }
    return true;
  }
}

registerProcessor("terno-capture", Capture);
