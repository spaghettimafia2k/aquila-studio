// Shared FX controls (owned by agent B): parameter slider + auto-tune panel.
// Used by Mixer (inline FX editor) and PresetPicker (sidebar auto-tune section).
import { useId } from 'react';
import { NOTE_NAMES, type AutotuneSettings, type ScaleName, type Track } from '../types';
import { useStudio } from '../state/store';
import { AUTOTUNE_PRESETS, applyAutotunePreset, type AutotunePreset } from '../audio/autotune/presets';

export interface ParamDef {
  key: string;
  label: string;
  /** Display units (stored value × scale). */
  min: number;
  max: number;
  step: number;
  unit: string;
  /** Display = stored × scale (e.g. 1000 for s → ms, 100 for 0..1 → %). */
  scale?: number;
  /** Logarithmic slider (frequencies). */
  log?: boolean;
  /** Value shown with this many decimals (default from step). */
  digits?: number;
}

const LOG_STEPS = 1000;

function decimals(step: number): number {
  const s = String(step);
  const i = s.indexOf('.');
  return i < 0 ? 0 : s.length - i - 1;
}

export function formatParam(def: ParamDef, stored: number): string {
  const v = stored * (def.scale ?? 1);
  const d = def.digits ?? decimals(def.step);
  const txt = def.log && v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 1 : 2)}k` : v.toFixed(d);
  return `${def.min < 0 && v > 0 ? '+' : ''}${txt}${def.unit ? ` ${def.unit}` : ''}`;
}

interface ParamSliderProps {
  def: ParamDef;
  value: number;
  onChange: (stored: number) => void;
  disabled?: boolean;
}

export function ParamSlider({ def, value, onChange, disabled }: ParamSliderProps) {
  const id = useId();
  const scale = def.scale ?? 1;
  const display = value * scale;
  let pos: number;
  let min = def.min;
  let max = def.max;
  let step = def.step;
  if (def.log) {
    const lo = Math.log(def.min);
    const hi = Math.log(def.max);
    pos = Math.round(((Math.log(Math.max(def.min, display)) - lo) / (hi - lo)) * LOG_STEPS);
    min = 0;
    max = LOG_STEPS;
    step = 1;
  } else {
    pos = display;
  }
  const handle = (raw: number) => {
    let d = raw;
    if (def.log) {
      const lo = Math.log(def.min);
      const hi = Math.log(def.max);
      d = Math.exp(lo + (raw / LOG_STEPS) * (hi - lo));
      d = d >= 1000 ? Math.round(d / 10) * 10 : Math.round(d);
    }
    onChange(d / scale);
  };
  return (
    <div className={`fxc-param${disabled ? ' is-off' : ''}`}>
      <label htmlFor={id}>
        <span>{def.label}</span>
        <span className="fxc-val">{formatParam(def, value)}</span>
      </label>
      <input id={id} type="range" min={min} max={max} step={step} value={pos} onChange={(e) => handle(Number(e.target.value))} />
    </div>
  );
}

export const SCALE_LABELS: Record<ScaleName, string> = {
  major: 'Major',
  minor: 'Minor',
  chromatic: 'Chromatic',
  harmonicMinor: 'Harmonic minor',
  pentatonicMajor: 'Pentatonic major',
  pentatonicMinor: 'Pentatonic minor',
};

export const AUTOTUNE_PARAMS: ParamDef[] = [
  { key: 'retuneMs', label: 'Retune speed', min: 0, max: 200, step: 1, unit: 'ms' },
  { key: 'humanize', label: 'Humanize', min: 0, max: 100, step: 1, unit: '%', scale: 100 },
  { key: 'mix', label: 'Mix', min: 0, max: 100, step: 1, unit: '%', scale: 100 },
];

/** Auto-tune controls acting on one or more tracks; values shown from the first one. */
export function AutotuneControls({ tracks }: { tracks: Track[] }) {
  const updateFx = useStudio((s) => s.updateFx);
  const projectKey = useStudio((s) => s.project.key);
  const projectScale = useStudio((s) => s.project.scale);
  const first = tracks[0];
  if (!first) return <p className="fxc-hint">Select a vocal track to edit auto-tune.</p>;
  const at = first.fx.autotune;

  const patchAll = (patch: Partial<AutotuneSettings>) => {
    for (const t of tracks) updateFx(t.id, { autotune: patch });
  };
  const applyPreset = (id: AutotunePreset['id']) => {
    for (const t of tracks) updateFx(t.id, { autotune: applyAutotunePreset(t.fx.autotune, id) });
  };
  const key = at.followProject ? projectKey : at.key;
  const scale = at.followProject ? projectScale : at.scale;

  return (
    <div className="fxc-autotune">
      <div className="fxc-presets" role="group" aria-label="Auto-tune presets">
        {AUTOTUNE_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            className={at.presetId === p.id ? 'is-active' : ''}
            title={p.description}
            onClick={() => applyPreset(p.id)}
          >
            {p.name}
          </button>
        ))}
      </div>
      <div className="fxc-row">
        <label className="fxc-check">
          <input type="checkbox" checked={at.enabled} onChange={(e) => patchAll({ enabled: e.target.checked, presetId: e.target.checked ? 'custom' : 'off' })} />
          Enabled
        </label>
        <label className="fxc-check">
          <input type="checkbox" checked={at.followProject} onChange={(e) => patchAll({ followProject: e.target.checked })} />
          Follows project key
        </label>
      </div>
      <div className="fxc-row fxc-key">
        <span className="fxc-dim">Key</span>
        {at.followProject ? (
          <strong>
            {NOTE_NAMES[key]} {SCALE_LABELS[scale]}
          </strong>
        ) : (
          <>
            <select value={at.key} onChange={(e) => patchAll({ key: Number(e.target.value) })} aria-label="Auto-tune key">
              {NOTE_NAMES.map((n, i) => (
                <option key={n} value={i}>
                  {n}
                </option>
              ))}
            </select>
            <select value={at.scale} onChange={(e) => patchAll({ scale: e.target.value as ScaleName })} aria-label="Auto-tune scale">
              {(Object.keys(SCALE_LABELS) as ScaleName[]).map((s) => (
                <option key={s} value={s}>
                  {SCALE_LABELS[s]}
                </option>
              ))}
            </select>
          </>
        )}
      </div>
      {AUTOTUNE_PARAMS.map((def) => (
        <ParamSlider
          key={def.key}
          def={def}
          disabled={!at.enabled}
          value={(at as unknown as Record<string, number>)[def.key]}
          onChange={(v) => patchAll({ [def.key]: v, presetId: 'custom' })}
        />
      ))}
    </div>
  );
}
