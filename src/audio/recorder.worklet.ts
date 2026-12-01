// Recorder AudioWorklet: captures mono PCM and posts blocks to the main thread.
// Messages in:  { cmd: 'start' } | { cmd: 'stop' }
// Messages out: { type: 'data', frame: number, data: Float32Array }  (frame = context frame of data[0])
//               { type: 'stopped' }  (after the last data block)

const BLOCK = 4096;

class RecorderProcessor extends AudioWorkletProcessor {
  private active = false;
  private buf = new Float32Array(BLOCK);
  private fill = 0;
  private bufFrame = 0;

  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent<{ cmd: 'start' | 'stop' }>) => {
      if (e.data.cmd === 'start') {
        this.active = true;
        this.fill = 0;
      } else if (e.data.cmd === 'stop') {
        this.flush();
        this.active = false;
        this.port.postMessage({ type: 'stopped' });
      }
    };
  }

  private flush() {
    if (this.fill === 0) return;
    const out = this.buf.slice(0, this.fill);
    this.port.postMessage({ type: 'data', frame: this.bufFrame, data: out }, [out.buffer]);
    this.fill = 0;
  }

  process(inputs: Float32Array[][]): boolean {
    if (!this.active) return true;
    const input = inputs[0];
    const n = input && input.length > 0 ? input[0].length : 128;
    const chs = input ? input.length : 0;
    for (let i = 0; i < n; i++) {
      if (this.fill === 0) this.bufFrame = currentFrame + i;
      let v = 0;
      for (let c = 0; c < chs; c++) v += input[c][i];
      this.buf[this.fill++] = chs > 1 ? v / chs : v;
      if (this.fill === BLOCK) this.flush();
    }
    return true;
  }
}

registerProcessor('aquila-recorder', RecorderProcessor);
