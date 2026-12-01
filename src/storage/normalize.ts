// Defensive rebuild of a Project from untrusted data (imported backups, IndexedDB on a shared origin).
// Every field is type checked; out-of-range finite numbers are clamped, anything else falls back to
// newProject()/defaultFx() defaults.
import type { AutotuneSettings, Clip, FxSettings, Project, ScaleName, Track, TrackKind } from '../types';
import { defaultFx, newProject, newTrack } from '../defaults';

const SCALES: readonly ScaleName[] = ['major', 'minor', 'chromatic', 'harmonicMinor', 'pentatonicMajor', 'pentatonicMinor'];
const COLOR_RE = /^#[0-9a-f]{3,8}$/i;
const MAX_STR = 200;
const MAX_ID = 128;
const MAX_TRACKS = 256;
const MAX_CLIPS = 10000;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const obj = (v: unknown): Obj => (isObj(v) ? v : {});

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));
/** Finite number clamped to [min, max]; non-number / NaN / Infinity -> def. */
const num = (v: unknown, def: number, min: number, max: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? clamp(v, min, max) : def;
/** Integer clamped to [min, max]; anything that is not an integer -> def. */
const int = (v: unknown, def: number, min: number, max: number): number =>
  Number.isInteger(v) ? clamp(v as number, min, max) : def;
const bool = (v: unknown, def: boolean): boolean => (typeof v === 'boolean' ? v : def);
const str = (v: unknown, def: string, max = MAX_STR): string => (typeof v === 'string' ? v.slice(0, max) : def);
const id = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 && v.length <= MAX_ID ? v : null);
const scale = (v: unknown, def: ScaleName): ScaleName => (SCALES.includes(v as ScaleName) ? (v as ScaleName) : def);

function normAutotune(raw: unknown, d: AutotuneSettings): AutotuneSettings {
  const r = obj(raw);
  return {
    enabled: bool(r.enabled, d.enabled),
    key: int(r.key, d.key, 0, 11),
    scale: scale(r.scale, d.scale),
    followProject: bool(r.followProject, d.followProject),
    retuneMs: num(r.retuneMs, d.retuneMs, 0, 1000),
    humanize: num(r.humanize, d.humanize, 0, 1),
    mix: num(r.mix, d.mix, 0, 1),
    presetId: str(r.presetId, d.presetId, MAX_ID),
  };
}

export function normalizeFx(raw: unknown): FxSettings {
  const d = defaultFx();
  const r = obj(raw);
  const eq = obj(r.eq), comp = obj(r.comp), de = obj(r.deesser), sat = obj(r.saturation), dl = obj(r.delay), rv = obj(r.reverb);
  return {
    eq: {
      enabled: bool(eq.enabled, d.eq.enabled),
      lowDb: num(eq.lowDb, d.eq.lowDb, -24, 24),
      midDb: num(eq.midDb, d.eq.midDb, -24, 24),
      midHz: num(eq.midHz, d.eq.midHz, 20, 20000),
      highDb: num(eq.highDb, d.eq.highDb, -24, 24),
      lowCutHz: num(eq.lowCutHz, d.eq.lowCutHz, 10, 2000),
    },
    comp: {
      enabled: bool(comp.enabled, d.comp.enabled),
      thresholdDb: num(comp.thresholdDb, d.comp.thresholdDb, -100, 0),
      ratio: num(comp.ratio, d.comp.ratio, 1, 20),
      attack: num(comp.attack, d.comp.attack, 0, 1),
      release: num(comp.release, d.comp.release, 0, 1),
      makeupDb: num(comp.makeupDb, d.comp.makeupDb, -24, 24),
    },
    deesser: { enabled: bool(de.enabled, d.deesser.enabled), amount: num(de.amount, d.deesser.amount, 0, 1) },
    saturation: { enabled: bool(sat.enabled, d.saturation.enabled), drive: num(sat.drive, d.saturation.drive, 0, 1) },
    delay: {
      enabled: bool(dl.enabled, d.delay.enabled),
      time: num(dl.time, d.delay.time, 0, 2),
      feedback: num(dl.feedback, d.delay.feedback, 0, 0.95),
      mix: num(dl.mix, d.delay.mix, 0, 1),
    },
    reverb: {
      enabled: bool(rv.enabled, d.reverb.enabled),
      decay: num(rv.decay, d.reverb.decay, 0.1, 10),
      mix: num(rv.mix, d.reverb.mix, 0, 1),
    },
    autotune: normAutotune(r.autotune, d.autotune),
  };
}

