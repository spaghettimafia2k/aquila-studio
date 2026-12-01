import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { useStudio, studio } from '../state/store';
import { engine, projectLength } from '../audio/engine';
import { getBuffer, onBuffersChange } from '../audio/buffers';
import type { Clip, Track } from '../types';
import { MAX_TIMELINE_SEC } from '../storage/normalize';
import './Playlist.css';

const HEADER_W = 200;
const RULER_H = 30;
const ROW_H = 76;
const MIN_CLIP = 0.05;
const EDGE_PX = 7;

// ---------- waveform peaks (cached per buffer) ----------

interface Peaks {
  min: Float32Array;
  max: Float32Array;
  bin: number;
  sampleRate: number;
}

const PEAK_BIN = 256;
const peakCache = new WeakMap<AudioBuffer, Peaks>();

function getPeaks(buf: AudioBuffer): Peaks {
  const hit = peakCache.get(buf);
  if (hit) return hit;
  const n = Math.ceil(buf.length / PEAK_BIN);
  const min = new Float32Array(n);
  const max = new Float32Array(n);
  const chans = Math.min(2, buf.numberOfChannels);
  for (let c = 0; c < chans; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < n; i++) {
      let lo = c === 0 ? 1 : min[i];
      let hi = c === 0 ? -1 : max[i];
      const end = Math.min(d.length, (i + 1) * PEAK_BIN);
      for (let j = i * PEAK_BIN; j < end; j++) {
        const v = d[j];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      min[i] = lo;
      max[i] = hi;
    }
  }
  const p: Peaks = { min, max, bin: PEAK_BIN, sampleRate: buf.sampleRate };
  peakCache.set(buf, p);
  return p;
}

function drawWave(canvas: HTMLCanvasElement, clip: Clip, widthPx: number, heightPx: number, color: string) {
  const dpr = window.devicePixelRatio || 1;
  const cw = Math.max(1, Math.min(16000, Math.round(widthPx * dpr)));
  const ch = Math.max(1, Math.round(heightPx * dpr));
  if (canvas.width !== cw) canvas.width = cw;
  if (canvas.height !== ch) canvas.height = ch;
  const g = canvas.getContext('2d');
  if (!g) return;
  g.clearRect(0, 0, cw, ch);
  const buf = getBuffer(clip.audioId);
  if (!buf) return;
  const pk = getPeaks(buf);
  const mid = ch / 2;
  const scale = (ch / 2) * 0.95;
  const binsPerSec = pk.sampleRate / pk.bin;
  g.fillStyle = color;
  for (let x = 0; x < cw; x++) {
    const t0 = clip.offset + (x / cw) * clip.duration;
    const t1 = clip.offset + ((x + 1) / cw) * clip.duration;
    const b0 = Math.floor(t0 * binsPerSec);
    const b1 = Math.max(b0 + 1, Math.ceil(t1 * binsPerSec));
    let lo = 0;
    let hi = 0;
    for (let b = b0; b < b1 && b < pk.min.length; b++) {
      if (pk.min[b] < lo) lo = pk.min[b];
      if (pk.max[b] > hi) hi = pk.max[b];
    }
    const y0 = mid - hi * scale;
    const y1 = mid - lo * scale;
    g.fillRect(x, y0, 1, Math.max(1, y1 - y0));
  }
}

// ---------- clip block ----------

interface ClipViewProps {
  clip: Clip;
  zoom: number;
  color: string;
  selected: boolean;
  bufVersion: number;
  onPointerDown: (e: RPointerEvent<HTMLDivElement>, clip: Clip) => void;
}

const ClipView = memo(function ClipView({ clip, zoom, color, selected, bufVersion, onPointerDown }: ClipViewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const width = Math.max(2, clip.duration * zoom);
  const waveH = ROW_H - 8 - 16;
  useEffect(() => {
    if (canvasRef.current) drawWave(canvasRef.current, clip, width, waveH, 'rgba(18,18,18,0.82)');
  }, [clip.audioId, clip.offset, clip.duration, width, waveH, bufVersion, clip]);
  const missing = !getBuffer(clip.audioId);
  return (
    <div
      className={`pl-clip${selected ? ' selected' : ''}`}
      style={{ left: clip.start * zoom, width, ['--clip-color' as string]: color }}
      onPointerDown={(e) => onPointerDown(e, clip)}
      title={clip.name}
    >
      <div className="pl-clip-name">{missing ? `${clip.name} (loading…)` : clip.name}</div>
      <canvas ref={canvasRef} className="pl-clip-wave" />
      <div className="pl-clip-edge left" data-mode="trimL" />
      <div className="pl-clip-edge right" data-mode="trimR" />
    </div>
  );
});

