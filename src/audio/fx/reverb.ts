// Convolution reverb with a generated stereo impulse response (decaying, darkening noise).
import { ParamSetter, clamp } from './params';

/** Deterministic PRNG so live playback and offline export use the same IR. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Stereo IR that falls 60 dB over `decay` seconds and gets darker as it decays. */
export function makeImpulse(ctx: BaseAudioContext, decaySec: number): AudioBuffer {
  const decay = clamp(decaySec, 0.1, 10);
  const rate = ctx.sampleRate;
  const len = Math.max(1, Math.floor(rate * Math.min(10, decay * 1.1)));
  const buf = ctx.createBuffer(2, len, rate);
  const fadeIn = Math.floor(rate * 0.004);
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    const rnd = mulberry32(0x5eed + ch * 7919 + Math.round(decay * 100));
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / rate;
      const env = Math.pow(10, (-3 * t) / decay); // -60 dB at t = decay
      // one-pole lowpass whose cutoff drops over time → natural HF damping
      const a = 0.85 - 0.65 * (i / len);
      lp += a * (rnd() * 2 - 1 - lp);
      const fi = i < fadeIn ? i / fadeIn : 1;
      data[i] = lp * env * fi;
    }
  }
  return buf;
}

/**
 * Reverb send: input → highpass → predelay → two convolvers (A/B) crossfaded so a new IR can be
 * swapped in without a click.
 */
export class ReverbSend {
  readonly input: GainNode;
  readonly output: GainNode;
  private hp: BiquadFilterNode;
  private predelay: DelayNode;
  private conv: [ConvolverNode, ConvolverNode];
  private convGain: [GainNode, GainNode];
  private active = 0;
  private decay = -1;

  constructor(private ctx: BaseAudioContext, private ps: ParamSetter, decay: number) {
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.hp = ctx.createBiquadFilter();
    this.hp.type = 'highpass';
    this.hp.frequency.value = 180;
    this.predelay = ctx.createDelay(0.2);
    this.predelay.delayTime.value = 0.018;
    this.conv = [ctx.createConvolver(), ctx.createConvolver()];
    this.convGain = [ctx.createGain(), ctx.createGain()];
    this.input.connect(this.hp).connect(this.predelay);
    for (let i = 0; i < 2; i++) {
      this.predelay.connect(this.conv[i]).connect(this.convGain[i]).connect(this.output);
    }
    this.convGain[1].gain.value = 0;
    this.conv[0].buffer = makeImpulse(ctx, decay);
    this.decay = decay;
  }

  /** Regenerates the IR only when the decay changed noticeably (>8% or >0.1 s). */
  setDecay(decay: number): void {
    const d = clamp(decay, 0.1, 10);
    if (Math.abs(d - this.decay) < Math.max(0.1, this.decay * 0.08)) return;
    this.decay = d;
    const next = 1 - this.active;
    this.conv[next].buffer = makeImpulse(this.ctx, d);
    this.ps.set(this.convGain[this.active].gain, 0, false, 0.05);
    this.ps.set(this.convGain[next].gain, 1, false, 0.05);
    this.active = next;
  }

  dispose(): void {
    for (const n of [this.input, this.output, this.hp, this.predelay, ...this.conv, ...this.convGain]) n.disconnect();
  }
}
