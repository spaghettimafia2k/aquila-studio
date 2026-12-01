// CONTRACT (owned by agent C). Keep these ids stable — mix presets (agent B) refer to them.
import type { AutotuneSettings } from '../../types';

export interface AutotunePreset {
  id: 'off' | 'natural' | 'light' | 'hard' | 'melodic-trap';
  name: string;
  description: string;
  settings: Omit<AutotuneSettings, 'key' | 'scale' | 'followProject' | 'presetId'>;
}

export const AUTOTUNE_PRESETS: AutotunePreset[] = [
  { id: 'off', name: 'Off', description: 'No pitch correction.', settings: { enabled: false, retuneMs: 40, humanize: 0.2, mix: 1 } },
  { id: 'natural', name: 'Natural', description: 'Slow, transparent correction that keeps vibrato and expression.', settings: { enabled: true, retuneMs: 90, humanize: 0.6, mix: 1 } },
  { id: 'light', name: 'Light', description: 'Audible polish on held notes, still human.', settings: { enabled: true, retuneMs: 40, humanize: 0.3, mix: 1 } },
  { id: 'hard', name: 'Hard Tune', description: 'Instant snap between notes — the robotic T-Pain effect.', settings: { enabled: true, retuneMs: 0, humanize: 0, mix: 1 } },
  { id: 'melodic-trap', name: 'Melodic Trap', description: 'Very fast snap with a hint of glide between notes.', settings: { enabled: true, retuneMs: 12, humanize: 0.1, mix: 1 } },
];

export function applyAutotunePreset(current: AutotuneSettings, id: AutotunePreset['id']): AutotuneSettings {
  const p = AUTOTUNE_PRESETS.find((x) => x.id === id) ?? AUTOTUNE_PRESETS[0];
  return { ...current, ...p.settings, presetId: p.id };
}