// ---------- track header ----------

interface HeaderProps {
  track: Track;
  armed: boolean;
  selected: boolean;
}

function TrackHeader({ track, armed, selected }: HeaderProps) {
  const updateTrack = useStudio((s) => s.updateTrack);
  const removeTrack = useStudio((s) => s.removeTrack);
  const setTransport = useStudio((s) => s.setTransport);
  const select = useStudio((s) => s.select);
  const [name, setName] = useState(track.name);
  useEffect(() => setName(track.name), [track.name]);

  const del = () => {
    const hasClips = studio().project.clips.some((c) => c.trackId === track.id);
    if (hasClips && !window.confirm(`Delete track "${track.name}" and its clips?`)) return;
    removeTrack(track.id);
  };

  return (
    <div
      className={`pl-th${selected ? ' selected' : ''}`}
      style={{ borderLeftColor: track.color }}
      onPointerDown={() => select({ trackId: track.id })}
    >
      <div className="pl-th-top">
        <input
          className="pl-th-name"
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => {
            const v = name.trim();
            if (v && v !== track.name) updateTrack(track.id, { name: v });
            else setName(track.name);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur();
          }}
        />
        <input
          className="pl-th-color"
          type="color"
          value={track.color}
          title="Track color"
          onChange={(e) => updateTrack(track.id, { color: e.target.value })}
        />
      </div>
      <div className="pl-th-btns">
        <button
          className={`pl-tb mute${track.mute ? ' on' : ''}`}
          title="Mute"
          onClick={() => updateTrack(track.id, { mute: !track.mute })}
        >
          M
        </button>
        <button
          className={`pl-tb solo${track.solo ? ' on' : ''}`}
          title="Solo"
          onClick={() => updateTrack(track.id, { solo: !track.solo })}
        >
          S
        </button>
        <button
          className={`pl-tb arm${armed ? ' on' : ''}`}
          title={armed ? 'Armed for recording' : 'Arm for recording'}
          onClick={() => setTransport({ armedTrackId: armed ? null : track.id })}
        >
          ●
        </button>
        <span className="pl-th-kind">{track.kind}</span>
        <button className="pl-tb del" title="Delete track" onClick={del}>
          ✕
        </button>
      </div>
    </div>
  );
}

// ---------- playlist ----------

type DragMode = 'move' | 'trimL' | 'trimR';
interface ClipDrag {
  kind: 'clip';
  mode: DragMode;
  pointerId: number;
  x0: number;
  orig: Clip;
  preview: Clip;
  moved: boolean;
}
type LoopMode = 'loopMove' | 'loopL' | 'loopR' | 'loopNew';
interface LoopDrag {
  kind: 'loop';
  mode: LoopMode;
  x0: number;
  t0: number;
  orig: { start: number; end: number };
  preview: { start: number; end: number };
}
type Drag = ClipDrag | LoopDrag;

function isTyping(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable;
}

