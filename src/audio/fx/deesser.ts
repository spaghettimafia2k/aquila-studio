// Latency-free dynamic de-esser built from native nodes.
//
//   in ─┬─ notch(f0,Q) ───────────────────────────┐
//       └─ bandpass(f0,Q) ─ bandGain ──────────────┴─ out
//   sidechain: in ─ highpass ─ drive ─ |x| ─ lowpass (envelope) ─ curve ─ depth ─► bandGain.gain
//
// RBJ bandpass (0 dB peak) + notch with the same f0/Q sum to exactly the input, so with
// bandGain = 1 the stage is transparent. The envelope pulls bandGain down while sibilance
// (5–9 kHz) is loud. `amount` raises the sidechain drive and the max reduction depth.
import type { FxSettings } from '../../types';
import { ParamSetter, clamp } from './params';

const F0 = 6800;
const Q = 0.9;

function rectifierCurve(): Float32Array {
  const n = 1025;
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) c[i] = Math.abs((i / (n - 1)) * 2 - 1);
  return c;
}

/** Envelope (0..1) → gain reduction (0..-1). Soft threshold around 0.06. */
function reductionCurve(): Float32Array {
  const n = 1025;
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = Math.max(0, (i / (n - 1)) * 2 - 1);
    const over = Math.max(0, x - 0.06);
    c[i] = -Math.min(0.9, over * 4);
  }
  return c;
}

export class DeesserStage {
  readonly input: GainNode;
  readonly output: GainNode;
  private nodes: AudioNode[];
  private bandGain: GainNode;
  private drive: GainNode;
  private depth: GainNode;

  constructor(ctx: BaseAudioContext, private ps: ParamSetter) {
    this.input = ctx.createGain();
    this.output = ctx.createGain();

    const notch = ctx.createBiquadFilter();
    notch.type = 'notch';
    notch.frequency.value = F0;
    notch.Q.value = Q;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = F0;
    band.Q.value = Q;
    this.bandGain = ctx.createGain();
    this.bandGain.gain.value = 1;

    this.input.connect(notch).connect(this.output);
    this.input.connect(band).connect(this.bandGain).connect(this.output);

    // sidechain
    const scHp = ctx.createBiquadFilter();
    scHp.type = 'highpass';
    scHp.frequency.value = 5000;
    scHp.Q.value = 0.707;
    this.drive = ctx.createGain();
    const rect = ctx.createWaveShaper();
    rect.curve = rectifierCurve();
    const env = ctx.createBiquadFilter();
    env.type = 'lowpass';
    env.frequency.value = 35;
    env.Q.value = 0.5;
    const curve = ctx.createWaveShaper();
    curve.curve = reductionCurve();
    this.depth = ctx.createGain();
    this.depth.gain.value = 0;
    this.input.connect(scHp).connect(this.drive).connect(rect).connect(env).connect(curve).connect(this.depth);
    this.depth.connect(this.bandGain.gain);

    this.nodes = [this.input, this.output, notch, band, this.bandGain, scHp, this.drive, rect, env, curve, this.depth];
  }

  update(s: FxSettings['deesser'], immediate: boolean): void {
    const a = clamp(s.amount, 0, 1);
    this.ps.set(this.drive.gain, 1 + a * 5, immediate, 0.03);
    this.ps.set(this.depth.gain, s.enabled ? 0.35 + a * 0.65 : 0, immediate, 0.02);
  }

  dispose(): void {
    for (const n of this.nodes) n.disconnect();
  }
}
