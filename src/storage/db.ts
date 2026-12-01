// Project persistence (owned by agent D). IndexedDB 'aquila-studio' via idb.
//   projects: Project JSON (key: id)
//   audio:    StoredAudio (key: audioId) — original file blob when available, else raw PCM
//   meta:     small key/value (lastProjectId)
//   presets:  user favorite mix presets (UserPreset JSON, key: id) — added in DB v2
// Audio is garbage-collected by scanning which audioIds are still referenced by any saved project.
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Project, UserPreset } from '../types';
import { clearBuffers, getEntry, registerBuffer } from '../audio/buffers';
import { engine } from '../audio/engine';
import { uid } from '../defaults';
import { BACKUP_MAGIC, BACKUP_VERSION, MAX_BACKUP_BYTES, normalizeProject, validateBackupLayout, type BackupAudio } from './normalize';

export interface ProjectSummary { id: string; name: string; updatedAt: number }

export type StoredAudio =
  | { id: string; projectId: string; kind: 'file'; blob: Blob; mime: string }
  | { id: string; projectId: string; kind: 'pcm'; sampleRate: number; channels: Float32Array[] };

interface AquilaDB extends DBSchema {
  projects: { key: string; value: Project; indexes: { updatedAt: number } };
  audio: { key: string; value: StoredAudio };
  meta: { key: string; value: string };
  presets: { key: string; value: UserPreset };
}

const DB_NAME = 'aquila-studio';
const DB_VERSION = 2;
let dbPromise: Promise<IDBPDatabase<AquilaDB>> | null = null;

