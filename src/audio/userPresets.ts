// User favorite presets: save the current vocal + beat chains, re-apply them later, move them as .json.
import { create } from 'zustand';
import type { FxSettings, Track, UserPreset } from '../types';
import { uid } from '../defaults';
import { studio } from '../state/store';
import { normalizeFx } from '../storage/normalize';
import { deleteUserPreset, listUserPresetRecords, putUserPresets } from '../storage/db';

export const MAX_PRESETS = 500;
export const MAX_PRESET_NAME = 60;
const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
const FILE_APP = 'aquila-studio';
const FILE_KIND = 'presets';
const FILE_VERSION = 1;

interface PresetState {
  presets: UserPreset[];
  loaded: boolean;
  activeId: string | null;
}

export const usePresets = create<PresetState>(() => ({ presets: [], loaded: false, activeId: null }));

const sortPresets = (list: UserPreset[]): UserPreset[] =>
  [...list].sort((a, b) => Number(b.starred) - Number(a.starred) || b.createdAt - a.createdAt);

const clampVol = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1.5, Math.max(0, v)) : 1);

function normPart(raw: unknown): UserPreset['vocal'] {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  return { fx: normalizeFx(r.fx), volume: clampVol(r.volume) };
}

export function cleanName(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.replace(/[\u0000-\u001f\u007f]/g, '').trim() : '';
  return s.slice(0, MAX_PRESET_NAME) || 'My preset';
}

/** Rebuild a preset from untrusted data (IndexedDB or an imported file). Returns null if unusable. */
export function normalizeUserPreset(raw: unknown): UserPreset | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const vocal = normPart(r.vocal);
  const beat = normPart(r.beat);
  if (!vocal && !beat) return null;
  const id = typeof r.id === 'string' && /^[\w-]{1,64}$/.test(r.id) ? r.id : uid();
  const createdAt = typeof r.createdAt === 'number' && Number.isFinite(r.createdAt) && r.createdAt > 0 ? r.createdAt : Date.now();
  return { id, name: cleanName(r.name), starred: r.starred === true, createdAt, vocal, beat };
}

export async function loadUserPresets(): Promise<void> {
  if (usePresets.getState().loaded) return;
  const records = await listUserPresetRecords();
  const presets = records.map(normalizeUserPreset).filter((p): p is UserPreset => !!p);
  usePresets.setState({ presets: sortPresets(presets), loaded: true });
}

function pickTrack(tracks: Track[], kind: Track['kind'], preferId: string | null): Track | undefined {
  return tracks.find((t) => t.kind === kind && t.id === preferId) ?? tracks.find((t) => t.kind === kind);
}

const cloneFx = (fx: FxSettings): FxSettings => normalizeFx(JSON.parse(JSON.stringify(fx)));

/** Snapshot the selected (or first) vocal track and the first beat track. */
export async function saveCurrentAsPreset(name: string): Promise<UserPreset> {
  const { presets } = usePresets.getState();
  if (presets.length >= MAX_PRESETS) throw new Error(`You can keep up to ${MAX_PRESETS} presets. Delete some first.`);
  const s = studio();
  const vocalT = pickTrack(s.project.tracks, 'vocal', s.selectedTrackId);
  const beatT = pickTrack(s.project.tracks, 'beat', s.selectedTrackId);
  if (!vocalT && !beatT) throw new Error('Add a track first, then save its settings.');
  const preset: UserPreset = {
    id: uid(),
    name: cleanName(name),
    starred: false,
    createdAt: Date.now(),
    vocal: vocalT ? { fx: cloneFx(vocalT.fx), volume: vocalT.volume } : null,
    beat: beatT ? { fx: cloneFx(beatT.fx), volume: beatT.volume } : null,
  };
  await putUserPresets([preset]);
  usePresets.setState((st) => ({ presets: sortPresets([...st.presets, preset]), activeId: preset.id }));
  return preset;
}

/** Apply a favorite to every vocal track and every beat track. Each vocal keeps its own key / scale / follow choice. */
export function applyUserPreset(preset: UserPreset): void {
  const s = studio();
  for (const t of s.project.tracks) {
    const part = t.kind === 'vocal' ? preset.vocal : preset.beat;
    if (!part) continue;
    const fx = cloneFx(part.fx);
    if (t.kind === 'vocal') {
      fx.autotune = { ...fx.autotune, key: t.fx.autotune.key, scale: t.fx.autotune.scale, followProject: t.fx.autotune.followProject };
    } else {
      fx.autotune = t.fx.autotune;
    }
    s.setTrackFx(t.id, fx);
    s.updateTrack(t.id, { volume: part.volume });
  }
  s.patchProject({ mixPresetId: null });
  usePresets.setState({ activeId: preset.id });
}

async function updatePreset(id: string, patch: Partial<Pick<UserPreset, 'name' | 'starred'>>): Promise<void> {
  const cur = usePresets.getState().presets.find((p) => p.id === id);
  if (!cur) return;
  const next = { ...cur, ...patch, name: cleanName(patch.name ?? cur.name) };
  await putUserPresets([next]);
  usePresets.setState((st) => ({ presets: sortPresets(st.presets.map((p) => (p.id === id ? next : p))) }));
}

export const renameUserPreset = (id: string, name: string) => updatePreset(id, { name });
export const toggleStarUserPreset = (id: string) =>
  updatePreset(id, { starred: !usePresets.getState().presets.find((p) => p.id === id)?.starred });

export async function removeUserPreset(id: string): Promise<void> {
  await deleteUserPreset(id);
  usePresets.setState((st) => ({ presets: st.presets.filter((p) => p.id !== id), activeId: st.activeId === id ? null : st.activeId }));
}

export function exportPresetsFile(): Blob {
  const { presets } = usePresets.getState();
  const data = { app: FILE_APP, kind: FILE_KIND, version: FILE_VERSION, presets };
  return new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
}

/** Import a presets .json file. Imported presets always get new ids, so nothing existing is overwritten. Returns the count added. */
export async function importPresetsFile(file: Blob): Promise<number> {
  if (file.size > MAX_IMPORT_BYTES) throw new Error('This presets file is too large (over 2 MB).');
  let data: unknown;
  try {
    data = JSON.parse(await file.text());
  } catch {
    throw new Error('This is not a valid presets file (bad JSON).');
  }
  const d = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  if (d.app !== FILE_APP || d.kind !== FILE_KIND || !Array.isArray(d.presets)) {
    throw new Error('This is not an Aquila presets file.');
  }
  const room = MAX_PRESETS - usePresets.getState().presets.length;
  if (room <= 0) throw new Error(`You already have ${MAX_PRESETS} presets. Delete some first.`);
  const now = Date.now();
  const incoming = d.presets
    .map(normalizeUserPreset)
    .filter((p): p is UserPreset => !!p)
    .slice(0, room)
    .map((p, i) => ({ ...p, id: uid(), createdAt: Math.min(p.createdAt, now - i) }));
  if (!incoming.length) throw new Error('No usable presets were found in this file.');
  await putUserPresets(incoming);
  usePresets.setState((st) => ({ presets: sortPresets([...st.presets, ...incoming]) }));
  return incoming.length;
}
