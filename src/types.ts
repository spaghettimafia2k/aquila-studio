// Shared data model for Aquila Studio. All agents build on these types.
// Times are in SECONDS unless the name says otherwise.

export type TrackKind = 'beat' | 'vocal';

export type ScaleName = 'major' | 'minor' | 'chromatic' | 'harmonicMinor' | 'pentatonicMajor' | 'pentatonicMinor';

export interface AutotuneSettings {
  enabled: boolean;
  /** Root note 0..11 (0 = C). When `followProject` is true the project key is used. */
  key: number;
  scale: ScaleName;
  followProject: boolean;
  /** Retune speed in ms. 0 = instant/robotic, 50+ = natural. */
  retuneMs: number;
  /** 0..1 random variation to keep it human. */
  humanize: number;
  /** 0..1 wet/dry. */
  mix: number;
  presetId: string;
}

export interface FxSettings {
  eq: { enabled: boolean; lowDb: number; midDb: number; midHz: number; highDb: number; lowCutHz: number };
  comp: { enabled: boolean; thresholdDb: number; ratio: number; attack: number; release: number; makeupDb: number };
  deesser: { enabled: boolean; amount: number /* 0..1 */ };
  saturation: { enabled: boolean; drive: number /* 0..1 */ };
  delay: { enabled: boolean; time: number; feedback: number; mix: number };
  reverb: { enabled: boolean; decay: number /* seconds */; mix: number };
  autotune: AutotuneSettings;
}

export interface Track {
  id: string;
  name: string;
  kind: TrackKind;
  color: string;
  /** Linear gain 0..1.5 */
  volume: number;
  /** -1..1 */
  pan: number;
  mute: boolean;
  solo: boolean;
  fx: FxSettings;
}

export interface Clip {
  id: string;
  trackId: string;
  /** Key into the audio buffer registry (audio/buffers.ts) and IndexedDB blob store. */
  audioId: string;
  name: string;
  /** Position on the timeline. */
  start: number;
  /** Offset into the source buffer (trim start). */
  offset: number;
  /** Played length (trim end = offset + duration). */
  duration: number;
  /** Clip gain, linear. */
  gain: number;
}

export interface Project {
  id: string;
  name: string;
  bpm: number;
  /** 0..11 */
  key: number;
  scale: ScaleName;
  tracks: Track[];
  clips: Clip[];
  loop: { enabled: boolean; start: number; end: number };
  masterVolume: number;
  mixPresetId: string | null;
  /** Recording latency compensation, ms. Recorded clips are shifted earlier by this. */
  latencyMs: number;
  metronome: boolean;
  countInBars: number;
  createdAt: number;
  updatedAt: number;
}

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

/** A user's saved favorite mix: vocal chain + beat chain snapshot (either part may be missing). */
export interface UserPreset {
  id: string;
  name: string;
  starred: boolean;
  createdAt: number;
  vocal: { fx: FxSettings; volume: number } | null;
  beat: { fx: FxSettings; volume: number } | null;
}
