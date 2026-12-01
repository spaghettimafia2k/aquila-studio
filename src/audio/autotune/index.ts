// Auto-tune node factory (owned by agent C). Wraps the 'aquila-autotune' AudioWorkletProcessor.
import type { AutotuneSettings, ScaleName } from '../../types';
import workletUrl from './autotune.worklet.ts?worker&url';

export interface AutotuneHandle {
  /** Single in/out node (e.g. an AudioWorkletNode). */
  node: AudioNode;
  update(settings: AutotuneSettings, projectKey: number, projectScale: ScaleName): void;
  dispose(): void;
}

/** Processing latency (seconds) added while auto-tune is enabled. Disabled = 0 (direct pass-through). */
export const AUTOTUNE_LATENCY_SEC = 0.04;

const modules = new WeakMap<BaseAudioContext, Promise<void>>();

function loadModule(ctx: BaseAudioContext): Promise<void> {
  let p = modules.get(ctx);
  if (!p) {
    p = ctx.audioWorklet.addModule(workletUrl);
    p.catch(() => modules.delete(ctx));
    modules.set(ctx, p);
  }
  return p;
}

function toParams(s: AutotuneSettings, projectKey: number, projectScale: ScaleName) {
  return {
    enabled: !!s.enabled,
    root: s.followProject ? projectKey : s.key,
    scale: s.followProject ? projectScale : s.scale,
    retuneMs: s.retuneMs,
    humanize: s.humanize,
    mix: s.mix,
  };
}

/** Works on AudioContext and OfflineAudioContext. Loads the worklet module once per context. */
export async function createAutotune(
  ctx: BaseAudioContext,
  settings: AutotuneSettings,
  projectKey: number,
  projectScale: ScaleName,
): Promise<AutotuneHandle> {
  try {
    if (!ctx.audioWorklet) throw new Error('AudioWorklet unsupported');
    await loadModule(ctx);
    const node = new AudioWorkletNode(ctx, 'aquila-autotune', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      processorOptions: toParams(settings, projectKey, projectScale),
    });
    return {
      node,
      update(s, key, scale) {
        node.port.postMessage({ type: 'params', params: toParams(s, key, scale) });
      },
      dispose() {
        node.disconnect();
        node.port.close();
      },
    };
  } catch (err) {
    // Fallback: plain pass-through so the FX chain still works without pitch correction.
    console.warn('[autotune] worklet unavailable, passing dry', err);
    const g = ctx.createGain();
    return { node: g, update() {}, dispose() { g.disconnect(); } };
  }
}
