// Record-type mix presets (owned by agent B). One click sets every vocal chain + the beat.
import type { FxSettings } from '../types';
import { defaultFx } from '../defaults';
import { studio, type FxPatch } from '../state/store';
import { applyAutotunePreset, type AutotunePreset } from './autotune/presets';

export interface MixPreset {
  id: string;
  name: string;
  description: string;
  vocal: {
    /** Applied on top of defaultFx() (auto-tune excluded — see `autotune`). */
    fx: Omit<FxPatch, 'autotune'>;
    autotune: AutotunePreset['id'];
    /** If set, delay time = delayBeats × (60 / project bpm), otherwise fx.delay.time is used. */
    delayBeats?: number;
    volume: number;
  };
  beat: {
    fx: Omit<FxPatch, 'autotune'>;
    volume: number;
  };
}

// Beat tracks must not inherit the vocal 80 Hz low cut.
const BEAT_EQ = { enabled: true, lowCutHz: 20, lowDb: 0, highDb: 0 } as const;

export const MIX_PRESETS: MixPreset[] = [
  {
    id: 'rap-trap',
    name: 'Rap / Trap',
    description: 'Upfront, punchy and bright. Light tune, short slap delay, tight room.',
    vocal: {
      autotune: 'light',
      delayBeats: 0.5,
      volume: 1,
      fx: {
        eq: { enabled: true, lowCutHz: 100, lowDb: -1, midDb: 2.5, midHz: 3000, highDb: 3 },
        comp: { enabled: true, thresholdDb: -20, ratio: 4, attack: 0.005, release: 0.1, makeupDb: 5 },
        deesser: { enabled: true, amount: 0.45 },
        saturation: { enabled: true, drive: 0.15 },
        delay: { enabled: true, feedback: 0.2, mix: 0.08 },
        reverb: { enabled: true, decay: 1.2, mix: 0.08 },
      },
    },
    beat: { volume: 0.75, fx: { eq: { ...BEAT_EQ, midDb: -2, midHz: 3000 } } },
  },
  {
    id: 'melodic-rap',
    name: 'Melodic Rap',
    description: 'Snappy melodic tune, airy top, quarter-note echoes and a wide tail.',
    vocal: {
      autotune: 'melodic-trap',
      delayBeats: 1,
      volume: 1,
      fx: {
        eq: { enabled: true, lowCutHz: 100, lowDb: 0, midDb: -2, midHz: 350, highDb: 3.5 },
        comp: { enabled: true, thresholdDb: -20, ratio: 4, attack: 0.006, release: 0.12, makeupDb: 5 },
        deesser: { enabled: true, amount: 0.5 },
        saturation: { enabled: true, drive: 0.1 },
        delay: { enabled: true, feedback: 0.35, mix: 0.14 },
        reverb: { enabled: true, decay: 2.2, mix: 0.18 },
      },
    },
    beat: { volume: 0.72, fx: { eq: { ...BEAT_EQ, midDb: -2, midHz: 2500 } } },
  },
  {
    id: 'rnb-soul',
    name: 'R&B / Soul',
    description: 'Warm and smooth. Natural tuning, gentle compression, lush plate-style reverb.',
    vocal: {
      autotune: 'natural',
      delayBeats: 0.75,
      volume: 1,
      fx: {
        eq: { enabled: true, lowCutHz: 80, lowDb: 1, midDb: -1.5, midHz: 300, highDb: 2.5 },
        comp: { enabled: true, thresholdDb: -22, ratio: 3, attack: 0.01, release: 0.2, makeupDb: 5 },
        deesser: { enabled: true, amount: 0.4 },
        saturation: { enabled: true, drive: 0.1 },
        delay: { enabled: true, feedback: 0.25, mix: 0.07 },
        reverb: { enabled: true, decay: 2.6, mix: 0.22 },
      },
    },
    beat: { volume: 0.75, fx: { eq: { ...BEAT_EQ, midDb: -1.5, midHz: 400 } } },
  },
  {
    id: 'pop',
    name: 'Pop',
    description: 'Polished, bright and loud. Light tune, presence lift, eighth-note delay.',
    vocal: {
      autotune: 'light',
      delayBeats: 0.5,
      volume: 1,
      fx: {
        eq: { enabled: true, lowCutHz: 100, lowDb: 0, midDb: 2, midHz: 3500, highDb: 4 },
        comp: { enabled: true, thresholdDb: -22, ratio: 4, attack: 0.005, release: 0.12, makeupDb: 6 },
        deesser: { enabled: true, amount: 0.55 },
        saturation: { enabled: true, drive: 0.08 },
        delay: { enabled: true, feedback: 0.25, mix: 0.1 },
        reverb: { enabled: true, decay: 1.8, mix: 0.16 },
      },
    },
    beat: { volume: 0.75, fx: { eq: { ...BEAT_EQ, midDb: -2, midHz: 3000 } } },
  },
  {
    id: 'rock',
    name: 'Rock',
    description: 'Gritty and forward. No tuning, harder compression, saturation and slapback.',
    vocal: {
      autotune: 'off',
      volume: 1,
      fx: {
        eq: { enabled: true, lowCutHz: 110, lowDb: 0, midDb: 3, midHz: 2000, highDb: 2 },
        comp: { enabled: true, thresholdDb: -18, ratio: 5, attack: 0.003, release: 0.1, makeupDb: 6 },
        deesser: { enabled: true, amount: 0.35 },
        saturation: { enabled: true, drive: 0.35 },
        delay: { enabled: true, time: 0.11, feedback: 0.1, mix: 0.12 },
        reverb: { enabled: true, decay: 1.4, mix: 0.1 },
      },
    },
    beat: { volume: 0.8, fx: { eq: { ...BEAT_EQ, midDb: -2, midHz: 2000 } } },
  },
  {
    id: 'drill',
    name: 'Drill',
    description: 'Dry, aggressive and in-your-face. Heavy compression, dotted echoes kept low.',
    vocal: {
      autotune: 'light',
      delayBeats: 0.75,
      volume: 1.05,
      fx: {
        eq: { enabled: true, lowCutHz: 120, lowDb: -1, midDb: 2.5, midHz: 2800, highDb: 3 },
        comp: { enabled: true, thresholdDb: -20, ratio: 6, attack: 0.003, release: 0.08, makeupDb: 7 },
        deesser: { enabled: true, amount: 0.45 },
        saturation: { enabled: true, drive: 0.25 },
        delay: { enabled: true, feedback: 0.2, mix: 0.06 },
        reverb: { enabled: true, decay: 0.9, mix: 0.06 },
      },
    },
    beat: { volume: 0.72, fx: { eq: { ...BEAT_EQ, lowDb: -1, midDb: -2, midHz: 3000 } } },
  },
  {
    id: 'afrobeat',
    name: 'Afrobeat',
    description: 'Bouncy and melodic. Noticeable tune, dotted-eighth delay, warm space.',
    vocal: {
      autotune: 'melodic-trap',
      delayBeats: 0.75,
      volume: 1,
      fx: {
        eq: { enabled: true, lowCutHz: 100, lowDb: 0, midDb: -1.5, midHz: 400, highDb: 3 },
        comp: { enabled: true, thresholdDb: -20, ratio: 3.5, attack: 0.008, release: 0.15, makeupDb: 5 },
        deesser: { enabled: true, amount: 0.4 },
        saturation: { enabled: true, drive: 0.08 },
        delay: { enabled: true, feedback: 0.3, mix: 0.12 },
        reverb: { enabled: true, decay: 2, mix: 0.16 },
      },
    },
    beat: { volume: 0.75, fx: { eq: { ...BEAT_EQ, midDb: -1.5, midHz: 2500 } } },
  },
  {
    id: 'podcast',
    name: 'Podcast / Voice-over',
    description: 'Clear, even speech. No tuning, steady compression, dry. Music sits as a bed.',
    vocal: {
      autotune: 'off',
      volume: 1,
      fx: {
        eq: { enabled: true, lowCutHz: 80, lowDb: 1.5, midDb: -2, midHz: 350, highDb: 2 },
        comp: { enabled: true, thresholdDb: -24, ratio: 3.5, attack: 0.01, release: 0.25, makeupDb: 7 },
        deesser: { enabled: true, amount: 0.5 },
      },
    },
    beat: { volume: 0.35, fx: { eq: { ...BEAT_EQ, midDb: -3, midHz: 1500 } } },
  },
  {
    id: 'acoustic',
    name: 'Acoustic / Singer',
    description: 'Natural and open. Transparent tuning, light compression, roomy reverb.',
    vocal: {
      autotune: 'natural',
      volume: 1,
      fx: {
        eq: { enabled: true, lowCutHz: 80, lowDb: 0, midDb: -1, midHz: 400, highDb: 2 },
        comp: { enabled: true, thresholdDb: -20, ratio: 2.5, attack: 0.015, release: 0.25, makeupDb: 4 },
        deesser: { enabled: true, amount: 0.35 },
        reverb: { enabled: true, decay: 2.4, mix: 0.2 },
      },
    },
    beat: { volume: 0.8, fx: { eq: { ...BEAT_EQ, midDb: -1, midHz: 2500 } } },
  },
];

