// Low-cut + 3-band EQ. Disabled = neutral params (no routing change, no phase jumps).
import type { FxSettings } from '../../types';
import { ParamSetter, clamp } from './params';

export class EqStage {
  readonly input: BiquadFilterNode;
  readonly output: BiquadFilterNode;
  private lowCut: BiquadFilterNode;
  private low: BiquadFilterNode;
  private mid: BiquadFilterNode;
  private high: BiquadFilterNode;

  constructor(ctx: BaseAudioContext, private ps: ParamSetter) {
    this.lowCut = ctx.createBiquadFilter();
    this.lowCut.type = 'highpass';
    this.lowCut.Q.value = 0.707;
    this.low = ctx.createBiquadFilter();
    this.low.type = 'lowshelf';
    this.low.frequency.value = 120;
    this.mid = ctx.createBiquadFilter();
    this.mid.type = 'peaking';
    this.mid.Q.value = 1;
    this.high = ctx.createBiquadFilter();
    this.high.type = 'highshelf';
    this.high.frequency.value = 8000;
    this.lowCut.connect(this.low).connect(this.mid).connect(this.high);
    this.input = this.lowCut;
    this.output = this.high;
  }

  update(s: FxSettings['eq'], immediate: boolean): void {
    const on = s.enabled;
    const ps = this.ps;
    ps.set(this.lowCut.frequency, on ? clamp(s.lowCutHz, 10, 1000) : 10, immediate, 0.03);
    ps.set(this.low.gain, on ? clamp(s.lowDb, -24, 24) : 0, immediate, 0.02);
    ps.set(this.mid.gain, on ? clamp(s.midDb, -24, 24) : 0, immediate, 0.02);
    ps.set(this.mid.frequency, clamp(s.midHz, 100, 12000), immediate, 0.03);
    ps.set(this.high.gain, on ? clamp(s.highDb, -24, 24) : 0, immediate, 0.02);
  }

  dispose(): void {
    for (const n of [this.lowCut, this.low, this.mid, this.high]) n.disconnect();
  }
}
