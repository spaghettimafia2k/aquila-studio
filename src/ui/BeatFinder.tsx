import { useEffect, useState } from 'react';
import { parseYouTubeId, youTubeEmbedUrl, youTubeSearchUrl, youTubeWatchUrl } from './youtube';
import './BeatFinder.css';

const GENRES = [
  'Trap', 'Boom Bap', 'Drill', 'R&B', 'Afrobeat',
  'Lo-fi', 'Pop', 'Reggaeton', 'Melodic', 'Jersey Club',
] as const;

const STORAGE_KEY = 'aquila.savedBeats.v1';

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const MAX_TEXT = 200;
const cap = (v: unknown, fallback: string): string => (typeof v === 'string' ? v : fallback).slice(0, MAX_TEXT);

interface SavedBeat {
  id: string;
  start?: number;
  title: string;
  bpm: string;
  key: string;
  addedAt: number;
}

function loadSaved(): SavedBeat[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const data: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(data)) return [];
    return data
      .filter(
        (b): b is SavedBeat =>
          !!b && typeof b === 'object' && typeof (b as SavedBeat).id === 'string' && VIDEO_ID.test((b as SavedBeat).id),
      )
      .map((b) => ({
        id: b.id,
        start: typeof b.start === 'number' && Number.isFinite(b.start) && b.start > 0 ? b.start : undefined,
        title: cap(b.title, b.id),
        bpm: cap(b.bpm, ''),
        key: cap(b.key, ''),
        addedAt: typeof b.addedAt === 'number' && Number.isFinite(b.addedAt) ? b.addedAt : Date.now(),
      }));
  } catch {
    return [];
  }
}

function storeSaved(list: SavedBeat[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    /* storage full / blocked — keep in memory only */
  }
}

export function BeatFinder() {
  const [genre, setGenre] = useState<string>('Trap');
  const [extra, setExtra] = useState('');
  const [link, setLink] = useState('');
  const [preview, setPreview] = useState<{ id: string; start?: number } | null>(null);
  const [saved, setSaved] = useState<SavedBeat[]>(loadSaved);

  useEffect(() => storeSaved(saved), [saved]);

  const parsed = link.trim() ? parseYouTubeId(link) : null;
  const linkError = link.trim() !== '' && !parsed;

  function search(g: string = genre) {
    window.open(youTubeSearchUrl(g, extra), '_blank', 'noopener,noreferrer');
  }

  function showLink() {
    if (parsed) setPreview(parsed);
  }

  function saveCurrent() {
    if (!preview) return;
    setSaved((list) =>
      list.some((b) => b.id === preview.id)
        ? list
        : [{ id: preview.id, start: preview.start, title: preview.id, bpm: '', key: '', addedAt: Date.now() }, ...list],
    );
  }

  function update(id: string, patch: Partial<SavedBeat>) {
    setSaved((list) => list.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  }

  function remove(id: string) {
    setSaved((list) => list.filter((b) => b.id !== id));
    if (preview?.id === id) setPreview(null);
  }

  const isSaved = !!preview && saved.some((b) => b.id === preview.id);

  return (
    <div className="bf">
      <div className="bf-chips" role="group" aria-label="Genre">
        {GENRES.map((g) => (
          <button
            key={g}
            type="button"
            className={'bf-chip' + (g === genre ? ' active' : '')}
            aria-pressed={g === genre}
            onClick={() => setGenre(g)}
            onDoubleClick={() => search(g)}
            title="Click to select, double-click to search"
          >
            {g}
          </button>
        ))}
      </div>
      <form
        className="bf-row"
        onSubmit={(e) => {
          e.preventDefault();
          search();
        }}
      >
        <input
          type="text"
          placeholder="Mood / BPM (optional), e.g. dark 140"
          value={extra}
          onChange={(e) => setExtra(e.target.value)}
          aria-label="Mood or BPM"
        />
        <button type="submit" className="primary" title={`Search YouTube for free ${genre} type beats`}>
          Search
        </button>
      </form>

      <form
        className="bf-row"
        onSubmit={(e) => {
          e.preventDefault();
          showLink();
        }}
      >
        <input
          type="text"
          placeholder="Paste a YouTube link"
          value={link}
          onChange={(e) => setLink(e.target.value)}
          aria-label="YouTube link"
          aria-invalid={linkError}
          className={linkError ? 'bf-bad' : undefined}
        />
        <button type="submit" disabled={!parsed}>Preview</button>
      </form>
      {linkError && <div className="bf-err">Not a recognised YouTube video link.</div>}

      {preview && (
        <div className="bf-preview">
          <div className="bf-video">
            <iframe
              key={preview.id + (preview.start ?? '')}
              src={youTubeEmbedUrl(preview.id, preview.start)}
              title="YouTube beat preview"
              allow="encrypted-media; picture-in-picture; fullscreen"
              allowFullScreen
              sandbox="allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox"
              referrerPolicy="strict-origin-when-cross-origin"
            />
          </div>
          <div className="bf-row bf-actions">
            <a href={youTubeWatchUrl(preview.id, preview.start)} target="_blank" rel="noopener noreferrer">
              Open on YouTube ↗
            </a>
            <span className="bf-spacer" />
            <button type="button" onClick={saveCurrent} disabled={isSaved}>
              {isSaved ? 'Saved' : 'Save'}
            </button>
            <button type="button" onClick={() => setPreview(null)} aria-label="Close preview">✕</button>
          </div>
        </div>
      )}

      <p className="bf-note">
        Aquila can't take audio from YouTube. Get the beat file from the producer's free-download link
        (usually in the video description), check the license (many are "free for non-profit — credit
        the producer"), then use <b>Import Beat</b>.
      </p>

      <div className="bf-saved">
        <div className="bf-saved-head">Saved beats {saved.length > 0 && `(${saved.length})`}</div>
        {saved.length === 0 && <div className="bf-empty">Preview a link and press Save to keep it here.</div>}
        <ul>
          {saved.map((b) => (
            <li key={b.id} className={preview?.id === b.id ? 'active' : undefined}>
              <div className="bf-row">
                <input
                  type="text"
                  className="bf-title"
                  value={b.title}
                  maxLength={MAX_TEXT}
                  onChange={(e) => update(b.id, { title: e.target.value })}
                  onBlur={(e) => {
                    if (!e.target.value.trim()) update(b.id, { title: b.id });
                  }}
                  aria-label="Beat title"
                />
                <button type="button" onClick={() => setPreview({ id: b.id, start: b.start })} title="Preview">
                  ▶
                </button>
                <button type="button" onClick={() => remove(b.id)} title="Remove" aria-label={`Remove ${b.title}`}>
                  ✕
                </button>
              </div>
              <div className="bf-row bf-meta">
                <input
                  type="text"
                  placeholder="BPM"
                  value={b.bpm}
                  maxLength={MAX_TEXT}
                  onChange={(e) => update(b.id, { bpm: e.target.value })}
                  aria-label="BPM"
                />
                <input
                  type="text"
                  placeholder="Key"
                  value={b.key}
                  maxLength={MAX_TEXT}
                  onChange={(e) => update(b.id, { key: e.target.value })}
                  aria-label="Key"
                />
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
