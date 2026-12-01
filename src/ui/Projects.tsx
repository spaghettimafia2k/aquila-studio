// Header project controls (owned by agent D): name, save status, New / Open / Save / Export / Backup.
import { useEffect, useRef, useState } from 'react';
import { useStudio } from '../state/store';
import { newProject } from '../defaults';
import { engine } from '../audio/engine';
import { clearBuffers } from '../audio/buffers';
import { recorder } from '../audio/recorder';
import { downloadBlob, exportMixdown, exportTrackStems } from '../audio/exportWav';
import {
  deleteProject,
  exportBackup,
  importBackup,
  listProjects,
  loadProject,
  saveProject,
  setLastProjectId,
  type ProjectSummary,
} from '../storage/db';
import { flushAutosave, markSaved, markUnsaved, runExclusive, saveNow, useSaveStatus } from '../storage/autosave';
import './Projects.css';

const fmtDate = (t: number) =>
  new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

export function Projects() {
  const project = useStudio((s) => s.project);
  const isRecording = useStudio((s) => s.transport.isRecording);
  const patchProject = useStudio((s) => s.patchProject);
  const setProject = useStudio((s) => s.setProject);
  const { status, message, lastSavedAt, restoring } = useSaveStatus();

  const [name, setName] = useState(project.name);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openList, setOpenList] = useState<ProjectSummary[] | null>(null);
  const [menu, setMenu] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  useEffect(() => setName(project.name), [project.name]);

  // Close popovers on outside click / Escape.
  useEffect(() => {
    if (!openList && !menu) return;
    const onDown = (e: MouseEvent) => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) {
        setOpenList(null);
        setMenu(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenList(null);
        setMenu(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [openList, menu]);

  const run = async (label: string, fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(label);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const commitName = () => {
    const n = name.trim();
    if (n && n !== project.name) patchProject({ name: n });
    else setName(project.name);
  };

  const onNew = () =>
    run('new', async () => {
      await flushAutosave();
      engine.stop();
      clearBuffers();
      markUnsaved();
      setProject(newProject());
      await setLastProjectId(null);
    });

  const toggleOpen = () =>
    openList
      ? setOpenList(null)
      : void run('list', async () => {
          setMenu(false);
          setOpenList(await listProjects());
        });

  const onOpen = (id: string) =>
    run('open', async () => {
      await flushAutosave();
      engine.stop();
      const p = await loadProject(id, { replaceRegistry: true });
      if (!p) throw new Error('Project not found.');
      markSaved(p);
      setProject(p);
      await setLastProjectId(p.id);
      setOpenList(null);
    });

  const onDelete = (s: ProjectSummary) => {
    if (!confirm(`Delete "${s.name}"? This cannot be undone.`)) return;
    void run('delete', async () => {
      // Drop any queued save of the open project, then delete on the save chain so an in-flight save can't resurrect it.
      if (s.id === useStudio.getState().project.id) markUnsaved();
      await runExclusive(() => deleteProject(s.id));
      setOpenList(await listProjects());
    });
  };

  const onExport = () =>
    run('export', async () => {
      const r = await exportMixdown(useStudio.getState().project);
      if (r.clipped) setError(`Mix peaks at +${(20 * Math.log10(r.peak)).toFixed(1)} dBFS and was clipped. Lower the master volume.`);
    });

  const onStems = () =>
    run('stems', async () => {
      setMenu(false);
      await exportTrackStems(useStudio.getState().project);
    });

  const onBackup = () =>
    run('backup', async () => {
      setMenu(false);
      const p = useStudio.getState().project;
      await saveProject(p).then(() => markSaved(p));
      const blob = await exportBackup(p);
      downloadBlob(blob, `${p.name.trim().replace(/[\\/:*?"<>|]+/g, '_') || 'project'}.aquila`);
    });

  const onImportFile = (file: File) =>
    run('import', async () => {
      setMenu(false);
      if (useStudio.getState().transport.isRecording || recorder.isRecording()) throw new Error('Stop recording first');
      await flushAutosave();
      const id = await importBackup(file);
      engine.stop();
      const p = await loadProject(id, { replaceRegistry: true });
      if (!p) throw new Error('Imported project could not be loaded.');
      markSaved(p);
      setProject(p);
      await setLastProjectId(p.id);
    });

  const dotTitle =
    status === 'error'
      ? `Save failed: ${message}`
      : status === 'saving'
        ? 'Saving…'
        : status === 'saved'
          ? `Saved${lastSavedAt ? ` at ${new Date(lastSavedAt).toLocaleTimeString()}` : ''}`
          : 'Not saved yet';

  return (
    <div className="projects" ref={popRef}>
      <span className={`pj-dot pj-${status}`} title={dotTitle} aria-label={dotTitle} />
      <input
        className="pj-name"
        type="text"
        value={name}
        aria-label="Project name"
        onChange={(e) => setName(e.target.value)}
        onBlur={commitName}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') {
            setName(project.name);
            (e.target as HTMLInputElement).blur();
          }
        }}
      />
      <button onClick={onNew} disabled={!!busy || isRecording} title="New project">New</button>
      <div className="pj-anchor">
        <button onClick={toggleOpen} disabled={(!!busy && !openList) || isRecording} aria-expanded={!!openList}>
          Open ▾
        </button>
        {openList && (
          <div className="pj-pop pj-list" role="dialog" aria-label="Saved projects">
            {openList.length === 0 && <div className="pj-empty">No saved projects yet.</div>}
            {openList.map((s) => (
              <div key={s.id} className={`pj-row${s.id === project.id ? ' current' : ''}`}>
                <button className="pj-open" onClick={() => onOpen(s.id)} disabled={!!busy}>
                  <span className="pj-row-name">{s.name}</span>
                  <span className="pj-row-date">{fmtDate(s.updatedAt)}</span>
                </button>
                <button className="pj-del" title="Delete project" onClick={() => onDelete(s)} disabled={!!busy}>✕</button>
              </div>
            ))}
          </div>
        )}
      </div>
      <button onClick={() => void run('save', saveNow)} disabled={!!busy || isRecording || restoring} title="Save now">
        {status === 'saving' ? 'Saving…' : 'Save'}
      </button>
      <button className="primary" onClick={onExport} disabled={!!busy || project.clips.length === 0} title="Export mixdown as WAV">
        {busy === 'export' ? 'Rendering…' : 'Export WAV'}
      </button>
      <div className="pj-anchor">
        <button onClick={() => { setOpenList(null); setMenu((m) => !m); }} disabled={!!busy} aria-expanded={menu} title="More">
          {busy === 'stems' ? 'Rendering…' : busy === 'backup' || busy === 'import' ? 'Working…' : '⋯'}
        </button>
        {menu && (
          <div className="pj-pop pj-menu" role="menu">
            <button role="menuitem" onClick={onStems} disabled={project.clips.length === 0}>Export stems (WAV per track)</button>
            <button role="menuitem" onClick={onBackup}>Backup project (.aquila)</button>
            <button
              role="menuitem"
              onClick={() => (isRecording ? setError('Stop recording first') : fileRef.current?.click())}
              disabled={isRecording}
              title={isRecording ? 'Stop recording first' : undefined}
            >
              Import backup…
            </button>
          </div>
        )}
      </div>
      <input
        ref={fileRef}
        type="file"
        accept=".aquila,application/octet-stream"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void onImportFile(f);
        }}
      />
      {(error || (status === 'error' && message)) && (
        <div className="pj-error" role="alert" title={error ?? message}>
          {error ?? message}
          {error && <button className="pj-x" onClick={() => setError(null)} aria-label="Dismiss">✕</button>}
        </div>
      )}
    </div>
  );
}
