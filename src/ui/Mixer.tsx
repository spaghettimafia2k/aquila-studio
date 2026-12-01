// FL-style mixer (owned by agent B): one strip per track + master, FX slots with inline editor.
import { Fragment, useEffect, useRef, useState } from 'react';
import type { FxSettings, Track } from '../types';
import { useStudio, type FxPatch } from '../state/store';
import { engine } from '../audio/engine';
import { applyAutotunePreset } from '../audio/autotune/presets';
import { AutotuneControls, ParamSlider, type ParamDef } from './FxControls';
import './FxControls.css';
import './Mixer.css';

type SlotId = keyof FxSettings;

interface SlotDef {
  id: SlotId;
  label: string;
  title: string;
  params: ParamDef[];
}

const SLOTS: SlotDef[] = [
  {
    id: 'eq',
    label: 'EQ',
    title: 'Low cut + 3-band EQ',
    params: [
      { key: 'lowCutHz', label: 'Low cut', min: 10, max: 500, step: 1, unit: 'Hz', log: true },
      { key: 'lowDb', label: 'Low shelf (120 Hz)', min: -12, max: 12, step: 0.5, unit: 'dB' },
      { key: 'midDb', label: 'Mid gain', min: -12, max: 12, step: 0.5, unit: 'dB' },
      { key: 'midHz', label: 'Mid freq', min: 150, max: 8000, step: 1, unit: 'Hz', log: true },
      { key: 'highDb', label: 'High shelf (8 kHz)', min: -12, max: 12, step: 0.5, unit: 'dB' },
    ],
  },
  {
    id: 'comp',
    label: 'Comp',
    title: 'Compressor',
    params: [
      { key: 'thresholdDb', label: 'Threshold', min: -60, max: 0, step: 0.5, unit: 'dB' },
      { key: 'ratio', label: 'Ratio', min: 1, max: 20, step: 0.1, unit: ':1' },
      { key: 'attack', label: 'Attack', min: 0.5, max: 100, step: 0.5, unit: 'ms', scale: 1000 },
      { key: 'release', label: 'Release', min: 10, max: 1000, step: 5, unit: 'ms', scale: 1000 },
      { key: 'makeupDb', label: 'Makeup', min: 0, max: 24, step: 0.5, unit: 'dB' },
    ],
  },
  {
    id: 'deesser',
    label: 'De-ess',
    title: 'De-esser (5–9 kHz)',
    params: [{ key: 'amount', label: 'Amount', min: 0, max: 100, step: 1, unit: '%', scale: 100 }],
  },
  {
    id: 'saturation',
    label: 'Saturation',
    title: 'Tape-style saturation',
    params: [{ key: 'drive', label: 'Drive', min: 0, max: 100, step: 1, unit: '%', scale: 100 }],
  },
  {
    id: 'delay',
    label: 'Delay',
    title: 'Feedback delay (send)',
    params: [
      { key: 'time', label: 'Time', min: 10, max: 2000, step: 1, unit: 'ms', scale: 1000 },
      { key: 'feedback', label: 'Feedback', min: 0, max: 90, step: 1, unit: '%', scale: 100 },
      { key: 'mix', label: 'Send', min: 0, max: 100, step: 1, unit: '%', scale: 100 },
    ],
  },
  {
    id: 'reverb',
    label: 'Reverb',
    title: 'Reverb (send)',
    params: [
      { key: 'decay', label: 'Decay', min: 0.2, max: 8, step: 0.1, unit: 's' },
      { key: 'mix', label: 'Send', min: 0, max: 100, step: 1, unit: '%', scale: 100 },
    ],
  },
  { id: 'autotune', label: 'Auto-tune', title: 'Pitch correction', params: [] },
];

const DELAY_SYNC: { label: string; beats: number }[] = [
  { label: '1/16', beats: 0.25 },
  { label: '1/8', beats: 0.5 },
  { label: '1/8.', beats: 0.75 },
  { label: '1/4', beats: 1 },
];

const slotsFor = (t: Track) => (t.kind === 'vocal' ? SLOTS : SLOTS.filter((s) => s.id !== 'autotune'));

const gainToDb = (g: number) => (g <= 0.00001 ? -Infinity : 20 * Math.log10(g));
const fmtDb = (g: number) => {
  const db = gainToDb(g);
  return Number.isFinite(db) ? `${db > 0 ? '+' : ''}${db.toFixed(1)} dB` : '-∞ dB';
};
const fmtPan = (p: number) => (Math.abs(p) < 0.01 ? 'C' : p < 0 ? `L${Math.round(-p * 100)}` : `R${Math.round(p * 100)}`);

// ---------- meter ----------

const METER_MIN_DB = -60;
const METER_MAX_DB = 6;

const dbNorm = (db: number): number =>
  (Math.min(METER_MAX_DB, Math.max(METER_MIN_DB, db)) - METER_MIN_DB) / (METER_MAX_DB - METER_MIN_DB);
const dbToY = (db: number, h: number): number => h - dbNorm(db) * h;