function db(): Promise<IDBPDatabase<AquilaDB>> {
  if (!dbPromise) {
    dbPromise = openDB<AquilaDB>(DB_NAME, DB_VERSION, {
      upgrade(d) {
        if (!d.objectStoreNames.contains('projects')) {
          const s = d.createObjectStore('projects', { keyPath: 'id' });
          s.createIndex('updatedAt', 'updatedAt');
        }
        if (!d.objectStoreNames.contains('audio')) d.createObjectStore('audio', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta');
        if (!d.objectStoreNames.contains('presets')) d.createObjectStore('presets', { keyPath: 'id' });
      },
      // Another tab wants a newer version: close ours so its upgrade is not blocked; we reopen on next use.
      blocking() {
        const p = dbPromise;
        dbPromise = null;
        void p?.then((d) => d.close()).catch(() => undefined);
      },
    }).catch((e: unknown) => {
      dbPromise = null;
      throw new Error(`Could not open project storage (IndexedDB): ${errMsg(e)}`);
    });
  }
  return dbPromise;
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function isQuotaError(e: unknown): boolean {
  if (!(e instanceof DOMException) && !(e instanceof Error)) return false;
  return e.name === 'QuotaExceededError' || /quota/i.test(e.message);
}

/** Rethrow storage errors with a user-readable message. */
function wrapStorageError(e: unknown, what: string): Error {
  if (isQuotaError(e)) {
    return new Error('Storage is full: the browser refused to save more audio. Delete old projects or export a backup, then try again.');
  }
  return new Error(`${what} failed: ${errMsg(e)}`);
}

const referencedIds = (p: Project): Set<string> => new Set(p.clips.map((c) => c.audioId));

function toStored(id: string, projectId: string): StoredAudio | null {
  const entry = getEntry(id);
  if (!entry) return null;
  if (entry.source) {
    return { id, projectId, kind: 'file', blob: entry.source, mime: entry.source.type || 'application/octet-stream' };
  }
  const b = entry.buffer;
  const channels: Float32Array[] = [];
  for (let c = 0; c < b.numberOfChannels; c++) channels.push(b.getChannelData(c).slice());
  return { id, projectId, kind: 'pcm', sampleRate: b.sampleRate, channels };
}

/** Save project JSON plus any referenced audio not stored yet, then GC unreferenced audio. */
export async function saveProject(p: Project): Promise<void> {
  const d = await db();
  try {
    // Collect audio to write (outside the transaction: building PCM copies is sync but can be large).
    const existing = new Set(await d.getAllKeys('audio'));
    const toWrite: StoredAudio[] = [];
    for (const id of referencedIds(p)) {
      if (existing.has(id)) continue;
      const rec = toStored(id, p.id);
      if (rec) toWrite.push(rec);
      else console.warn(`[aquila] audio ${id} is not loaded; clip saved without audio`);
    }
    const tx = d.transaction(['projects', 'audio', 'meta'], 'readwrite');
    const ops: Promise<unknown>[] = toWrite.map((r) => tx.objectStore('audio').put(r));
    ops.push(tx.objectStore('projects').put(p));
    ops.push(tx.objectStore('meta').put(p.id, 'lastProjectId'));
    await Promise.all([...ops, tx.done]);
  } catch (e) {
    throw wrapStorageError(e, 'Saving project');
  }
  await gcAudio().catch((e: unknown) => console.warn('[aquila] audio GC failed', e));
}

/** Remove audio not referenced by any saved project. */
export async function gcAudio(): Promise<void> {
  const d = await db();
  const tx = d.transaction(['projects', 'audio'], 'readwrite');
  const projects = await tx.objectStore('projects').getAll();
  const used = new Set<string>();
  for (const p of projects) for (const c of p.clips) used.add(c.audioId);
  const keys = await tx.objectStore('audio').getAllKeys();
  await Promise.all(keys.filter((k) => !used.has(k)).map((k) => tx.objectStore('audio').delete(k)));
  await tx.done;
}

async function decodeStored(rec: StoredAudio): Promise<{ buffer: AudioBuffer; source?: Blob }> {
  if (rec.kind === 'file') {
    const data = await rec.blob.arrayBuffer();
    const buffer = await engine.getContext().decodeAudioData(data);
    return { buffer, source: rec.blob };
  }
  const length = rec.channels[0]?.length ?? 0;
  const buffer = new AudioBuffer({ numberOfChannels: Math.max(1, rec.channels.length), length: Math.max(1, length), sampleRate: rec.sampleRate });
  rec.channels.forEach((ch, i) => buffer.copyToChannel(ch, i));
  return { buffer };
}

/**
 * Read project JSON, decode its audio and register each buffer.
 * With `replaceRegistry`, the registry is cleared only after everything decoded (so a failed load keeps the current session intact).
 */
export async function loadProject(id: string, opts: { replaceRegistry?: boolean } = {}): Promise<Project | null> {
  const d = await db();
  const raw = await d.get('projects', id);
  if (!raw) return null;
  // Stored data is untrusted (shared origin, older versions): rebuild it defensively.
  const p = normalizeProject(raw);
  p.id = id;
  const decoded: [string, { buffer: AudioBuffer; source?: Blob }][] = [];
  for (const audioId of referencedIds(p)) {
    const rec = await d.get('audio', audioId);
    if (!rec) {
      console.warn(`[aquila] missing audio ${audioId} for project ${id}`);
      continue;
    }
    try {
      decoded.push([audioId, await decodeStored(rec)]);
    } catch (e) {
      console.warn(`[aquila] could not decode audio ${audioId}`, e);
    }
  }
  if (opts.replaceRegistry) clearBuffers();
  for (const [audioId, { buffer, source }] of decoded) registerBuffer(audioId, buffer, source);
  return p;
}

export async function listProjects(): Promise<ProjectSummary[]> {
  const d = await db();
  const all = await d.getAll('projects');
  return all
    .filter((p) => typeof p?.id === 'string')
    .map((p) => {
      const n = normalizeProject(p);
      return { id: p.id, name: n.name, updatedAt: n.updatedAt };
    })
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function deleteProject(id: string): Promise<void> {
  const d = await db();
  await d.delete('projects', id);
  if ((await d.get('meta', 'lastProjectId')) === id) await d.delete('meta', 'lastProjectId');
  await gcAudio();
}

export async function getLastProjectId(): Promise<string | null> {
  const d = await db();
  return (await d.get('meta', 'lastProjectId')) ?? null;
}

export async function setLastProjectId(id: string | null): Promise<void> {
  const d = await db();
  if (id) await d.put('meta', id, 'lastProjectId');
  else await d.delete('meta', 'lastProjectId');
}

let persistAsked = false;
/** Ask the browser not to evict our storage (best effort, once). */
export async function requestPersistence(): Promise<void> {
  if (persistAsked) return;
  persistAsked = true;
  try {
    if (navigator.storage?.persisted && !(await navigator.storage.persisted())) await navigator.storage.persist?.();
  } catch {
    /* ignore */
  }
}

// ---------- backup (.aquila) ----------
// Layout constants and import validation live in normalize.ts (validateBackupLayout).

interface BackupHeader { app: 'aquila-studio'; project: Project; audio: BackupAudio[] }

/** Build a single-file backup of a project (saved data + anything only in memory). */
export async function exportBackup(p: Project): Promise<Blob> {
  const d = await db();
  const audio: BackupAudio[] = [];
  const parts: BlobPart[] = [];
  let offset = 0;
  for (const id of referencedIds(p)) {
    const rec = (await d.get('audio', id)) ?? toStored(id, p.id);
    if (!rec) continue;
    if (rec.kind === 'file') {
      audio.push({ id, kind: 'file', mime: rec.mime, offset, byteLength: rec.blob.size });
      parts.push(rec.blob);
      offset += rec.blob.size;
    } else {
      const length = rec.channels[0]?.length ?? 0;
      const byteLength = rec.channels.length * length * 4;
      audio.push({ id, kind: 'pcm', sampleRate: rec.sampleRate, channels: rec.channels.length, length, offset, byteLength });
      for (const ch of rec.channels) parts.push(new Float32Array(ch));
      offset += byteLength;
    }
  }
  const header: BackupHeader = { app: 'aquila-studio', project: p, audio };
  const json = new TextEncoder().encode(JSON.stringify(header));
  const pre = new DataView(new ArrayBuffer(12));
  for (let i = 0; i < 4; i++) pre.setUint8(i, BACKUP_MAGIC.charCodeAt(i));
  pre.setUint32(4, BACKUP_VERSION, true);
  pre.setUint32(8, json.byteLength, true);
  return new Blob([pre.buffer, json, ...parts], { type: 'application/octet-stream' });
}

/**
 * Import a .aquila backup into storage. Returns the new project id.
 * The project always gets a fresh id and every audio id is remapped, so an import can never overwrite existing data.
 */
export async function importBackup(file: Blob): Promise<string> {
  if (file.size > MAX_BACKUP_BYTES) throw new Error('This backup is too large to import (over 1 GB).');
  const buf = await file.arrayBuffer();
  // Throws on bad magic/version/header, duplicate ids, out-of-bounds or overlapping audio segments.
  const { base, project: rawProject, audio: entries } = validateBackupLayout(buf);

  const project = normalizeProject(rawProject);
  project.id = uid();
  project.updatedAt = Date.now();

  // Remap audio ids so imported audio can't overwrite another project's audio.
  const idMap = new Map<string, string>();
  for (const a of entries) if (!idMap.has(a.id)) idMap.set(a.id, uid());
  project.clips = project.clips
    .filter((c) => idMap.has(c.audioId))
    .map((c) => ({ ...c, audioId: idMap.get(c.audioId)! }));
  const used = new Set(project.clips.map((c) => c.audioId));

  const d = await db();
  const records: StoredAudio[] = [];
  const done = new Set<string>();
  for (const a of entries) {
    const newId = idMap.get(a.id)!;
    if (!used.has(newId) || done.has(newId)) continue;
    done.add(newId);
    const start = base + a.offset;
    if (a.kind === 'file') {
      records.push({ id: newId, projectId: project.id, kind: 'file', blob: new Blob([buf.slice(start, start + a.byteLength)], { type: a.mime }), mime: a.mime });
      continue;
    }
    const channels: Float32Array[] = [];
    for (let c = 0; c < a.channels; c++) {
      const s = start + c * a.length * 4;
      channels.push(new Float32Array(buf.slice(s, s + a.length * 4)));
    }
    records.push({ id: newId, projectId: project.id, kind: 'pcm', sampleRate: a.sampleRate, channels });
  }
  try {
    const tx = d.transaction(['projects', 'audio'], 'readwrite');
    await Promise.all([...records.map((r) => tx.objectStore('audio').put(r)), tx.objectStore('projects').put(project), tx.done]);
  } catch (e) {
    throw wrapStorageError(e, 'Importing backup');
  }
  return project.id;
}

// ---------- user presets (favorites) ----------
// Records are normalized again by the caller (storage is untrusted: shared origin, older versions).

export async function listUserPresetRecords(): Promise<unknown[]> {
  try {
    return await (await db()).getAll('presets');
  } catch (e) {
    throw wrapStorageError(e, 'Loading presets');
  }
}

export async function putUserPresets(presets: UserPreset[]): Promise<void> {
  try {
    const tx = (await db()).transaction('presets', 'readwrite');
    await Promise.all([...presets.map((p) => tx.store.put(p)), tx.done]);
  } catch (e) {
    throw wrapStorageError(e, 'Saving preset');
  }
}

export async function deleteUserPreset(id: string): Promise<void> {
  try {
    await (await db()).delete('presets', id);
  } catch (e) {
    throw wrapStorageError(e, 'Deleting preset');
  }
}
