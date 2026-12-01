// Menu tree for the click-wheel recorder. Screens are resolved from live state each render,
// so values/check marks are always current.
import type { Project, ScaleName } from '../types';
import { NOTE_NAMES } from '../types';
import { MIX_PRESETS, applyMixPreset } from '../audio/mixPresets';
import { applyUserPreset, saveCurrentAsPreset, usePresets } from '../audio/userPresets';
import { AUTOTUNE_PRESETS, applyAutotunePreset } from '../audio/autotune/presets';
import { youTubeSearchUrl } from '../ui/youtube';
import { studio } from '../state/store';
import { engine } from '../audio/engine';

export type ScreenRef = { id: string; arg?: string };

export interface Row {
  label: string;
  detail?: string;
  chevron?: boolean;
  checked?: boolean;
  disabled?: boolean;
  /** Visually emphasised (e.g. the "next step" guide row). */
  highlight?: boolean;
  open?: ScreenRef;
  action?: () => void | Promise<void>;
}

/** The single most useful next step for this project, shown at the top of the main menu. */
function nextStep(p: Project): Row {
  const beat = p.tracks.find((t) => t.kind === 'beat');
  const hasBeat = !!beat && p.clips.some((c) => c.trackId === beat.id);
  const hasTakes = p.clips.some((c) => c.trackId !== beat?.id);
  if (!hasBeat) return { label: '① Load a beat', detail: 'start', highlight: true, chevron: true, open: { id: 'beats' } };
  if (!hasTakes) return { label: '② Record vocals', detail: 'next', highlight: true, chevron: true, open: { id: 'record' } };
  if (!p.mixPresetId) return { label: '③ Pick a sound', detail: 'next', highlight: true, chevron: true, open: { id: 'mixPresets' } };
  return { label: '④ Export song', detail: 'next', highlight: true, chevron: true, open: { id: 'mix' } };
}

export type Screen =
  | { kind: 'list'; title: string; rows: Row[] }
  | {
      kind: 'value';
      title: string;
      value: number;
      min: number;
      max: number;
      step: number;
      format: (v: number) => string;
      set: (v: number) => void;
    }
  | { kind: 'now'; title: string }
  | { kind: 'record'; title: string };

/** Things the menus need from the device shell. */
export interface PodEnv {
  project: Project;
  projects: { id: string; name: string; updatedAt: number }[];
  inputs: MediaDeviceInfo[];
  inputId: string;
  monitor: boolean;
  clicker: boolean;
  toast: (msg: string) => void;
  importBeat: () => void;
  exportWav: () => Promise<void>;
  exportStems: () => Promise<void>;
  newProject: () => Promise<void>;
  openProject: (id: string) => Promise<void>;
  saveNow: () => Promise<void>;
  setInput: (id: string) => void;
  setMonitor: (on: boolean) => void;
  setClicker: (on: boolean) => void;
  goStudio: () => void;
  showTip: () => void;
}

const GENRES = ['Trap', 'Boom Bap', 'Drill', 'R&B', 'Afrobeat', 'Lo-fi', 'Pop', 'Reggaeton', 'Melodic', 'Jersey Club'];
const SCALES: { id: ScaleName; name: string }[] = [
  { id: 'major', name: 'Major' },
  { id: 'minor', name: 'Minor' },
  { id: 'harmonicMinor', name: 'Harmonic Minor' },
  { id: 'pentatonicMajor', name: 'Pentatonic Major' },
  { id: 'pentatonicMinor', name: 'Pentatonic Minor' },
  { id: 'chromatic', name: 'Chromatic' },
];

export const fmtLen = (s: number) => {
  const m = Math.floor(s / 60);
  const r = Math.floor(s % 60);
  return `${m}:${r.toString().padStart(2, '0')}`;
};
const pct = (v: number) => `${Math.round(v * 100)}%`;
const db = (v: number) => (v <= 0.0001 ? '-∞ dB' : `${(20 * Math.log10(v)).toFixed(1)} dB`);

const vocals = (p: Project) => p.tracks.filter((t) => t.kind === 'vocal');
const beatTrack = (p: Project) => p.tracks.find((t) => t.kind === 'beat');
/** Track the FX menu edits: armed vocal, else first vocal. */
function focusVocal(p: Project) {
  const armed = studio().transport.armedTrackId;
  return vocals(p).find((t) => t.id === armed) ?? vocals(p)[0];
}

function forAllVocals(fn: (id: string) => void) {
  for (const t of vocals(studio().project)) fn(t.id);
}

