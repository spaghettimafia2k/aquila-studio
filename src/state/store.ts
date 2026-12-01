import { create } from 'zustand';
import type { Clip, FxSettings, Project, Track, TrackKind } from '../types';
import { newProject, newTrack } from '../defaults';

/** Deep-partial helper for FX updates: updateFx(id, { comp: { ratio: 4 } }). */
export type FxPatch = { [K in keyof FxSettings]?: Partial<FxSettings[K]> };

export interface TransportState {
  isPlaying: boolean;
  isRecording: boolean;
  /** Current playhead (seconds), updated ~30x/s by the engine while playing. */
  position: number;
  /** Track that receives new recordings. */
  armedTrackId: string | null;
}

export interface StudioState {
  project: Project;
  transport: TransportState;
  selectedTrackId: string | null;
  selectedClipId: string | null;
  /** Pixels per second in the playlist. */
  zoom: number;

  // project
  setProject: (p: Project) => void;
  patchProject: (patch: Partial<Omit<Project, 'tracks' | 'clips'>>) => void;

  // tracks
  addTrack: (kind: TrackKind, name?: string) => Track;
  updateTrack: (id: string, patch: Partial<Omit<Track, 'fx'>>) => void;
  updateFx: (id: string, patch: FxPatch) => void;
  setTrackFx: (id: string, fx: FxSettings) => void;
  removeTrack: (id: string) => void;

  // clips
  addClip: (clip: Clip) => void;
  updateClip: (id: string, patch: Partial<Clip>) => void;
  removeClip: (id: string) => void;

  // transport / ui
  setTransport: (patch: Partial<TransportState>) => void;
  select: (sel: { trackId?: string | null; clipId?: string | null }) => void;
  setZoom: (z: number) => void;
}

const touch = (p: Project): Project => ({ ...p, updatedAt: Date.now() });

const initial = newProject();

export const useStudio = create<StudioState>((set, get) => ({
  project: initial,
  transport: { isPlaying: false, isRecording: false, position: 0, armedTrackId: initial.tracks[1]?.id ?? null },
  selectedTrackId: initial.tracks[1]?.id ?? null,
  selectedClipId: null,
  zoom: 60,

  setProject: (p) =>
    set({
      project: p,
      selectedClipId: null,
      selectedTrackId: p.tracks.find((t) => t.kind === 'vocal')?.id ?? p.tracks[0]?.id ?? null,
      transport: {
        isPlaying: false,
        isRecording: false,
        position: 0,
        armedTrackId: p.tracks.find((t) => t.kind === 'vocal')?.id ?? null,
      },
    }),
  patchProject: (patch) => set((s) => ({ project: touch({ ...s.project, ...patch }) })),

  addTrack: (kind, name) => {
    const count = get().project.tracks.filter((t) => t.kind === kind).length;
    const t = newTrack(kind, count + 1, name);
    set((s) => ({ project: touch({ ...s.project, tracks: [...s.project.tracks, t] }) }));
    return t;
  },
  updateTrack: (id, patch) =>
    set((s) => ({
      project: touch({ ...s.project, tracks: s.project.tracks.map((t) => (t.id === id ? { ...t, ...patch } : t)) }),
    })),
  updateFx: (id, patch) =>
    set((s) => ({
      project: touch({
        ...s.project,
        tracks: s.project.tracks.map((t) => {
          if (t.id !== id) return t;
          const fx = { ...t.fx } as FxSettings;
          for (const k of Object.keys(patch) as (keyof FxSettings)[]) {
            (fx as unknown as Record<string, unknown>)[k] = { ...t.fx[k], ...patch[k] };
          }
          return { ...t, fx };
        }),
      }),
    })),
  setTrackFx: (id, fx) =>
    set((s) => ({
      project: touch({ ...s.project, tracks: s.project.tracks.map((t) => (t.id === id ? { ...t, fx } : t)) }),
    })),
  removeTrack: (id) =>
    set((s) => ({
      project: touch({
        ...s.project,
        tracks: s.project.tracks.filter((t) => t.id !== id),
        clips: s.project.clips.filter((c) => c.trackId !== id),
      }),
      selectedTrackId: s.selectedTrackId === id ? null : s.selectedTrackId,
      transport: { ...s.transport, armedTrackId: s.transport.armedTrackId === id ? null : s.transport.armedTrackId },
    })),

  addClip: (clip) => set((s) => ({ project: touch({ ...s.project, clips: [...s.project.clips, clip] }) })),
  updateClip: (id, patch) =>
    set((s) => ({
      project: touch({ ...s.project, clips: s.project.clips.map((c) => (c.id === id ? { ...c, ...patch } : c)) }),
    })),
  removeClip: (id) =>
    set((s) => ({
      project: touch({ ...s.project, clips: s.project.clips.filter((c) => c.id !== id) }),
      selectedClipId: s.selectedClipId === id ? null : s.selectedClipId,
    })),

  setTransport: (patch) => set((s) => ({ transport: { ...s.transport, ...patch } })),
  select: ({ trackId, clipId }) =>
    set((s) => ({
      selectedTrackId: trackId === undefined ? s.selectedTrackId : trackId,
      selectedClipId: clipId === undefined ? s.selectedClipId : clipId,
    })),
  setZoom: (z) => set({ zoom: Math.max(10, Math.min(400, z)) }),
}));

/** Non-React access (audio engine etc.). */
export const studio = () => useStudio.getState();