function normTrack(raw: unknown, index: number): Track | null {
  if (!isObj(raw)) return null;
  const tid = id(raw.id);
  if (!tid) return null;
  const kind: TrackKind = raw.kind === 'beat' || raw.kind === 'vocal' ? raw.kind : 'vocal';
  const d = newTrack(kind, index);
  return {
    id: tid,
    name: str(raw.name, d.name),
    kind,
    color: typeof raw.color === 'string' && COLOR_RE.test(raw.color) ? raw.color : d.color,
    volume: num(raw.volume, d.volume, 0, 1.5),
    pan: num(raw.pan, d.pan, -1, 1),
    mute: bool(raw.mute, false),
    solo: bool(raw.solo, false),
    fx: normalizeFx(raw.fx),
  };
}

/** Longest timeline position we accept (6 hours); keeps offline renders bounded. */
export const MAX_TIMELINE_SEC = 6 * 3600;
/** Largest JSON header in a backup file (16 MB); JSON.parse can expand it many times in memory. */
export const MAX_BACKUP_HEADER_BYTES = 16 * 1024 * 1024;

function normClip(raw: unknown, trackIds: Set<string>): Clip | null {
  if (!isObj(raw)) return null;
  const cid = id(raw.id), trackId = id(raw.trackId), audioId = id(raw.audioId);
  if (!cid || !trackId || !audioId || !trackIds.has(trackId)) return null;
  const { start, offset, duration } = raw;
  if (typeof start !== 'number' || !Number.isFinite(start) || start < 0 || start > MAX_TIMELINE_SEC) return null;
  if (typeof offset !== 'number' || !Number.isFinite(offset) || offset < 0 || offset > MAX_TIMELINE_SEC) return null;
  if (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0 || duration > MAX_TIMELINE_SEC) return null;
  return { id: cid, trackId, audioId, name: str(raw.name, 'Clip'), start, offset, duration, gain: num(raw.gain, 1, 0, 4) };
}

/** Rebuild a valid Project from arbitrary input. Never throws. */
export function normalizeProject(raw: unknown): Project {
  const d = newProject();
  const r = obj(raw);

  const tracks: Track[] = [];
  const seen = new Set<string>();
  if (Array.isArray(r.tracks)) {
    for (const t of r.tracks.slice(0, MAX_TRACKS)) {
      const nt = normTrack(t, tracks.length);
      if (nt && !seen.has(nt.id)) {
        seen.add(nt.id);
        tracks.push(nt);
      }
    }
  }
  const finalTracks = tracks.length > 0 ? tracks : d.tracks;
  const trackIds = new Set(finalTracks.map((t) => t.id));

  const clips: Clip[] = [];
  const seenClips = new Set<string>();
  if (Array.isArray(r.clips)) {
    for (const c of r.clips.slice(0, MAX_CLIPS)) {
      const nc = normClip(c, trackIds);
      if (nc && !seenClips.has(nc.id)) {
        seenClips.add(nc.id);
        clips.push(nc);
      }
    }
  }

  const lr = obj(r.loop);
  const ls = lr.start, le = lr.end;
  const loopOk = typeof ls === 'number' && typeof le === 'number' && Number.isFinite(ls) && Number.isFinite(le) && ls >= 0 && le > ls + 0.05 && le <= MAX_TIMELINE_SEC;
  const loop = loopOk ? { enabled: bool(lr.enabled, false), start: ls, end: le } : { ...d.loop, enabled: false };

  const createdAt = num(r.createdAt, d.createdAt, 0, 8.64e15);
  return {
    id: id(r.id) ?? d.id,
    name: str(r.name, d.name),
    bpm: num(r.bpm, d.bpm, 30, 300), // matches the Transport BPM input range
    key: int(r.key, d.key, 0, 11),
    scale: scale(r.scale, d.scale),
    tracks: finalTracks,
    clips,
    loop,
    masterVolume: num(r.masterVolume, d.masterVolume, 0, 1.5), // matches the Studio master fader
    mixPresetId: typeof r.mixPresetId === 'string' ? r.mixPresetId.slice(0, MAX_ID) : null,
    latencyMs: num(r.latencyMs, d.latencyMs, -1000, 1000),
    metronome: bool(r.metronome, d.metronome),
    countInBars: int(r.countInBars, d.countInBars, 0, 4),
    createdAt,
    updatedAt: num(r.updatedAt, createdAt, 0, 8.64e15),
  };
}

// ---------- backup (.aquila) layout ----------
// Layout: "AQLA" | u32 version | u32 headerLen | header JSON (UTF-8) | binary segments.
// Segment offsets in the header are relative to the start of the binary section.

