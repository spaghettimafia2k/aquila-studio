// Compressor + makeup gain. Disabled = ratio 1 / threshold 0 / unity makeup, so the
// compressor's internal lookahead latency stays constant whether it is on or off.
import type { FxSettings } from '../../types';
import { ParamSetter, clamp, dbToGain } from './params';

export class CompStage {
  readonly input: DynamicsCompressorNode;
  readonly output: GainNode;
  private comp: DynamicsCompressorNode;
  private makeup: GainNode;

  constructor(ctx: BaseAudioContext, private ps: ParamSetter) {
    this.comp = ctx.createDynamicsCompressor();
    this.comp.knee.value = 6;
    this.makeup = ctx.createGain();
    this.comp.connect(this.makeup);
    this.input = this.comp;
    this.output = this.makeup;
  }

  update(s: FxSettings['comp'], immediate: boolean): void {
    const on = s.enabled;
    const ps = this.ps;
    ps.set(this.comp.threshold, on ? clamp(s.thresholdDb, -60, 0) : 0, immediate, 0.03);
    ps.set(this.comp.ratio, on ? clamp(s.ratio, 1, 20) : 1, immediate, 0.03);
    ps.set(this.comp.attack, clamp(s.attack, 0.0005, 0.5), immediate, 0.03);
    ps.set(this.comp.release, clamp(s.release, 0.01, 1), immediate, 0.03);
    ps.set(this.makeup.gain, on ? dbToGain(clamp(s.makeupDb, -12, 24)) : 1, immediate, 0.02);
  }

  dispose(): void {
    this.comp.disconnect();
    this.makeup.disconnect();
  }
}
