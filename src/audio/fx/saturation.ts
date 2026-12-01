// tanh saturation (WaveShaper, 2x oversampling). Fixed curve; drive is a pre-gain into it with
// level compensation after, so `drive` changes are smooth param moves (no curve swaps).
import type { FxSettings } from '../../types';
import { BypassStage, ParamSetter, clamp, createBypassStage, setBypass } from './params';

/** Curve covers input [-1, 1] ≙ x ∈ [-RANGE, RANGE], output tanh(x). */
const RANGE = 4;

function tanhCurve(): Float32Array {
  const n = 4097;
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) c[i] = Math.tanh(((i / (n - 1)) * 2 - 1) * RANGE);
  return c;
}

export class SaturationStage {
  readonly input: GainNode;
  readonly output: GainNode;
  private stage: BypassStage;
  private pre: GainNode;
  private post: GainNode;
  private shaper: WaveShaperNode;

  constructor(ctx: BaseAudioContext, private ps: ParamSetter) {
    this.pre = ctx.createGain();
    this.shaper = ctx.createWaveShaper();
    this.shaper.curve = tanhCurve();
    this.shaper.oversample = '2x';
    this.post = ctx.createGain();
    this.pre.connect(this.shaper).connect(this.post);
    this.stage = createBypassStage(ctx, this.pre, this.post);
    this.input = this.stage.input;
    this.output = this.stage.output;
  }

  update(s: FxSettings['saturation'], immediate: boolean): void {
    const k = 1 + clamp(s.drive, 0, 1) * 9; // effective gain into tanh
    this.ps.set(this.pre.gain, k / RANGE, immediate, 0.02);
    this.ps.set(this.post.gain, 1 / Math.pow(k, 0.55), immediate, 0.02);
    setBypass(this.ps, this.stage, s.enabled, immediate);
  }

  dispose(): void {
    for (const n of [...this.stage.nodes, this.pre, this.shaper, this.post]) n.disconnect();
  }
}