export function Playlist() {
  const tracks = useStudio((s) => s.project.tracks);
  const clips = useStudio((s) => s.project.clips);
  const bpm = useStudio((s) => s.project.bpm);
  const loop = useStudio((s) => s.project.loop);
  const zoom = useStudio((s) => s.zoom);
  const selectedClipId = useStudio((s) => s.selectedClipId);
  const selectedTrackId = useStudio((s) => s.selectedTrackId);
  const armedTrackId = useStudio((s) => s.transport.armedTrackId);
  const addTrack = useStudio((s) => s.addTrack);

  const scrollRef = useRef<HTMLDivElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const zoomAnchor = useRef<{ time: number; px: number } | null>(null);
  const [viewW, setViewW] = useState(800);
  const [bufVersion, setBufVersion] = useState(0);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  dragRef.current = drag;

  const beat = 60 / bpm;
  const bar = beat * 4;
  const snap = useCallback((t: number, alt: boolean) => (alt ? t : Math.round(t / beat) * beat), [beat]);

  useEffect(() => onBuffersChange(() => setBufVersion((v) => v + 1)), []);

  // Viewport width.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setViewW(el.clientWidth));
    ro.observe(el);
    setViewW(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const contentSec = Math.max(
    projectLength({ ...studio().project, clips }) + 30,
    loop.end + 8,
    (viewW - HEADER_W) / zoom + 4,
    60,
  );
  const laneW = Math.ceil(contentSec * zoom);

  // Playhead: move a DOM element; follow while playing.
  const placePlayhead = useCallback(
    (t: number) => {
      const el = playheadRef.current;
      if (!el) return;
      const x = t * zoom;
      el.style.transform = `translateX(${x}px)`;
      const sc = scrollRef.current;
      if (sc && studio().transport.isPlaying && !dragRef.current) {
        const visible = sc.clientWidth - HEADER_W;
        if (x > sc.scrollLeft + visible - 30 || x < sc.scrollLeft) sc.scrollLeft = Math.max(0, x - 30);
      }
    },
    [zoom],
  );

  useEffect(() => {
    placePlayhead(engine.getPosition());
    const off = engine.onTick(placePlayhead);
    const offStore = useStudio.subscribe((s, prev) => {
      if (!s.transport.isPlaying && s.transport.position !== prev.transport.position) placePlayhead(s.transport.position);
    });
    return () => {
      off();
      offStore();
    };
  }, [placePlayhead]);

  // Ctrl+wheel zoom anchored at the mouse.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const s = studio();
      const rect = el.getBoundingClientRect();
      const px = Math.max(0, e.clientX - rect.left - HEADER_W);
      const time = (el.scrollLeft + px) / s.zoom;
      zoomAnchor.current = { time, px };
      s.setZoom(s.zoom * Math.exp(-e.deltaY * 0.0015));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  useLayoutEffect(() => {
    const a = zoomAnchor.current;
    const el = scrollRef.current;
    if (a && el) el.scrollLeft = Math.max(0, a.time * zoom - a.px);
    zoomAnchor.current = null;
  }, [zoom]);

  // Delete key removes selected clip.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Delete' && e.key !== 'Backspace') return;
      if (isTyping(e.target)) return;
      const s = studio();
      if (s.selectedClipId) {
        e.preventDefault();
        s.removeClip(s.selectedClipId);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // ----- clip drag -----

  const onClipDown = useCallback((e: RPointerEvent<HTMLDivElement>, clip: Clip) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const target = e.target as HTMLElement;
    const rect = e.currentTarget.getBoundingClientRect();
    let mode: DragMode = (target.dataset.mode as DragMode | undefined) ?? 'move';
    if (mode === 'move') {
      if (e.clientX - rect.left < EDGE_PX && rect.width > EDGE_PX * 3) mode = 'trimL';
      else if (rect.right - e.clientX < EDGE_PX && rect.width > EDGE_PX * 3) mode = 'trimR';
    }
    studio().select({ clipId: clip.id, trackId: clip.trackId });
    setDrag({ kind: 'clip', mode, pointerId: e.pointerId, x0: e.clientX, orig: clip, preview: clip, moved: false });
  }, []);

  const clipDragging = drag?.kind === 'clip';
  const onClipMove = (e: PointerEvent) => {
    const d = dragRef.current;
    if (!d || d.kind !== 'clip' || e.pointerId !== d.pointerId) return;
    const dx = e.clientX - d.x0;
    if (!d.moved && Math.abs(dx) < 3 && d.mode === 'move' && !laneChanged(e, d.orig.trackId)) return;
    const dt = dx / zoom;
    const o = d.orig;
    const bufDur = getBuffer(o.audioId)?.duration ?? o.offset + o.duration;
    let p: Clip = o;
    if (d.mode === 'move') {
      const start = Math.min(Math.max(0, snap(o.start + dt, e.altKey)), MAX_TIMELINE_SEC - o.duration);
      const lane = laneAt(e.clientX, e.clientY);
      p = { ...o, start, trackId: lane ?? o.trackId };
    } else if (d.mode === 'trimL') {
      let start = snap(o.start + dt, e.altKey);
      start = Math.max(start, o.start - o.offset, 0);
      start = Math.min(start, o.start + o.duration - MIN_CLIP);
      const delta = start - o.start;
      p = { ...o, start, offset: o.offset + delta, duration: o.duration - delta };
    } else {
      let end = snap(o.start + o.duration + dt, e.altKey);
      end = Math.min(end, o.start + (bufDur - o.offset));
      end = Math.max(end, o.start + MIN_CLIP);
      p = { ...o, duration: end - o.start };
    }
    setDrag({ ...d, preview: p, moved: true });
  };
  const moveRef = useRef(onClipMove);
  moveRef.current = onClipMove;

  const onClipUp = () => {
    const d = dragRef.current;
    if (!d || d.kind !== 'clip') return;
    setDrag(null);
    if (!d.moved) return;
    const { start, offset, duration, trackId } = d.preview;
    const o = d.orig;
    if (start !== o.start || offset !== o.offset || duration !== o.duration || trackId !== o.trackId) {
      studio().updateClip(o.id, { start, offset, duration, trackId });
    }
  };
  const upRef = useRef(onClipUp);
  upRef.current = onClipUp;

  // While a clip is dragged, track the pointer on window (the clip may change lanes).
  useEffect(() => {
    if (!clipDragging) return;
    const mv = (e: PointerEvent) => moveRef.current(e);
    const up = () => upRef.current();
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, [clipDragging]);

  // ----- ruler: seek + loop drag -----

  const rulerTime = (clientX: number, el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    return Math.max(0, (clientX - rect.left) / zoom);
  };

  const onRulerDown = (e: RPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const ruler = e.currentTarget;
    const t = rulerTime(e.clientX, ruler);
    const mode = (e.target as HTMLElement).dataset.loop as LoopMode | undefined;
    const L = { start: loop.start, end: loop.end };
    if (mode || e.shiftKey) {
      ruler.setPointerCapture(e.pointerId);
      const m: LoopMode = mode ?? 'loopNew';
      setDrag({ kind: 'loop', mode: m, x0: e.clientX, t0: snap(t, e.altKey), orig: L, preview: m === 'loopNew' ? { start: snap(t, e.altKey), end: snap(t, e.altKey) } : L });
      return;
    }
    engine.seek(t);
  };

  const onRulerMove = (e: RPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.kind !== 'loop') return;
    const dt = (e.clientX - d.x0) / zoom;
    const o = d.orig;
    const minLen = e.altKey ? 0.05 : beat;
    let p = o;
    if (d.mode === 'loopMove') {
      const start = Math.min(Math.max(0, snap(o.start + dt, e.altKey)), MAX_TIMELINE_SEC - (o.end - o.start));
      p = { start, end: start + (o.end - o.start) };
    } else if (d.mode === 'loopL') {
      p = { start: Math.max(0, Math.min(snap(o.start + dt, e.altKey), o.end - minLen)), end: o.end };
    } else if (d.mode === 'loopR') {
      p = { start: o.start, end: Math.min(Math.max(snap(o.end + dt, e.altKey), o.start + minLen), MAX_TIMELINE_SEC) };
    } else {
      const t = snap(rulerTime(e.clientX, e.currentTarget), e.altKey);
      p = { start: Math.min(d.t0, t), end: Math.min(Math.max(d.t0, t), MAX_TIMELINE_SEC) };
    }
    setDrag({ ...d, preview: p });
  };

  const onRulerUp = () => {
    const d = dragRef.current;
    if (!d || d.kind !== 'loop') return;
    setDrag(null);
    const p = d.preview;
    if (p.end - p.start < 0.05) return;
    const cur = studio().project.loop;
    studio().patchProject({ loop: { ...cur, start: p.start, end: p.end, enabled: d.mode === 'loopNew' ? true : cur.enabled } });
  };

  // ----- render -----

  const loopView = drag?.kind === 'loop' ? drag.preview : loop;
  const showLoop = drag?.kind === 'loop' || loop.enabled || loop.end > loop.start;
  const barPx = bar * zoom;
  const beatPx = beat * zoom;
  let labelEvery = 1;
  while (barPx * labelEvery < 44) labelEvery *= 2;
  const barCount = Math.ceil(contentSec / bar);
  const labels: number[] = [];
  for (let i = 0; i < barCount; i += labelEvery) labels.push(i);

  const gridStyle = {
    backgroundImage:
      beatPx >= 6
        ? 'linear-gradient(to right, var(--pl-bar) 1px, transparent 1px), linear-gradient(to right, var(--pl-beat) 1px, transparent 1px)'
        : 'linear-gradient(to right, var(--pl-bar) 1px, transparent 1px)',
    backgroundSize: beatPx >= 6 ? `${barPx}px 100%, ${beatPx}px 100%` : `${barPx * (barPx < 8 ? 4 : 1)}px 100%`,
  };

  const dragClip = drag?.kind === 'clip' && drag.moved ? drag.preview : null;
  const trackColor = new Map(tracks.map((t) => [t.id, t.color]));

  return (
    <div className="playlist">
      <div className="pl-toolbar">
        <button
          onClick={() => {
            const t = addTrack('vocal');
            studio().setTransport({ armedTrackId: t.id });
            studio().select({ trackId: t.id });
          }}
        >
          + Vocal track
        </button>
        <span className="pl-zoom">
          <button title="Zoom out" onClick={() => studio().setZoom(zoom / 1.25)}>
            −
          </button>
          <button title="Zoom in" onClick={() => studio().setZoom(zoom * 1.25)}>
            +
          </button>
        </span>
        <span className="pl-tip">Drag clips (snap to beat, hold Alt for free). Edges trim. Ctrl+wheel zoom. Shift+drag ruler sets loop.</span>
      </div>
      <div className="pl-scroll" ref={scrollRef}>
        <div className="pl-content" style={{ width: HEADER_W + laneW }}>
          <div className="pl-ruler-row" style={{ height: RULER_H }}>
            <div className="pl-corner" style={{ width: HEADER_W }} />
            <div
              className="pl-ruler"
              style={{ width: laneW, ...gridStyle }}
              onPointerDown={onRulerDown}
              onPointerMove={onRulerMove}
              onPointerUp={onRulerUp}
              onPointerCancel={onRulerUp}
            >
              {labels.map((i) => (
                <span key={i} className="pl-bar-label" style={{ left: i * barPx }}>
                  {i + 1}
                </span>
              ))}
              {showLoop && (
                <div
                  className={`pl-loop${loop.enabled ? ' on' : ''}`}
                  data-loop="loopMove"
                  style={{ left: loopView.start * zoom, width: Math.max(2, (loopView.end - loopView.start) * zoom) }}
                  title="Loop region (drag to move, edges to resize)"
                >
                  <div className="pl-loop-edge left" data-loop="loopL" />
                  <div className="pl-loop-edge right" data-loop="loopR" />
                </div>
              )}
            </div>
          </div>

          {tracks.map((t) => (
            <div key={t.id} className="pl-row" style={{ height: ROW_H }}>
              <div className="pl-th-wrap" style={{ width: HEADER_W }}>
                <TrackHeader track={t} armed={armedTrackId === t.id} selected={selectedTrackId === t.id} />
              </div>
              <div
                className={`pl-lane${armedTrackId === t.id ? ' armed' : ''}`}
                data-track-id={t.id}
                style={{ width: laneW, ...gridStyle }}
                onPointerDown={(e) => {
                  if (e.target === e.currentTarget) studio().select({ trackId: t.id, clipId: null });
                }}
              >
                {loop.enabled && (
                  <div className="pl-lane-loop" style={{ left: loop.start * zoom, width: (loop.end - loop.start) * zoom }} />
                )}
                {clips
                  .filter((c) => (dragClip && c.id === dragClip.id ? dragClip.trackId === t.id : c.trackId === t.id))
                  .map((c) => {
                    const shown = dragClip && c.id === dragClip.id ? dragClip : c;
                    return (
                      <ClipView
                        key={c.id}
                        clip={shown}
                        zoom={zoom}
                        color={trackColor.get(c.trackId) ?? '#888'}
                        selected={selectedClipId === c.id}
                        bufVersion={bufVersion}
                        onPointerDown={onClipDown}
                      />
                    );
                  })}
              </div>
            </div>
          ))}

          <div ref={playheadRef} className="pl-playhead" style={{ left: HEADER_W }} />
        </div>
      </div>
    </div>
  );
}

function laneAt(x: number, y: number): string | null {
  const el = document.elementFromPoint(x, y);
  const lane = el instanceof HTMLElement ? el.closest<HTMLElement>('[data-track-id]') : null;
  return lane?.dataset.trackId ?? null;
}

function laneChanged(e: PointerEvent, trackId: string): boolean {
  const l = laneAt(e.clientX, e.clientY);
  return l !== null && l !== trackId;
}
