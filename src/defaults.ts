import type { FxSettings, Project, Track, TrackKind } from './types';

export const uid = (): string =>
  (crypto as Crypto & { randomUUID?: () => string }).randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36);

export function defaultFx(): FxSettings {
  return {
    eq: { enabled: false, lowDb: 0, midDb: 0, midHz: 1500, highDb: 0, lowCutHz: 80 },
    comp: { enabled: false, thresholdDb: -18, ratio: 3, attack: 0.01, release: 0.15, makeupDb: 0 },
    deesser: { enabled: false, amount: 0.4 },
    saturation: { enabled: false, drive: 0.2 },
    delay: { enabled: false, time: 0.25, feedback: 0.3, mix: 0.15 },
    reverb: { enabled: false, decay: 1.8, mix: 0.15 },
    autotune: {
      enabled: false,
      key: 0,
      scale: 'minor',
      followProject: true,
      retuneMs: 40,
      humanize: 0.2,
      mix: 1,
      presetId: 'off',
    },
  };
}

const COLORS = ['#ff8a3d', '#4fc3f7', '#ab7df8', '#66d19e', '#f06292', '#ffd54f', '#4db6ac', '#90a4ae'];

export function newTrack(kind: TrackKind, index: number, name?: string): Track {
  return {
    id: uid(),
    name: name ?? (kind === 'beat' ? 'Beat' : `Vocal ${index}`),
    kind,
    color: kind === 'beat' ? COLORS[0] : COLORS[(index % (COLORS.length - 1)) + 1],
    volume: kind === 'beat' ? 0.8 : 1,
    pan: 0,
    mute: false,
    solo: false,
    fx: defaultFx(),
  };
}

export function newProject(name = 'Untitled Project'): Project {
  const now = Date.now();
  return {
    id: uid(),
    name,
    bpm: 140,
    key: 9, // A
    scale: 'minor',
    tracks: [newTrack('beat', 0), newTrack('vocal', 1)],
    clips: [],
    loop: { enabled: false, start: 0, end: 8 },
    masterVolume: 0.9,
    mixPresetId: null,
    latencyMs: 0,
    metronome: false,
    countInBars: 1,
    createdAt: now,
    updatedAt: now,
  };
}
