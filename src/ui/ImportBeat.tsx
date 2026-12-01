import { useRef, useState, type DragEvent } from 'react';
import { useStudio, studio } from '../state/store';
import { engine } from '../audio/engine';
import { registerBuffer } from '../audio/buffers';
import { uid } from '../defaults';
import './ImportBeat.css';

const ACCEPT = '.mp3,.wav,.wave,.ogg,.m4a,.flac,audio/mpeg,audio/wav,audio/x-wav';

export async function importBeatFile(file: File): Promise<void> {
  const ctx = engine.getContext();
  const data = await file.arrayBuffer();
  const buffer = await ctx.decodeAudioData(data);
  const audioId = uid();
  registerBuffer(audioId, buffer, file);
  const s = studio();
  const beat = s.project.tracks.find((t) => t.kind === 'beat') ?? s.addTrack('beat');
  // One beat per beat track: replace what was there.
  for (const c of studio().project.clips.filter((c) => c.trackId === beat.id)) studio().removeClip(c.id);
  studio().addClip({
    id: uid(),
    trackId: beat.id,
    audioId,
    name: file.name.replace(/\.[^.]+$/, ''),
    start: 0,
    offset: 0,
    duration: buffer.duration,
    gain: 1,
  });
}

export function ImportBeat() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const beatName = useStudio((s) => {
    const beat = s.project.tracks.find((t) => t.kind === 'beat');
    return beat ? s.project.clips.find((c) => c.trackId === beat.id)?.name ?? null : null;
  });

  const handle = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      await importBeatFile(file);
    } catch (err) {
      setError(`Could not decode "${file.name}". Use an MP3 or WAV file.`);
      console.error(err);
    } finally {
      setBusy(false);
    }
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    void handle(e.dataTransfer.files[0]);
  };

  return (
    <div
      className={`import-beat${over ? ' over' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
    >
      <button className="primary" disabled={busy} onClick={() => inputRef.current?.click()}>
        {busy ? 'Loading…' : beatName ? 'Replace beat' : 'Import beat'}
      </button>
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT}
        hidden
        onChange={(e) => {
          void handle(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      <div className="import-beat-info">
        {error ? (
          <span className="import-beat-error">{error}</span>
        ) : beatName ? (
          <span className="import-beat-name" title={beatName}>
            ♫ {beatName}
          </span>
        ) : (
          <span className="import-beat-hint">Drop an MP3 or WAV beat here</span>
        )}
        <small>Download beats only from producers who allow free use; check the license.</small>
      </div>
    </div>
  );
}
