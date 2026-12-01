// Core audio engine (owned by the lead). Playback graph, transport, metering, offline render.
// Other modules: use `engine.*` and `buildMixGraph`/`renderMix`; do not edit without need.
import type { Project, Track } from '../types';
import { studio, useStudio } from '../state/store';
import { getBuffer } from './buffers';
import { buildFxChain, type FxChain } from './fx';
import { AUTOTUNE_LATENCY_SEC } from './autotune';

// ---------- graph (works on AudioContext and OfflineAudioContext) ----------

export interface TrackNodes {
  trackId: string;
  input: GainNode;
  chain: FxChain;
  volume: GainNode;
  pan: StereoPannerNode;
  analyser: AnalyserNode;
}

export interface MixGraph {
  ctx: BaseAudioContext;
  tracks: Map<string, TrackNodes>;
  master: GainNode;
  limiter: DynamicsCompressorNode;
  masterAnalyser: AnalyserNode;
  dispose(): void;
}

export function isAudible(track: Track, all: Track[]): boolean {
  const anySolo = all.some((t) => t.solo);
  if (track.mute) return false;
  return anySolo ? track.solo : true;
}

function applyTrackParams(n: TrackNodes, t: Track, p: Project, ctx: BaseAudioContext) {
  const now = ctx.currentTime;
  const g = isAudible(t, p.tracks) ? t.volume : 0;
  n.volume.gain.setTargetAtTime(g, now, 0.01);
  n.pan.pan.setTargetAtTime(t.pan, now, 0.01);
  n.chain.update(t.fx, { key: p.key, scale: p.scale });
}

export async function buildMixGraph(ctx: BaseAudioContext, project: Project): Promise<MixGraph> {
  const master = ctx.createGain();
  master.gain.value = project.masterVolume;
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -1;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.1;
  const masterAnalyser = ctx.createAnalyser();
  masterAnalyser.fftSize = 1024;
  master.connect(limiter).connect(masterAnalyser).connect(ctx.destination);

  const tracks = new Map<string, TrackNodes>();
  for (const t of project.tracks) {
    const input = ctx.createGain();
    const chain = await buildFxChain(ctx, t.fx, { key: project.key, scale: project.scale });
    const volume = ctx.createGain();
    const pan = ctx.createStereoPanner();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    input.connect(chain.input);
    chain.output.connect(volume).connect(pan).connect(master);
    pan.connect(analyser);
    const nodes: TrackNodes = { trackId: t.id, input, chain, volume, pan, analyser };
    volume.gain.value = isAudible(t, project.tracks) ? t.volume : 0;
    pan.pan.value = t.pan;
    tracks.set(t.id, nodes);
  }

  return {
    ctx,
    tracks,
    master,
    limiter,
    masterAnalyser,
    dispose() {
      for (const n of tracks.values()) {
        n.input.disconnect();
        n.chain.dispose();
        n.volume.disconnect();
        n.pan.disconnect();
      }
      master.disconnect();
      limiter.disconnect();
      masterAnalyser.disconnect();
    },
  };
}

/**
 * Schedule every clip that overlaps [from, to) to start at ctx time `when`
 * (timeline position `from` plays at `when`). Returns the created sources.
 */
export function scheduleClips(graph: MixGraph, project: Project, from: number, when: number, to = Infinity): AudioBufferSourceNode[] {
  const ctx = graph.ctx;
  const sources: AudioBufferSourceNode[] = [];
  for (const c of project.clips) {
    const buf = getBuffer(c.audioId);
    const tn = graph.tracks.get(c.trackId);
    if (!buf || !tn) continue;
    // Compensate auto-tune processing delay: feed the clip earlier so it sounds on time.
    const track = project.tracks.find((t) => t.id === c.trackId);
    const comp = track?.fx.autotune.enabled ? AUTOTUNE_LATENCY_SEC : 0;
    const cStart = c.start - comp;
    const clipEnd = cStart + c.duration;
    if (clipEnd <= from || cStart >= to) continue;
    const startDelay = Math.max(0, cStart - from);
    const skip = Math.max(0, from - cStart);
    const playLen = Math.min(clipEnd, to) - Math.max(cStart, from);
    if (playLen <= 0) continue;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const g = ctx.createGain();
    g.gain.value = c.gain;
    src.connect(g).connect(tn.input);
    src.start(when + startDelay, c.offset + skip, playLen);
    src.onended = () => g.disconnect();
    sources.push(src);
  }
  return sources;
}

/** Project end = last clip end (min 1 s). */
export function projectLength(p: Project): number {
  return Math.max(1, ...p.clips.map((c) => c.start + c.duration));
}

/** Offline mixdown. Used by WAV export. */
export async function renderMix(project: Project, from = 0, to = projectLength(project), sampleRate = 44100): Promise<AudioBuffer> {
  const tail = 2; // reverb/delay tail
  // Bound the render (2 h of stereo float ≈ 2.5 GB) so bad data can't hang or crash the tab.
  const MAX_RENDER_SEC = 2 * 3600;
  if (!Number.isFinite(to - from) || to - from <= 0) throw new Error('Nothing to export.');
  if (to - from > MAX_RENDER_SEC) throw new Error('Project is too long to export (max 2 hours).');
  const length = Math.ceil((to - from + tail) * sampleRate);
  const ctx = new OfflineAudioContext(2, length, sampleRate);
  const graph = await buildMixGraph(ctx, project);
  scheduleClips(graph, project, from, 0, to);
  return ctx.startRendering();
}

// ---------- live engine ----------

type Listener = (t: number) => void;

