// Feedback delay send (tempo-free time in seconds). Feedback path is filtered so repeats
// get darker/thinner and sit behind the dry vocal.
import type { FxSettings } from '../../types';
import { ParamSetter, clamp } from './params';

export class DelaySend {
  readonly input: GainNode;
  readonly output: GainNode;
  private delay: DelayNode;
  private feedback: GainNode;
  private nodes: AudioNode[];

  constructor(ctx: BaseAudioContext, private ps: ParamSetter) {
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.delay = ctx.createDelay(2.5);
    this.feedback = ctx.createGain();
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 5500;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 250;
    this.input.connect(hp).connect(this.delay);
    this.delay.connect(lp).connect(this.output);
    lp.connect(this.feedback).connect(this.delay);
    this.nodes = [this.input, this.output, this.delay, this.feedback, lp, hp];
  }

  update(s: FxSettings['delay'], immediate: boolean): void {
    this.ps.set(this.delay.delayTime, clamp(s.time, 0.01, 2.5), immediate, 0.05);
    this.ps.set(this.feedback.gain, clamp(s.feedback, 0, 0.92), immediate, 0.02);
  }

  dispose(): void {
    for (const n of this.nodes) n.disconnect();
  }
}