export const BACKUP_MAGIC = 'AQLA';
export const BACKUP_VERSION = 1;
export const MAX_BACKUP_BYTES = 1024 ** 3;
const MAX_AUDIO_ENTRIES = 1000;
const MAX_MIME = 100;

export type BackupAudio =
  | { id: string; kind: 'file'; mime: string; offset: number; byteLength: number }
  | { id: string; kind: 'pcm'; sampleRate: number; channels: number; length: number; offset: number; byteLength: number };

export interface BackupLayout {
  /** Byte offset of the binary section in the buffer. */
  base: number;
  /** Untrusted project object; pass through normalizeProject(). */
  project: unknown;
  /** Validated audio entries: unique ids, in bounds, non-overlapping. */
  audio: BackupAudio[];
}

const safeInt = (v: unknown): v is number => Number.isSafeInteger(v);

/** Validate one header audio entry against the file layout. Throws on anything off. */
function checkAudioEntry(a: unknown, base: number, total: number): BackupAudio {
  const bad = () => new Error('Backup file is corrupted (bad audio entry).');
  if (!isObj(a)) throw bad();
  if (typeof a.id !== 'string' || a.id.length === 0 || a.id.length > MAX_ID) throw bad();
  if (!safeInt(a.offset) || !safeInt(a.byteLength) || a.offset < 0 || a.byteLength < 0) throw bad();
  if (base + a.offset + a.byteLength > total) throw new Error('Backup file is truncated.');
  if (a.kind === 'file') {
    const mime = typeof a.mime === 'string' ? a.mime.slice(0, MAX_MIME) : 'application/octet-stream';
    return { id: a.id, kind: 'file', mime, offset: a.offset, byteLength: a.byteLength };
  }
  if (a.kind === 'pcm') {
    if (!safeInt(a.length) || !safeInt(a.channels) || a.length < 0 || a.channels < 1 || a.channels > 32) throw bad();
    if (a.channels * a.length * 4 !== a.byteLength) throw bad();
    if (typeof a.sampleRate !== 'number' || !Number.isFinite(a.sampleRate) || a.sampleRate < 3000 || a.sampleRate > 768000) throw bad();
    return { id: a.id, kind: 'pcm', sampleRate: a.sampleRate, channels: a.channels, length: a.length, offset: a.offset, byteLength: a.byteLength };
  }
  throw bad();
}

/**
 * Parse and validate the layout of a .aquila backup. Pure (no storage/audio access); throws a friendly
 * Error on anything malformed. Guarantees unique entry ids, every segment inside the binary section,
 * no overlapping segments and a total segment size <= the binary section, so materialising every
 * entry allocates at most buf.byteLength bytes.
 */
export function validateBackupLayout(buf: ArrayBuffer): BackupLayout {
  if (buf.byteLength > MAX_BACKUP_BYTES) throw new Error('This backup is too large to import (over 1 GB).');
  if (buf.byteLength < 12) throw new Error('Not an Aquila backup file.');
  const view = new DataView(buf);
  const magic = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
  if (magic !== BACKUP_MAGIC) throw new Error('Not an Aquila backup file.');
  const version = view.getUint32(4, true);
  if (version > BACKUP_VERSION) throw new Error('This backup was made by a newer version of Aquila Studio.');
  const headerLen = view.getUint32(8, true);
  if (headerLen > buf.byteLength - 12) throw new Error('Backup file is truncated.');
  if (headerLen > MAX_BACKUP_HEADER_BYTES) throw new Error('Backup file is corrupted (header too large).');
  let header: unknown;
  try {
    header = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 12, headerLen)));
  } catch {
    throw new Error('Backup file is corrupted (bad header).');
  }
  const h = obj(header);
  if (h.app !== 'aquila-studio' || !isObj(h.project)) throw new Error('Backup file is corrupted (missing project).');
  if (!Array.isArray(h.audio) || h.audio.length > MAX_AUDIO_ENTRIES) throw new Error('Backup file is corrupted (bad audio list).');
  const base = 12 + headerLen;
  const audio = h.audio.map((a) => checkAudioEntry(a, base, buf.byteLength));

  const ids = new Set<string>();
  for (const a of audio) {
    if (ids.has(a.id)) throw new Error('Backup file is corrupted (duplicate audio entry).');
    ids.add(a.id);
  }
  const sorted = [...audio].sort((x, y) => x.offset - y.offset);
  let end = 0;
  let sum = 0;
  for (const a of sorted) {
    if (a.offset < end) throw new Error('Backup file is corrupted (overlapping audio data).');
    end = a.offset + a.byteLength;
    sum += a.byteLength;
  }
  if (sum > buf.byteLength - base) throw new Error('Backup file is corrupted (audio data larger than file).');
  return { base, project: h.project, audio };
}
