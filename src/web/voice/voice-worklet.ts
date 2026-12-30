// The DOM types don't cover the audio thread. This is all the file uses of it.
declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: new () => AudioWorkletProcessor): void;
// Keeps these names inside this file.
export type {};

// Hands the microphone over in pieces of 100 ms, the last one shorter.
class Capture extends AudioWorkletProcessor {
  declare piece: Float32Array;
  declare length: number;
  declare stopped?: boolean;
  constructor() {
    super();
    this.piece = new Float32Array(sampleRate / 10);
    this.length = 0;
    this.port.onmessage = () => {
      this.stopped = true;
      this.send();
      this.port.postMessage("stopped");
    };
  }
  send() {
    if (this.length) this.port.postMessage(this.piece.slice(0, this.length));
    this.length = 0;
  }
  process([[samples]]: Float32Array[][]) {
    if (this.stopped) return false;
    for (let at = 0; samples && at < samples.length;) {
      const part = samples.subarray(at, at + this.piece.length - this.length);
      this.piece.set(part, this.length);
      this.length += part.length;
      at += part.length;
      if (this.length === this.piece.length) this.send();
    }
    return true;
  }
}
registerProcessor("forma-capture", Capture);