function PeakMeter({ getAnalyser }: { getAnalyser: () => AnalyserNode | undefined }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const getRef = useRef(getAnalyser);
  getRef.current = getAnalyser;

  useEffect(() => {
    const canvas = ref.current;
    const g = canvas?.getContext('2d');
    if (!canvas || !g) return;
    let raf = 0;
    let buf = new Float32Array(0);
    let level = METER_MIN_DB;
    let hold = METER_MIN_DB;
    let holdAt = 0;
    let lastDrawn = '';

    const draw = () => {
      raf = requestAnimationFrame(draw);
      const dpr = window.devicePixelRatio || 1;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (w === 0 || h === 0) return;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        lastDrawn = '';
      }

      // the graph may not exist yet (before first play) or be rebuilt — look it up every frame
      const an = getRef.current();
      let peakDb = METER_MIN_DB;
      if (an) {
        if (buf.length !== an.fftSize) buf = new Float32Array(an.fftSize);
        an.getFloatTimeDomainData(buf);
        let peak = 0;
        for (let i = 0; i < buf.length; i++) {
          const a = Math.abs(buf[i]);
          if (a > peak) peak = a;
        }
        peakDb = peak > 0 ? 20 * Math.log10(peak) : METER_MIN_DB;
      }
      const now = performance.now();
      level = peakDb > level ? peakDb : Math.max(peakDb, level - 1.2); // ~70 dB/s fall
      if (peakDb >= hold) {
        hold = peakDb;
        holdAt = now;
      } else if (now - holdAt > 1200) {
        hold = Math.max(level, hold - 1.5);
      }

      const sig = `${level.toFixed(1)}|${hold.toFixed(1)}|${canvas.width}`;
      if (sig === lastDrawn) return;
      lastDrawn = sig;

      const W = canvas.width;
      const H = canvas.height;
      g.clearRect(0, 0, W, H);
      g.fillStyle = 'rgba(255,255,255,0.05)';
      g.fillRect(0, 0, W, H);
      const y = dbToY(level, H);
      if (level > METER_MIN_DB) {
        const grad = g.createLinearGradient(0, H, 0, 0);
        grad.addColorStop(0, '#2f9e3a');
        grad.addColorStop(dbNorm(-12), '#4fae3c');
        grad.addColorStop(dbNorm(-4), '#ffd21f');
        grad.addColorStop(dbNorm(-0.5), '#ff9a1f');
        grad.addColorStop(dbNorm(0), '#ff4b1f');
        grad.addColorStop(1, '#ff4b1f');
        g.fillStyle = grad;
        g.fillRect(0, y, W, H - y);
      }
      if (hold > METER_MIN_DB + 1) {
        const hy = dbToY(hold, H);
        g.fillStyle = hold >= 0 ? '#ff4b1f' : '#e7e9ee';
        g.fillRect(0, Math.max(0, hy - dpr), W, 2 * dpr);
      }
      // 0 dB tick
      g.fillStyle = 'rgba(255,255,255,0.35)';
      g.fillRect(0, dbToY(0, H), W, dpr);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  return <canvas ref={ref} className="mx-meter" aria-hidden="true" />;
}

// ---------- fader / pan ----------

function Fader({ value, onChange, label }: { value: number; onChange: (v: number) => void; label: string }) {
  return (
    <input
      className="mx-fader"
      type="range"
      min={0}
      max={1.5}
      step={0.005}
      value={value}
      aria-label={label}
      title={`${fmtDb(value)} — double-click for 0 dB`}
      onChange={(e) => onChange(Number(e.target.value))}
      onDoubleClick={() => onChange(1)}
    />
  );
}

// ---------- FX editor ----------

function FxEditor({ track, slot, onClose }: { track: Track; slot: SlotId; onClose: () => void }) {
  const updateFx = useStudio((s) => s.updateFx);
  const bpm = useStudio((s) => s.project.bpm);
  const def = SLOTS.find((s) => s.id === slot);
  if (!def) return null;
  const section = track.fx[slot];
  const values = section as unknown as Record<string, number>;
  const patch = (p: Record<string, number | boolean>) => updateFx(track.id, { [slot]: p } as FxPatch);

  return (
    <div className="mx-editor" style={{ ['--track-color' as string]: track.color }}>
      <div className="mx-editor-head">
        <div>
          <div className="mx-editor-title">{def.title}</div>
          <div className="mx-editor-sub">{track.name}</div>
        </div>
        <button type="button" className="mx-close" onClick={onClose} aria-label="Close editor">
          ×
        </button>
      </div>
      {slot === 'autotune' ? (
        <AutotuneControls tracks={[track]} />
      ) : (
        <>
          <label className="fxc-check">
            <input type="checkbox" checked={section.enabled} onChange={(e) => patch({ enabled: e.target.checked })} />
            Enabled
          </label>
          {def.params.map((p) => (
            <ParamSlider key={p.key} def={p} value={values[p.key]} disabled={!section.enabled} onChange={(v) => patch({ [p.key]: v })} />
          ))}
          {slot === 'delay' && (
            <div className="fxc-presets mx-sync" role="group" aria-label="Tempo sync">
              {DELAY_SYNC.map((d) => (
                <button key={d.label} type="button" title={`${d.label} note at ${bpm} BPM`} onClick={() => patch({ time: Math.min(2, (d.beats * 60) / bpm) })}>
                  {d.label}
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ---------- strips ----------

interface StripProps {
  track: Track;
  selected: boolean;
  openSlot: SlotId | null;
  onOpenSlot: (slot: SlotId) => void;
}

function TrackStrip({ track, selected, openSlot, onOpenSlot }: StripProps) {
  const updateTrack = useStudio((s) => s.updateTrack);
  const updateFx = useStudio((s) => s.updateFx);
  const select = useStudio((s) => s.select);

  const toggleSlot = (slot: SlotId) => {
    if (slot === 'autotune') {
      const at = track.fx.autotune;
      updateFx(track.id, {
        autotune: at.enabled ? { enabled: false, presetId: 'off' } : at.presetId === 'off' ? applyAutotunePreset(at, 'natural') : { enabled: true },
      });
    } else {
      updateFx(track.id, { [slot]: { enabled: !track.fx[slot].enabled } } as FxPatch);
    }
  };

  return (
    <div
      className={`mx-strip${selected ? ' is-selected' : ''}`}
      style={{ ['--track-color' as string]: track.color }}
      onMouseDown={() => !selected && select({ trackId: track.id })}
    >
      <div className="mx-name" title={track.name}>
        {track.name}
      </div>
      <ul className="mx-slots">
        {slotsFor(track).map((s) => {
          const on = track.fx[s.id].enabled;
          return (
            <li key={s.id} className={`${on ? 'is-on' : ''}${openSlot === s.id ? ' is-open' : ''}`}>
              <button
                type="button"
                className="mx-led"
                aria-pressed={on}
                aria-label={`${s.label} ${on ? 'on' : 'off'}`}
                title={on ? 'Bypass' : 'Enable'}
                onClick={() => toggleSlot(s.id)}
              />
              <button type="button" className="mx-slot-name" title={s.title} onClick={() => onOpenSlot(s.id)}>
                {s.label}
              </button>
            </li>
          );
        })}
      </ul>
      <div className="mx-fader-row">
        <PeakMeter getAnalyser={() => engine.getTrackAnalyser(track.id)} />
        <Fader value={track.volume} label={`${track.name} volume`} onChange={(v) => updateTrack(track.id, { volume: v })} />
      </div>
      <div className="mx-readout">{fmtDb(track.volume)}</div>
      <div className="mx-pan">
        <input
          type="range"
          min={-1}
          max={1}
          step={0.01}
          value={track.pan}
          aria-label={`${track.name} pan`}
          title="Pan — double-click to center"
          onChange={(e) => updateTrack(track.id, { pan: Number(e.target.value) })}
          onDoubleClick={() => updateTrack(track.id, { pan: 0 })}
        />
        <span className="mx-pan-val">{fmtPan(track.pan)}</span>
      </div>
      <div className="mx-ms">
        <button type="button" className={`mx-mute${track.mute ? ' is-on' : ''}`} aria-pressed={track.mute} onClick={() => updateTrack(track.id, { mute: !track.mute })}>
          M
        </button>
        <button type="button" className={`mx-solo${track.solo ? ' is-on' : ''}`} aria-pressed={track.solo} onClick={() => updateTrack(track.id, { solo: !track.solo })}>
          S
        </button>
      </div>
    </div>
  );
}

function MasterStrip() {
  const master = useStudio((s) => s.project.masterVolume);
  const patchProject = useStudio((s) => s.patchProject);
  return (
    <div className="mx-strip mx-master">
      <div className="mx-name">Master</div>
      <div className="mx-master-note">Limiter −1 dB</div>
      <div className="mx-fader-row">
        <PeakMeter getAnalyser={() => engine.getMasterAnalyser()} />
        <Fader value={master} label="Master volume" onChange={(v) => patchProject({ masterVolume: v })} />
      </div>
      <div className="mx-readout">{fmtDb(master)}</div>
    </div>
  );
}

export function Mixer() {
  const tracks = useStudio((s) => s.project.tracks);
  const selectedTrackId = useStudio((s) => s.selectedTrackId);
  const [editor, setEditor] = useState<{ trackId: string; slot: SlotId } | null>(null);

  const editTrack = editor ? tracks.find((t) => t.id === editor.trackId) : undefined;

  return (
    <div className="mx" aria-label="Mixer">
      {tracks.map((t) => (
        <Fragment key={t.id}>
          <TrackStrip
            track={t}
            selected={t.id === selectedTrackId}
            openSlot={editor?.trackId === t.id ? editor.slot : null}
            onOpenSlot={(slot) => setEditor(editor && editor.trackId === t.id && editor.slot === slot ? null : { trackId: t.id, slot })}
          />
          {editTrack && editor && editTrack.id === t.id && <FxEditor track={editTrack} slot={editor.slot} onClose={() => setEditor(null)} />}
        </Fragment>
      ))}
      <MasterStrip />
    </div>
  );
}
