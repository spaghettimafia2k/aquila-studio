/** Pure helpers for YouTube links (no network, no API key). */

const ID_RE = /^[A-Za-z0-9_-]{11}$/;

/** Parse "1h2m3s", "90s", "90" or "1:30" into seconds. */
function parseTime(raw: string | null | undefined): number | undefined {
  if (!raw) return undefined;
  const s = raw.trim();
  if (/^\d+$/.test(s)) return Number(s) || undefined;
  if (/^\d+(:\d{1,2}){1,2}$/.test(s)) {
    const total = s.split(':').reduce((acc, p) => acc * 60 + Number(p), 0);
    return total || undefined;
  }
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/i.exec(s);
  if (!m || (!m[1] && !m[2] && !m[3])) return undefined;
  const total = Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
  return total || undefined;
}

/**
 * Extract the video id (and optional start time in seconds) from a YouTube URL.
 * Supports watch?v=, youtu.be/, /shorts/, /embed/, /live/, /v/, m./music./www. hosts,
 * youtube-nocookie.com, and t= / start= (query or #hash). A bare 11-char id is accepted too.
 */
export function parseYouTubeId(url: string): { id: string; start?: number } | null {
  const input = (url ?? '').trim();
  if (!input) return null;
  if (ID_RE.test(input)) return { id: input };

  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(input) ? input : `https://${input}`);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase().replace(/^(www|m|music)\./, '');
  let id: string | null = null;

  if (host === 'youtu.be') {
    id = u.pathname.split('/')[1] ?? null;
  } else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const parts = u.pathname.split('/').filter(Boolean);
    if (parts[0] === 'watch') id = u.searchParams.get('v');
    else if (['shorts', 'embed', 'live', 'v', 'e'].includes(parts[0] ?? '')) id = parts[1] ?? null;
    else id = u.searchParams.get('v');
  } else {
    return null;
  }
  if (!id || !ID_RE.test(id)) return null;

  const hash = new URLSearchParams(u.hash.replace(/^#/, ''));
  const start =
    parseTime(u.searchParams.get('t')) ??
    parseTime(u.searchParams.get('start')) ??
    parseTime(hash.get('t'));
  return start ? { id, start } : { id };
}

export function youTubeEmbedUrl(id: string, start?: number): string {
  const q = new URLSearchParams({ rel: '0', modestbranding: '1' });
  if (start) q.set('start', String(Math.floor(start)));
  return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?${q.toString()}`;
}

export function youTubeWatchUrl(id: string, start?: number): string {
  return `https://www.youtube.com/watch?v=${encodeURIComponent(id)}${start ? `&t=${Math.floor(start)}s` : ''}`;
}

export function youTubeSearchUrl(genre: string, extra: string): string {
  const q = `free ${genre} type beat ${extra}`.replace(/\s+/g, ' ').trim();
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`;
}
