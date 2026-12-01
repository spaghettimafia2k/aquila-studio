// Sidebar presets (owned by agent B): record-type mix presets + auto-tune section.
import { useState } from 'react';
import { useStudio } from '../state/store';
import { MIX_PRESETS, applyMixPreset } from '../audio/mixPresets';
import { AutotuneControls } from './FxControls';
import { MyPresets } from './MyPresets';
import './FxControls.css';
import './PresetPicker.css';

export function PresetPicker() {
  const activeId = useStudio((s) => s.project.mixPresetId);
  const tracks = useStudio((s) => s.project.tracks);
  const selectedId = useStudio((s) => s.selectedTrackId);
  const [allVocals, setAllVocals] = useState(false);

  const vocals = tracks.filter((t) => t.kind === 'vocal');
  const selected = vocals.find((t) => t.id === selectedId);
  const targets = allVocals ? vocals : selected ? [selected] : [];

  return (
    <div className="pp">
      <div className="pp-grid" role="list">
        {MIX_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            role="listitem"
            className={`pp-card${activeId === p.id ? ' is-active' : ''}`}
            title={p.description}
            aria-pressed={activeId === p.id}
            onClick={() => applyMixPreset(p.id)}
          >
            <span className="pp-card-name">{p.name}</span>
            <span className="pp-card-desc">{p.description}</span>
          </button>
        ))}
      </div>
      <p className="pp-note">Applies to all vocal tracks and balances the beat.</p>

      <MyPresets />

      <div className="pp-at">
        <div className="pp-at-head">
          <h3>Auto-tune</h3>
          <label className="fxc-check">
            <input type="checkbox" checked={allVocals} onChange={(e) => setAllVocals(e.target.checked)} />
            All vocals
          </label>
        </div>
        <div className="pp-target">
          {allVocals ? `${vocals.length} vocal track${vocals.length === 1 ? '' : 's'}` : selected ? selected.name : 'No vocal track selected'}
        </div>
        <AutotuneControls tracks={targets} />
      </div>
    </div>
  );
}
