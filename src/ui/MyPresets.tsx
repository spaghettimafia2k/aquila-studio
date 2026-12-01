// "My presets": save the current mix as a favorite, apply / star / rename / delete, export & import .json.
import { useEffect, useRef, useState } from 'react';
import { useStudio } from '../state/store';
import { downloadBlob } from '../audio/exportWav';
import {
  MAX_PRESET_NAME,
  applyUserPreset,
  exportPresetsFile,
  importPresetsFile,
  loadUserPresets,
  removeUserPreset,
  renameUserPreset,
  saveCurrentAsPreset,
  toggleStarUserPreset,
  usePresets,
} from '../audio/userPresets';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function MyPresets() {
  const presets = usePresets((s) => s.presets);
  const loaded = usePresets((s) => s.loaded);
  const activeId = usePresets((s) => s.activeId);
  const builtinActive = useStudio((s) => s.project.mixPresetId);
  const hasTracks = useStudio((s) => s.project.tracks.length > 0);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null);
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    loadUserPresets().catch((e) => setMsg({ text: errText(e), error: true }));
  }, []);

  const run = async (fn: () => Promise<string | void>) => {
    setBusy(true);
    setMsg(null);
    try {
      const ok = await fn();
      if (ok) setMsg({ text: ok, error: false });
    } catch (e) {
      setMsg({ text: errText(e), error: true });
    } finally {
      setBusy(false);
    }
  };

  const onSave = () =>
    run(async () => {
      const p = await saveCurrentAsPreset(name);
      setName('');
      return `Saved "${p.name}"`;
    });

  const commitRename = () => {
    if (!editing) return;
    const { id, name: n } = editing;
    setEditing(null);
    void run(() => renameUserPreset(id, n));
  };

  return (
    <div className="mp">
      <div className="mp-head">
        <h3>My presets</h3>
        <div className="mp-file">
          <button type="button" disabled={busy || !presets.length} title="Download all your presets as a .json file"
            onClick={() => downloadBlob(exportPresetsFile(), 'aquila-presets.json')}>Export</button>
          <button type="button" disabled={busy} title="Add presets from a .json file" onClick={() => fileRef.current?.click()}>Import</button>
          <input ref={fileRef} type="file" accept=".json,application/json" hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void run(async () => `Imported ${await importPresetsFile(f)} preset(s)`);
            }} />
        </div>
      </div>

      <form className="mp-save" onSubmit={(e) => { e.preventDefault(); void onSave(); }}>
        <input type="text" value={name} maxLength={MAX_PRESET_NAME} placeholder="Preset name"
          aria-label="New preset name" onChange={(e) => setName(e.target.value)} />
        <button type="submit" disabled={busy || !hasTracks} title="Save the current vocal and beat settings">★ Save current</button>
      </form>

      {msg && <p className={`mp-msg${msg.error ? ' is-error' : ''}`} role={msg.error ? 'alert' : 'status'}>{msg.text}</p>}

      {loaded && presets.length === 0 && <p className="pp-note">Mix your track, then save it here to use it again in one click.</p>}

      <ul className="mp-list">
        {presets.map((p) => {
          const active = !builtinActive && activeId === p.id;
          const parts = [p.vocal && 'vocal', p.beat && 'beat'].filter(Boolean).join(' + ');
          return (
            <li key={p.id} className={`mp-row${active ? ' is-active' : ''}`}>
              <button type="button" className={`mp-star${p.starred ? ' on' : ''}`} aria-pressed={p.starred}
                title={p.starred ? 'Unstar' : 'Star (keeps it on top)'} disabled={busy}
                onClick={() => void run(() => toggleStarUserPreset(p.id))}>{p.starred ? '★' : '☆'}</button>
              {editing?.id === p.id ? (
                <input className="mp-rename" autoFocus value={editing.name} maxLength={MAX_PRESET_NAME} aria-label="Preset name"
                  onChange={(e) => setEditing({ id: p.id, name: e.target.value })}
                  onBlur={commitRename}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitRename();
                    if (e.key === 'Escape') setEditing(null);
                  }} />
              ) : (
                <button type="button" className="mp-apply" disabled={busy || !hasTracks} aria-pressed={active}
                  title={`Apply to all tracks (${parts})`} onClick={() => applyUserPreset(p)}
                  onDoubleClick={() => setEditing({ id: p.id, name: p.name })}>
                  <span className="mp-name">{p.name}</span>
                  <span className="mp-parts">{parts}</span>
                </button>
              )}
              <button type="button" className="mp-icon" title="Rename" disabled={busy}
                onClick={() => setEditing({ id: p.id, name: p.name })}>✎</button>
              <button type="button" className="mp-icon mp-del" title="Delete preset" disabled={busy}
                onClick={() => { if (confirm(`Delete preset "${p.name}"?`)) void run(() => removeUserPreset(p.id)); }}>✕</button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
