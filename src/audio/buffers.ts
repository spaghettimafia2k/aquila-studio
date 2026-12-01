// In-memory registry of decoded audio. Clips reference entries by `audioId`.
// `source` keeps the original file (e.g. imported MP3) so storage can save it compactly.

export interface AudioEntry {
  buffer: AudioBuffer;
  /** Original encoded file, if the audio came from an import. Recordings have none. */
  source?: Blob;
}

const registry = new Map<string, AudioEntry>();
const listeners = new Set<() => void>();

export function registerBuffer(id: string, buffer: AudioBuffer, source?: Blob): void {
  registry.set(id, { buffer, source });
  listeners.forEach((l) => l());
}

export function getBuffer(id: string): AudioBuffer | undefined {
  return registry.get(id)?.buffer;
}

export function getEntry(id: string): AudioEntry | undefined {
  return registry.get(id);
}

export function allEntries(): [string, AudioEntry][] {
  return [...registry.entries()];
}

export function clearBuffers(): void {
  registry.clear();
  listeners.forEach((l) => l());
}

export function onBuffersChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
