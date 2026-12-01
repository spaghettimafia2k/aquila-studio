// Autosave + restore of the last project (owned by agent D). Hook mounted once in App.
import { useEffect } from 'react';
import { create } from 'zustand';
import type { Project } from '../types';
import { useStudio } from '../state/store';
import { getLastProjectId, loadProject, requestPersistence, saveProject } from './db';

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';

export interface SaveStatusState {
  status: SaveStatus;
  message: string;
  lastSavedAt: number | null;
  /** True while the last project is being restored at startup. */
  restoring: boolean;
}

const statusStore = create<SaveStatusState>(() => ({ status: 'idle', message: '', lastSavedAt: null, restoring: false }));

/** Save status for the Projects UI. */
export const useSaveStatus = statusStore;

const DEBOUNCE_MS = 1500;

let timer: ReturnType<typeof setTimeout> | null = null;
let pending: Project | null = null;
/** Last project object written (or loaded) — changes are detected by reference. */
let lastSaved: Project | null = null;
let chain: Promise<void> = Promise.resolve();

/** A never-touched blank project isn't worth storing. */
const isPristine = (p: Project) => p.clips.length === 0 && p.updatedAt === p.createdAt;

function doSave(p: Project): Promise<void> {
  chain = chain.then(async () => {
    if (p === lastSaved) return;
    statusStore.setState({ status: 'saving', message: '' });
    try {
      await saveProject(p);
      lastSaved = p;
      statusStore.setState({ status: 'saved', message: '', lastSavedAt: Date.now() });
    } catch (e) {
      statusStore.setState({ status: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  });
  return chain;
}

function schedule(p: Project): void {
  pending = p;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    const toSave = pending;
    pending = null;
    if (toSave) void doSave(toSave);
  }, DEBOUNCE_MS);
}

/** Write any pending change now (e.g. before opening another project). */
export function flushAutosave(): Promise<void> {
  if (timer) clearTimeout(timer);
  timer = null;
  const toSave = pending;
  pending = null;
  return toSave ? doSave(toSave) : chain;
}

/**
 * Run `fn` on the save chain, after any in-flight save, with no save interleaving.
 * Use for destructive storage ops (e.g. deleting a project) so a queued save can't undo them.
 */
export function runExclusive<T>(fn: () => Promise<T>): Promise<T> {
  const result = chain.then(fn);
  chain = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

/** Save the current project immediately (Save button). Saves even a pristine project. */
export function saveNow(): Promise<void> {
  if (timer) clearTimeout(timer);
  timer = null;
  pending = null;
  return doSave(useStudio.getState().project);
}

/** Mark a project as already persisted (after open/import) so it isn't re-saved needlessly. */
export function markSaved(p: Project): void {
  lastSaved = p;
  statusStore.setState({ status: 'saved', message: '' });
}

/** Mark the current project as not yet stored (after New). */
export function markUnsaved(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  pending = null;
  lastSaved = null;
  statusStore.setState({ status: 'idle', message: '' });
}

export function useAutosave(): void {
  useEffect(() => {
    let cancelled = false;
    void requestPersistence();

    // Restore last project, unless the user already started working.
    const initial = useStudio.getState().project;
    statusStore.setState({ restoring: true });
    void (async () => {
      try {
        const id = await getLastProjectId();
        if (!id || cancelled) return;
        const p = await loadProject(id);
        if (!p || cancelled || useStudio.getState().project !== initial) return;
        lastSaved = p;
        useStudio.getState().setProject(p);
        statusStore.setState({ status: 'saved', message: '' });
      } catch (e) {
        statusStore.setState({ status: 'error', message: e instanceof Error ? e.message : String(e) });
      } finally {
        if (!cancelled) statusStore.setState({ restoring: false });
      }
    })();

    const unsub = useStudio.subscribe((s, prev) => {
      const p = s.project;
      if (p.id !== prev.project.id) {
        // Project switched: flush the old one, treat the new one as the baseline.
        if (pending && pending.id === prev.project.id) void flushAutosave();
        return;
      }
      const recording = s.transport.isRecording;
      const recordingEnded = prev.transport.isRecording && !recording;
      if (p === prev.project && !recordingEnded) return;
      if (recording || p === lastSaved || isPristine(p)) return;
      schedule(p);
    });

    const onHide = () => {
      if (document.visibilityState === 'hidden') void flushAutosave();
    };
    const onPageHide = () => void flushAutosave();
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onPageHide);

    return () => {
      cancelled = true;
      unsub();
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, []);
}