class Engine {
  private ctx: AudioContext | null = null;
  private graph: MixGraph | null = null;
  private graphTrackIds = '';
  private sources: AudioBufferSourceNode[] = [];
  /** ctx time at which timeline position `startPos` was playing. */
  private startCtxTime = 0;
  private startPos = 0;
  private raf = 0;
  private tickListeners = new Set<Listener>();
  private building: Promise<MixGraph> | null = null;

  constructor() {
    // React to mixer/fx changes live; restart on clip or track-structure changes.
    useStudio.subscribe((s, prev) => {
      if (s.project === prev.project) return;
      const p = s.project;
      if (this.graph) {
        this.graph.master.gain.setTargetAtTime(p.masterVolume, this.graph.ctx.currentTime, 0.01);
        const ids = p.tracks.map((t) => t.id).join(',');
        if (ids !== this.graphTrackIds) {
          void this.rebuild();
          return;
        }
        for (const t of p.tracks) {
          const n = this.graph.tracks.get(t.id);
          if (n) applyTrackParams(n, t, p, this.graph.ctx);
        }
      }
      if (s.transport.isPlaying && !s.transport.isRecording && p.clips !== prev.project.clips) {
        this.restart();
      }
    });
  }

  /** Shared AudioContext. Call from a user gesture the first time. */
  getContext(): AudioContext {
    if (!this.ctx) this.ctx = new AudioContext({ latencyHint: 'interactive' });
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  /** Ensure graph exists and matches current tracks. */
  async ensureGraph(): Promise<MixGraph> {
    const p = studio().project;
    const ids = p.tracks.map((t) => t.id).join(',');
    if (this.graph && ids === this.graphTrackIds) return this.graph;
    if (this.building) return this.building;
    this.building = (async () => {
      const ctx = this.getContext();
      const g = await buildMixGraph(ctx, p);
      this.graph?.dispose();
      this.graph = g;
      this.graphTrackIds = ids;
      return g;
    })();
    try {
      return await this.building;
    } finally {
      this.building = null;
    }
  }

  private async rebuild() {
    const wasPlaying = studio().transport.isPlaying;
    const pos = this.getPosition();
    if (wasPlaying) this.stopSources();
    this.graphTrackIds = '';
    await this.ensureGraph();
    if (wasPlaying && !studio().transport.isRecording) await this.play(pos);
  }

  getGraph(): MixGraph | null {
    return this.graph;
  }

  /** Track insert input — the recorder may connect the mic here for live monitoring through FX. */
  getTrackInput(trackId: string): AudioNode | undefined {
    return this.graph?.tracks.get(trackId)?.input;
  }

  getTrackAnalyser(trackId: string): AnalyserNode | undefined {
    return this.graph?.tracks.get(trackId)?.analyser;
  }

  getMasterAnalyser(): AnalyserNode | undefined {
    return this.graph?.masterAnalyser;
  }

  /** Current timeline position in seconds. */
  getPosition(): number {
    const s = studio();
    if (!s.transport.isPlaying || !this.ctx) return s.transport.position;
    return this.startPos + (this.ctx.currentTime - this.startCtxTime);
  }

  /**
   * Start playback at `from` (default current position).
   * Returns { ctxTime, position }: the ctx time at which `position` will sound.
   * The recorder uses this to align takes.
   */
  async play(from?: number, opts: { leadIn?: number } = {}): Promise<{ ctxTime: number; position: number }> {
    const graph = await this.ensureGraph();
    const ctx = this.getContext();
    this.stopSources();
    const s = studio();
    let pos = from ?? s.transport.position;
    const { loop } = s.project;
    const loopOn = loop.enabled && loop.end - loop.start >= 0.05;
    if (loopOn && (pos < loop.start || pos >= loop.end)) pos = loop.start;
    const when = ctx.currentTime + 0.05 + (opts.leadIn ?? 0);
    const end = loopOn && !s.transport.isRecording ? loop.end : Infinity;
    this.sources = scheduleClips(graph, s.project, pos, when, end);
    this.startCtxTime = when;
    this.startPos = pos;
    s.setTransport({ isPlaying: true, position: pos });
    this.startTicker();
    return { ctxTime: when, position: pos };
  }

  stop(): void {
    const pos = this.getPosition();
    this.stopSources();
    cancelAnimationFrame(this.raf);
    studio().setTransport({ isPlaying: false, isRecording: false, position: Math.max(0, pos) });
  }

  seek(t: number): void {
    const s = studio();
    const pos = Math.max(0, t);
    if (s.transport.isPlaying) {
      void this.play(pos);
    } else {
      s.setTransport({ position: pos });
      this.tickListeners.forEach((l) => l(pos));
    }
  }

  /** Called each animation frame while playing. */
  onTick(fn: Listener): () => void {
    this.tickListeners.add(fn);
    return () => this.tickListeners.delete(fn);
  }

  private restart() {
    void this.play(this.getPosition());
  }

  private stopSources() {
    for (const src of this.sources) {
      try {
        src.stop();
      } catch {
        /* already stopped */
      }
    }
    this.sources = [];
  }

  private startTicker() {
    cancelAnimationFrame(this.raf);
    let lastStore = 0;
    const loopFn = () => {
      const s = studio();
      if (!s.transport.isPlaying) return;
      const pos = this.getPosition();
      const { loop } = s.project;
      if (loop.enabled && loop.end - loop.start >= 0.05 && !s.transport.isRecording && pos >= loop.end) {
        void this.play(loop.start);
        return;
      }
      this.tickListeners.forEach((l) => l(pos));
      const now = performance.now();
      if (now - lastStore > 33) {
        lastStore = now;
        s.setTransport({ position: Math.max(0, pos) });
      }
      this.raf = requestAnimationFrame(loopFn);
    };
    this.raf = requestAnimationFrame(loopFn);
  }
}

export const engine = new Engine();
