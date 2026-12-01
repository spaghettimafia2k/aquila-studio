// CONTRACT (owned by agent B). Insert FX chain for a track.
//
// input → autotune → low-cut + 3-band EQ → compressor → de-esser → saturation → post ─┬─ dry ──────┐
//                                                                                   ├─ delay send ┼─ output
//                                                                                   └─ reverb send┘
// Disabled stages are neutralised (EQ/comp/de-esser) or crossfaded out (saturation, sends), so
// update() never rebuilds the graph. Works on AudioContext and OfflineAudioContext.
import type { FxSettings, ScaleName } from '../../types';
import { createAutotune, type AutotuneHandle } from '../autotune';
import { ParamSetter, clamp } from './params';
import { EqStage } from './eq';
import { CompStage } from './comp';
import { DeesserStage } from './deesser';
import { SaturationStage } from './saturation';
import { DelaySend } from './delay';
import { ReverbSend } from './reverb';

export interface ProjectTonality {
  key: number;
  scale: ScaleName;
}

export interface FxChain {
  /** Connect the track signal into this node. */
  input: AudioNode;
  /** Take the processed signal from this node. */
  output: AudioNode;
  /** Apply new settings live (no rebuild, no clicks where possible). */
  update(fx: FxSettings, tonality: ProjectTonality): void;
  dispose(): void;
}

/** Passthrough used if the auto-tune worklet cannot be loaded (keeps playback/export working). */
function passthroughAutotune(ctx: BaseAudioContext): AutotuneHandle {
  const g = ctx.createGain();
  return { node: g, update() {}, dispose: () => g.disconnect() };
}

/**
 * Builds a vocal/beat insert chain. Must work on AudioContext AND OfflineAudioContext
 * (used for WAV export). Async because the auto-tune worklet module must load first.
 */
export async function buildFxChain(ctx: BaseAudioContext, fx: FxSettings, tonality: ProjectTonality): Promise<FxChain> {
  let autotune: AutotuneHandle;
  try {
    autotune = await createAutotune(ctx, fx.autotune, tonality.key, tonality.scale);
  } catch (err) {
    console.warn('[fx] auto-tune unavailable, bypassing', err);
    autotune = passthroughAutotune(ctx);
  }

  const ps = new ParamSetter(ctx);
  const input = ctx.createGain();
  const post = ctx.createGain();
  const output = ctx.createGain();

  const eq = new EqStage(ctx, ps);
  const comp = new CompStage(ctx, ps);
  const deesser = new DeesserStage(ctx, ps);
  const sat = new SaturationStage(ctx, ps);
  const delay = new DelaySend(ctx, ps);
  const reverb = new ReverbSend(ctx, ps, fx.reverb.decay);
  const delaySend = ctx.createGain();
  const reverbSend = ctx.createGain();

  input.connect(autotune.node);
  autotune.node.connect(eq.input);
  eq.output.connect(comp.input);
  comp.output.connect(deesser.input);
  deesser.output.connect(sat.input);
  sat.output.connect(post);
  post.connect(output); // dry
  post.connect(delaySend).connect(delay.input);
  delay.output.connect(output);
  post.connect(reverbSend).connect(reverb.input);
  reverb.output.connect(output);

  const apply = (s: FxSettings, immediate: boolean) => {
    eq.update(s.eq, immediate);
    comp.update(s.comp, immediate);
    deesser.update(s.deesser, immediate);
    sat.update(s.saturation, immediate);
    delay.update(s.delay, immediate);
    ps.set(delaySend.gain, s.delay.enabled ? clamp(s.delay.mix, 0, 1) : 0, immediate, 0.02);
    if (!immediate) reverb.setDecay(s.reverb.decay);
    ps.set(reverbSend.gain, s.reverb.enabled ? clamp(s.reverb.mix, 0, 1) : 0, immediate, 0.02);
  };
  apply(fx, true);

  let lastFx = fx;
  let lastTon = `${tonality.key}:${tonality.scale}`;
  let disposed = false;

  return {
    input,
    output,
    update(next, ton) {
      if (disposed) return;
      const tonKey = `${ton.key}:${ton.scale}`;
      if (next === lastFx && tonKey === lastTon) return; // engine calls this on every project change
      if (next.autotune !== lastFx.autotune || tonKey !== lastTon) autotune.update(next.autotune, ton.key, ton.scale);
      lastFx = next;
      lastTon = tonKey;
      apply(next, false);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      input.disconnect();
      autotune.node.disconnect();
      autotune.dispose();
      eq.dispose();
      comp.dispose();
      deesser.dispose();
      sat.dispose();
      delay.dispose();
      reverb.dispose();
      for (const n of [post, output, delaySend, reverbSend]) n.disconnect();
    },
  };
}