/** Returns `base` with each section of `patch` shallow-merged in. */
function mergeFx(base: FxSettings, patch: FxPatch): FxSettings {
  const out = { ...base } as FxSettings;
  for (const k of Object.keys(patch) as (keyof FxSettings)[]) {
    (out as unknown as Record<string, unknown>)[k] = { ...base[k], ...patch[k] };
  }
  return out;
}

/** Apply a record-type preset to every vocal track and the beat track(s). */
export function applyMixPreset(presetId: string): void {
  const preset = MIX_PRESETS.find((p) => p.id === presetId);
  if (!preset) return;
  const s = studio();
  const { project } = s;
  const beatSec = 60 / Math.max(20, project.bpm || 120);

  for (const t of project.tracks) {
    if (t.kind === 'vocal') {
      const fx = mergeFx(defaultFx(), preset.vocal.fx);
      if (preset.vocal.delayBeats) fx.delay = { ...fx.delay, time: Math.min(2, preset.vocal.delayBeats * beatSec) };
      // keep the user's key/scale/follow choice, swap only the tuning style
      fx.autotune = applyAutotunePreset(t.fx.autotune, preset.vocal.autotune);
      s.setTrackFx(t.id, fx);
      s.updateTrack(t.id, { volume: preset.vocal.volume });
    } else {
      const fx = mergeFx(defaultFx(), preset.beat.fx);
      fx.autotune = t.fx.autotune;
      s.setTrackFx(t.id, fx);
      s.updateTrack(t.id, { volume: preset.beat.volume });
    }
  }
  s.patchProject({ mixPresetId: preset.id });
}