export function resolveScreen(ref: ScreenRef, env: PodEnv): Screen {
  const p = env.project;
  const s = studio();
  switch (ref.id) {
    case 'main':
      return {
        kind: 'list',
        title: 'Aquila',
        rows: [
          nextStep(p),
          { label: 'Now Playing', chevron: true, open: { id: 'now' } },
          { label: 'Record', chevron: true, open: { id: 'record' } },
          { label: 'Beats', chevron: true, open: { id: 'beats' } },
          { label: 'Takes', chevron: true, open: { id: 'takes' } },
          { label: 'Vocal FX', chevron: true, open: { id: 'fx' } },
          { label: 'Mix & Export', chevron: true, open: { id: 'mix' } },
          { label: 'Projects', chevron: true, open: { id: 'projects' } },
          { label: 'Settings', chevron: true, open: { id: 'settings' } },
          { label: 'How to Use', chevron: true, open: { id: 'help' } },
          { label: 'Studio Mode', detail: '⇄', action: env.goStudio },
        ],
      };

    case 'help':
      return {
        kind: 'list',
        title: 'How to Use',
        rows: [
          { label: 'Turn wheel = move / change', disabled: true },
          { label: 'Or tap a row on the screen', disabled: true },
          { label: 'Center button = OK', disabled: true },
          { label: 'MENU or ‹ = go back', disabled: true },
          { label: '▶❙❙ = play / pause', disabled: true },
          { label: '❙◀◀ ▶▶❙ = bar back / fwd', disabled: true },
          { label: 'On a number: ◀◀ ▶▶ = − / +', disabled: true },
          { label: 'Keys: ↑ ↓ Enter Esc Space R', disabled: true },
          { label: 'Use headphones to record', disabled: true },
          { label: 'Show welcome tip again', action: () => env.showTip() },
        ],
      };

    case 'now':
      return { kind: 'now', title: 'Now Playing' };
    case 'record':
      return { kind: 'record', title: 'Record' };

    case 'beats': {
      const bt = beatTrack(p);
      const clip = bt && p.clips.find((c) => c.trackId === bt.id);
      return {
        kind: 'list',
        title: 'Beats',
        rows: [
          { label: 'Import Beat File…', action: env.importBeat },
          { label: 'Find on YouTube', chevron: true, open: { id: 'genres' } },
          { label: 'Beat Volume', detail: bt ? db(bt.volume) : '—', chevron: true, open: { id: 'beatVol' }, disabled: !bt },
          { label: clip ? clip.name : 'No beat loaded', detail: clip ? fmtLen(clip.duration) : '', disabled: true },
        ],
      };
    }
    case 'genres':
      return {
        kind: 'list',
        title: 'Find Beats',
        rows: [
          ...GENRES.map((g) => ({
            label: g,
            detail: '↗',
            action: () => {
              window.open(youTubeSearchUrl(g, ''), '_blank', 'noopener,noreferrer');
              env.toast('Get the free download link, check the license');
            },
          })),
          { label: 'Use only beats you may use', disabled: true },
        ],
      };
    case 'beatVol': {
      const bt = beatTrack(p);
      return valueScreen('Beat Volume', bt?.volume ?? 0, 0, 1.5, 0.02, db, (v) => bt && s.updateTrack(bt.id, { volume: v }));
    }

    case 'takes': {
      const rows: Row[] = [];
      for (const t of vocals(p)) {
        for (const c of p.clips.filter((x) => x.trackId === t.id).sort((a, b) => a.start - b.start)) {
          rows.push({ label: c.name, detail: fmtLen(c.duration), chevron: true, open: { id: 'take', arg: c.id } });
        }
      }
      if (!rows.length) rows.push({ label: 'No takes yet', disabled: true }, { label: 'Record one', chevron: true, open: { id: 'record' } });
      return { kind: 'list', title: 'Takes', rows };
    }
    case 'take': {
      const c = p.clips.find((x) => x.id === ref.arg);
      if (!c) return { kind: 'list', title: 'Take', rows: [{ label: 'Take deleted', disabled: true }] };
      const t = p.tracks.find((x) => x.id === c.trackId);
      return {
        kind: 'list',
        title: c.name,
        rows: [
          {
            label: 'Play Take',
            action: async () => {
              await engine.play(c.start);
            },
          },
          { label: 'Take Volume', detail: db(c.gain), chevron: true, open: { id: 'takeGain', arg: c.id } },
          { label: 'Mute Track', checked: !!t?.mute, action: () => t && s.updateTrack(t.id, { mute: !t.mute }) },
          { label: 'Solo Track', checked: !!t?.solo, action: () => t && s.updateTrack(t.id, { solo: !t.solo }) },
          {
            label: 'Record Here Next',
            checked: s.transport.armedTrackId === c.trackId,
            action: () => {
              s.setTransport({ armedTrackId: c.trackId, position: c.start });
              env.toast(`${t?.name ?? 'Track'} armed`);
            },
          },
          {
            label: 'Delete Take',
            action: () => {
              s.removeClip(c.id);
              env.toast('Take deleted');
            },
          },
        ],
      };
    }
    case 'takeGain': {
      const c = p.clips.find((x) => x.id === ref.arg);
      return valueScreen('Take Volume', c?.gain ?? 1, 0, 2, 0.02, db, (v) => c && s.updateClip(c.id, { gain: v }));
    }

    case 'fx': {
      const v = focusVocal(p);
      const mp = MIX_PRESETS.find((m) => m.id === p.mixPresetId);
      const at = AUTOTUNE_PRESETS.find((a) => a.id === v?.fx.autotune.presetId);
      return {
        kind: 'list',
        title: 'Vocal FX',
        rows: [
          { label: 'Mix Preset', detail: mp?.name ?? 'None', chevron: true, open: { id: 'mixPresets' } },
          { label: 'My Presets', detail: String(usePresets.getState().presets.length), chevron: true, open: { id: 'myPresets' } },
          { label: 'Auto-Tune', detail: v?.fx.autotune.enabled ? (at?.name ?? 'Custom') : 'Off', chevron: true, open: { id: 'autotune' } },
          { label: 'Key', detail: NOTE_NAMES[p.key], chevron: true, open: { id: 'keys' } },
          { label: 'Scale', detail: SCALES.find((x) => x.id === p.scale)?.name, chevron: true, open: { id: 'scales' } },
          { label: 'Vocal Volume', detail: v ? db(v.volume) : '—', chevron: true, open: { id: 'vocalVol' }, disabled: !v },
          { label: 'Reverb', detail: v?.fx.reverb.enabled ? pct(v.fx.reverb.mix) : 'Off', chevron: true, open: { id: 'reverb' }, disabled: !v },
          { label: 'Echo', detail: v?.fx.delay.enabled ? pct(v.fx.delay.mix) : 'Off', chevron: true, open: { id: 'echo' }, disabled: !v },
        ],
      };
    }
    case 'mixPresets':
      return {
        kind: 'list',
        title: 'Mix Preset',
        rows: MIX_PRESETS.map((m) => ({
          label: m.name,
          checked: p.mixPresetId === m.id,
          action: () => {
            applyMixPreset(m.id);
            env.toast(`${m.name} applied`);
          },
        })),
      };
    case 'myPresets': {
      const { presets, activeId } = usePresets.getState();
      return {
        kind: 'list',
        title: 'My Presets',
        rows: [
          {
            label: 'Save Current Mix',
            disabled: p.tracks.length === 0,
            action: async () => {
              try {
                const saved = await saveCurrentAsPreset(`Mix ${new Date().toLocaleDateString()}`);
                env.toast(`Saved "${saved.name}"`);
              } catch (e) {
                env.toast(e instanceof Error ? e.message : 'Could not save preset');
              }
            },
          },
          ...presets.map((u) => ({
            label: `${u.starred ? '★ ' : ''}${u.name}`,
            checked: !p.mixPresetId && activeId === u.id,
            action: () => {
              applyUserPreset(u);
              env.toast(`${u.name} applied`);
            },
          })),
        ],
      };
    }
    case 'autotune': {
      const v = focusVocal(p);
      return {
        kind: 'list',
        title: 'Auto-Tune',
        rows: [
          ...AUTOTUNE_PRESETS.map((a) => ({
            label: a.name,
            checked: v?.fx.autotune.presetId === a.id,
            action: () => {
              forAllVocals((id) => {
                const t = studio().project.tracks.find((x) => x.id === id)!;
                studio().updateFx(id, { autotune: applyAutotunePreset(t.fx.autotune, a.id) });
              });
              env.toast(`${a.name} on all vocals`);
            },
          })),
          { label: 'Retune Speed', detail: v ? `${v.fx.autotune.retuneMs} ms` : '—', chevron: true, open: { id: 'retune' }, disabled: !v },
        ],
      };
    }
    case 'retune': {
      const v = focusVocal(p);
      return valueScreen('Retune Speed', v?.fx.autotune.retuneMs ?? 40, 0, 200, 2, (x) => `${x} ms`, (x) =>
        forAllVocals((id) => studio().updateFx(id, { autotune: { retuneMs: x, presetId: 'custom' } })),
      );
    }
    case 'keys':
      return {
        kind: 'list',
        title: 'Key',
        rows: NOTE_NAMES.map((n, i) => ({ label: n, checked: p.key === i, action: () => s.patchProject({ key: i }) })),
      };
    case 'scales':
      return {
        kind: 'list',
        title: 'Scale',
        rows: SCALES.map((x) => ({ label: x.name, checked: p.scale === x.id, action: () => s.patchProject({ scale: x.id }) })),
      };
    case 'vocalVol': {
      const v = focusVocal(p);
      return valueScreen('Vocal Volume', v?.volume ?? 1, 0, 1.5, 0.02, db, (x) => forAllVocals((id) => studio().updateTrack(id, { volume: x })));
    }
    case 'reverb': {
      const v = focusVocal(p);
      return valueScreen('Reverb', v?.fx.reverb.enabled ? v.fx.reverb.mix : 0, 0, 0.6, 0.01, (x) => (x === 0 ? 'Off' : pct(x)), (x) =>
        forAllVocals((id) => studio().updateFx(id, { reverb: { enabled: x > 0, mix: x } })),
      );
    }
    case 'echo': {
      const v = focusVocal(p);
      return valueScreen('Echo', v?.fx.delay.enabled ? v.fx.delay.mix : 0, 0, 0.6, 0.01, (x) => (x === 0 ? 'Off' : pct(x)), (x) =>
        forAllVocals((id) => studio().updateFx(id, { delay: { enabled: x > 0, mix: x } })),
      );
    }

    case 'mix':
      return {
        kind: 'list',
        title: 'Mix & Export',
        rows: [
          { label: 'Export WAV', action: env.exportWav, disabled: !p.clips.length },
          { label: 'Export Stems', action: env.exportStems, disabled: !p.clips.length },
          { label: 'Master Volume', detail: db(p.masterVolume), chevron: true, open: { id: 'masterVol' } },
          { label: 'Loop', checked: p.loop.enabled, action: () => s.patchProject({ loop: { ...p.loop, enabled: !p.loop.enabled } }) },
        ],
      };
    case 'masterVol':
      return valueScreen('Master Volume', p.masterVolume, 0, 1.2, 0.02, db, (x) => s.patchProject({ masterVolume: x }));

    case 'projects':
      return {
        kind: 'list',
        title: 'Projects',
        rows: [
          { label: p.name, detail: `${p.clips.length} clips`, disabled: true },
          { label: 'Save Now', action: env.saveNow },
          { label: 'Open…', chevron: true, open: { id: 'open' } },
          { label: 'New Project', action: env.newProject },
        ],
      };
    case 'open':
      return {
        kind: 'list',
        title: 'Open',
        rows: env.projects.length
          ? env.projects.map((x) => ({
              label: x.name,
              detail: new Date(x.updatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
              checked: x.id === p.id,
              action: () => env.openProject(x.id),
            }))
          : [{ label: 'No saved projects', disabled: true }],
      };

    case 'settings':
      return {
        kind: 'list',
        title: 'Settings',
        rows: [
          { label: 'Tempo', detail: `${p.bpm} BPM`, chevron: true, open: { id: 'bpm' } },
          { label: 'Metronome', checked: p.metronome, action: () => s.patchProject({ metronome: !p.metronome }) },
          { label: 'Count-In', detail: `${p.countInBars} bar${p.countInBars === 1 ? '' : 's'}`, chevron: true, open: { id: 'countIn' } },
          { label: 'Latency Fix', detail: `${p.latencyMs} ms`, chevron: true, open: { id: 'latency' } },
          { label: 'Monitor Thru FX', checked: env.monitor, action: () => env.setMonitor(!env.monitor) },
          { label: 'Microphone', chevron: true, open: { id: 'inputs' } },
          { label: 'Clicker', checked: env.clicker, action: () => env.setClicker(!env.clicker) },
        ],
      };
    case 'bpm':
      return valueScreen('Tempo', p.bpm, 40, 220, 1, (x) => `${x} BPM`, (x) => s.patchProject({ bpm: x }));
    case 'countIn':
      return valueScreen('Count-In', p.countInBars, 0, 2, 1, (x) => `${x} bar${x === 1 ? '' : 's'}`, (x) => s.patchProject({ countInBars: x }));
    case 'latency':
      return valueScreen('Latency Fix', p.latencyMs, -300, 300, 5, (x) => `${x} ms`, (x) => s.patchProject({ latencyMs: x }));
    case 'inputs':
      return {
        kind: 'list',
        title: 'Microphone',
        rows: env.inputs.length
          ? env.inputs.map((d, i) => ({
              label: d.label || `Mic ${i + 1}`,
              checked: (env.inputId || 'default') === (d.deviceId || 'default'),
              action: () => env.setInput(d.deviceId),
            }))
          : [{ label: 'Allow mic access first', disabled: true }],
      };
  }
  return { kind: 'list', title: 'Aquila', rows: [{ label: 'Unknown screen', disabled: true }] };
}

function valueScreen(
  title: string,
  value: number,
  min: number,
  max: number,
  step: number,
  format: (v: number) => string,
  set: (v: number) => void,
): Screen {
  return { kind: 'value', title, value, min, max, step, format, set };
}
