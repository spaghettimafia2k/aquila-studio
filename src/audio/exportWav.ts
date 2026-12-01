// WAV export (owned by agent D).
import type { Project } from '../types';
import { isAudible, renderMix } from './engine';

export type WavBitDepth = 16 | 24;

export interface ChannelSource {
  numberOfChannels: number;
  length: number;
  sampleRate: number;
  getChannelData(channel: number): Float32Array;
}

/** Encode to an interleaved PCM RIFF/WAVE Blob. Samples are clamped to [-1, 1]. */
export function encodeWav(buffer: AudioBuffer | ChannelSource, bitDepth: WavBitDepth = 16): Blob {
  return new Blob([encodeWavBytes(buffer, bitDepth)], { type: 'audio/wav' });
}

/** Raw WAV bytes (exposed for tests). */
export function encodeWavBytes(buffer: ChannelSource, bitDepth: WavBitDepth = 16): ArrayBuffer {
  const channels = buffer.numberOfChannels;
  const frames = buffer.length;
  const bytesPerSample = bitDepth / 8;
  const blockAlign = channels * bytesPerSample;
  const dataSize = frames * blockAlign;
  const out = new ArrayBuffer(44 + dataSize);
  const v = new DataView(out);
  const str = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i));
  };
  str(0, 'RIFF');
  v.setUint32(4, 36 + dataSize, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true); // fmt chunk size
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, channels, true);
  v.setUint32(24, buffer.sampleRate, true);
  v.setUint32(28, buffer.sampleRate * blockAlign, true);
  v.setUint16(32, blockAlign, true);
  v.setUint16(34, bitDepth, true);
  str(36, 'data');
  v.setUint32(40, dataSize, true);

  const data: Float32Array[] = [];
  for (let c = 0; c < channels; c++) data.push(buffer.getChannelData(c));
  let off = 44;
  if (bitDepth === 16) {
    for (let i = 0; i < frames; i++) {
      for (let c = 0; c < channels; c++) {
        let s = data[c][i];
        s = s > 1 ? 1 : s < -1 ? -1 : s || 0; // clamp, NaN -> 0
        v.setInt16(off, s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff), true);
        off += 2;
      }
    }
  } else {
    for (let i = 0; i < frames; i++) {
      for (let c = 0; c < channels; c++) {
        let s = data[c][i];
        s = s > 1 ? 1 : s < -1 ? -1 : s || 0;
        let n = s < 0 ? Math.round(s * 0x800000) : Math.round(s * 0x7fffff);
        if (n < 0) n += 0x1000000; // two's complement in 24 bits
        v.setUint8(off, n & 0xff);
        v.setUint8(off + 1, (n >> 8) & 0xff);
        v.setUint8(off + 2, (n >> 16) & 0xff);
        off += 3;
      }
    }
  }
  return out;
}

/** Peak absolute sample value across channels. */
export function peakLevel(buffer: ChannelSource): number {
  let peak = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c);
    for (let i = 0; i < d.length; i++) {
      const a = Math.abs(d[i]);
      if (a > peak) peak = a;
    }
  }
  return peak;
}

const safeName = (name: string) => (name.trim() || 'Untitled').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 120);

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export interface ExportResult {
  /** Peak level of the render before clamping (1.0 = 0 dBFS). */
  peak: number;
  clipped: boolean;
}

/** Render the full mix and download `<project name>.wav`. No auto-normalize; overs are clamped. */
export async function exportMixdown(project: Project, bitDepth: WavBitDepth = 16): Promise<ExportResult> {
  if (project.clips.length === 0) throw new Error('Nothing to export: the project has no clips.');
  const buffer = await renderMix(project);
  const peak = peakLevel(buffer);
  if (peak > 1) console.warn(`[aquila] mix peaks at ${(20 * Math.log10(peak)).toFixed(2)} dBFS; clamped`);
  downloadBlob(encodeWav(buffer, bitDepth), `${safeName(project.name)}.wav`);
  return { peak, clipped: peak > 1 };
}

/** Solo-render each audible track that has clips and download one WAV per track. */
export async function exportTrackStems(project: Project, bitDepth: WavBitDepth = 16): Promise<number> {
  const targets = project.tracks.filter(
    (t) => isAudible(t, project.tracks) && project.clips.some((c) => c.trackId === t.id),
  );
  if (targets.length === 0) throw new Error('Nothing to export: no audible tracks with clips.');
  let n = 0;
  for (const t of targets) {
    const solo: Project = {
      ...project,
      tracks: project.tracks.map((x) => ({ ...x, solo: x.id === t.id, mute: x.id !== t.id })),
    };
    const buffer = await renderMix(solo);
    downloadBlob(encodeWav(buffer, bitDepth), `${safeName(project.name)} - ${safeName(t.name)}.wav`);
    n++;
    await new Promise((r) => setTimeout(r, 300)); // let the browser process each download
  }
  return n;
}
