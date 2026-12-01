// Small helpers shared by the FX stages.

/** Sets AudioParams click-free and skips redundant automation events. */
export class ParamSetter {
  private last = new Map<AudioParam, number>();
  constructor(private ctx: BaseAudioContext) {}

  /**
   * `immediate` writes `.value` (used while building, before any automation exists — also the
   * only reliable way for an OfflineAudioContext that has not started rendering yet).
   */
  set(p: AudioParam, v: number, immediate = false, timeConstant = 0.015): void {
    if (!Number.isFinite(v)) return;
    const value = Math.min(p.maxValue, Math.max(p.minValue, v));
    if (this.last.get(p) === value) return;
    this.last.set(p, value);
    if (immediate) p.value = value;
    else p.setTargetAtTime(value, this.ctx.currentTime, timeConstant);
  }
}

export const dbToGain = (db: number): number => Math.pow(10, db / 20);
export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Dry/wet switch used to bypass a stage: in → dry → out, in → (process) → wet → out. */
export interface BypassStage {
  input: GainNode;
  output: GainNode;
  dry: GainNode;
  wet: GainNode;
  nodes: AudioNode[];
}

export function createBypassStage(ctx: BaseAudioContext, processIn: AudioNode, processOut: AudioNode): BypassStage {
  const input = ctx.createGain();
  const output = ctx.createGain();
  const dry = ctx.createGain();
  const wet = ctx.createGain();
  input.connect(dry).connect(output);
  input.connect(processIn);
  processOut.connect(wet).connect(output);
  return { input, output, dry, wet, nodes: [input, output, dry, wet] };
}

export function setBypass(ps: ParamSetter, stage: BypassStage, enabled: boolean, immediate: boolean): void {
  ps.set(stage.dry.gain, enabled ? 0 : 1, immediate, 0.012);
  ps.set(stage.wet.gain, enabled ? 1 : 0, immediate, 0.012);
}
