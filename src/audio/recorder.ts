// Microphone input, live monitoring and take recording.
// Capture uses an AudioWorklet (recorder.worklet.ts) that posts raw Float32 blocks
// tagged with the context frame they were captured at, so takes can be aligned
// sample-accurately to the time engine.play() says the timeline starts.
import workletUrl from './recorder.worklet.ts?worker&url';
import { engine } from './engine';
import { metronome } from './metronome';
import { registerBuffer } from './buffers';
import { studio, useStudio } from '../state/store';
import { uid } from '../defaults';
import type { Clip } from '../types';

export interface RecorderStatus {
  inputOpen: boolean;
  deviceId: string;
  monitor: boolean;
  error: string | null;
}

interface Take {
  trackId: string;
  /** Timeline position that sounded at `ctxTime`. */
  position: number;
  /** Context frame from which captured samples belong to `position`. */
  startFrame: number;
  chunks: { frame: number; data: Float32Array }[];
}

type WorkletMsg = { type: 'data'; frame: number; data: Float32Array } | { type: 'stopped' };

const loadedCtx = new WeakSet<BaseAudioContext>();

class Recorder {
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private node: AudioWorkletNode | null = null;
  private sink: GainNode | null = null;
  private monitorTarget: AudioNode | null = null;
  private take: Take | null = null;
  private stoppedResolve: (() => void) | null = null;
  private listeners = new Set<() => void>();
  private levelBuf: Float32Array = new Float32Array(1024);
  private starting = false;

  status: RecorderStatus = {
    inputOpen: false,
    deviceId: readStoredDevice(),
    monitor: false,
    error: null,
  };

  constructor() {
    useStudio.subscribe((s, prev) => {
      // Recording ended (by Stop button, Space, or anyone calling engine.stop()).
      if (prev.transport.isRecording && !s.transport.isRecording && this.take) void this.finishTake();
      // Keep monitoring routed to the armed track (graph may be rebuilt on track changes).
      if (
        this.status.monitor &&
        (s.transport.armedTrackId !== prev.transport.armedTrackId || s.project.tracks !== prev.project.tracks)
      ) {
        void this.routeMonitor();
      }
    });
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private setStatus(patch: Partial<RecorderStatus>) {
    this.status = { ...this.status, ...patch };
    this.listeners.forEach((l) => l());
  }

  async listInputs(): Promise<MediaDeviceInfo[]> {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    const all = await navigator.mediaDevices.enumerateDevices();
    return all.filter((d) => d.kind === 'audioinput');
  }

  /** Open (or re-open) the microphone. Safe to call repeatedly. */
  async openInput(deviceId = this.status.deviceId): Promise<boolean> {
    if (this.stream && deviceId === this.status.deviceId) return true;
    const ctx = engine.getContext();
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Microphone not supported in this browser');
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
        },
      });
      this.closeInput(false);
      if (!loadedCtx.has(ctx)) {
        await ctx.audioWorklet.addModule(workletUrl);
        loadedCtx.add(ctx);
      }
      this.stream = stream;
      this.source = ctx.createMediaStreamSource(stream);
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.node = new AudioWorkletNode(ctx, 'aquila-recorder', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
        channelCount: 1,
        channelCountMode: 'explicit',
        channelInterpretation: 'speakers',
      });
      this.node.port.onmessage = (e: MessageEvent<WorkletMsg>) => this.onWorklet(e.data);
      // Keep the worklet pulled by the graph, silently.
      this.sink = ctx.createGain();
      this.sink.gain.value = 0;
      this.source.connect(this.analyser);
      this.source.connect(this.node).connect(this.sink).connect(ctx.destination);
      storeDevice(deviceId);
      this.setStatus({ inputOpen: true, deviceId: deviceId || '', error: null });
      if (this.status.monitor) await this.routeMonitor();
      return true;
    } catch (err) {
      // Stored device may be gone: fall back to the default input once.
      if (deviceId && err instanceof DOMException && err.name === 'OverconstrainedError') {
        this.setStatus({ deviceId: '' });
        return this.openInput('');
      }
      this.setStatus({ error: err instanceof Error ? err.message : String(err) });
      return false;
    }
  }

  closeInput(notify = true): void {
    this.disconnectMonitor();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.source?.disconnect();
    this.node?.disconnect();
    this.sink?.disconnect();
    this.analyser?.disconnect();
    this.stream = null;
    this.source = null;
    this.node = null;
    this.sink = null;
    this.analyser = null;
    if (notify) this.setStatus({ inputOpen: false });
  }

  /** Peak level 0..1 of the mic input (0 if closed). */
  getLevel(): number {
    if (!this.analyser) return 0;
    if (this.levelBuf.length !== this.analyser.fftSize) this.levelBuf = new Float32Array(this.analyser.fftSize);
    this.analyser.getFloatTimeDomainData(this.levelBuf);
    let peak = 0;
    for (let i = 0; i < this.levelBuf.length; i++) {
      const v = Math.abs(this.levelBuf[i]);
      if (v > peak) peak = v;
    }
    return peak;
  }

  // ---------- monitoring ----------

  async setMonitor(on: boolean): Promise<void> {
    this.setStatus({ monitor: on });
    if (on) {
      if (!(await this.openInput())) return;
      await this.routeMonitor();
    } else {
      this.disconnectMonitor();
    }
  }

  private disconnectMonitor() {
    if (this.source && this.monitorTarget) {
      try {
        this.source.disconnect(this.monitorTarget);
      } catch {
        /* not connected */
      }
    }
    this.monitorTarget = null;
  }

  private async routeMonitor() {
    if (!this.status.monitor || !this.source) return;
    await engine.ensureGraph();
    const id = studio().transport.armedTrackId;
    const target = id ? engine.getTrackInput(id) : undefined;
    if (target === this.monitorTarget) return;
    this.disconnectMonitor();
    if (target && this.source) {
      this.source.connect(target);
      this.monitorTarget = target;
    }
  }

  // ---------- recording ----------

  isRecording(): boolean {
    return this.take !== null || this.starting;
  }

  /** Arm (creating a vocal track if needed), count in, start playback and capture. */
  async start(): Promise<void> {
    if (this.isRecording()) return;
    this.starting = true;
    try {
      const ctx = engine.getContext();
      if (!(await this.openInput())) return;
      const s = studio();
      if (s.transport.isPlaying) engine.stop();
      let trackId = s.transport.armedTrackId;
      if (!trackId || !s.project.tracks.some((t) => t.id === trackId)) {
        trackId = s.addTrack('vocal').id;
        s.setTransport({ armedTrackId: trackId });
      }
      const { bpm, countInBars, latencyMs } = studio().project;
      const leadIn = Math.max(0, countInBars) * 4 * (60 / bpm);

      // Start capturing now (covers count-in); samples before the aligned start are dropped.
      this.take = { trackId, position: 0, startFrame: Number.POSITIVE_INFINITY, chunks: [] };
      this.node?.port.postMessage({ cmd: 'start' });
      studio().setTransport({ isRecording: true });

      metronome.holdForCountIn();
      const { ctxTime, position } = await engine.play(undefined, { leadIn });
      if (!this.take || !studio().transport.isRecording) {
        metronome.release();
        engine.stop(); // stopped during startup
        return;
      }
      metronome.countIn(ctxTime - leadIn, countInBars);

      // The singer hears timeline `position` at ctxTime + outputLatency and the mic signal
      // reaches the graph inputLatency later. latencyMs is the user's extra correction.
      const outLat = ctx.outputLatency > 0 ? ctx.outputLatency : ctx.baseLatency || 0;
      const settings = this.stream?.getAudioTracks()[0]?.getSettings() as (MediaTrackSettings & { latency?: number }) | undefined;
      const inLat = typeof settings?.latency === 'number' ? settings.latency : 0;
      const comp = outLat + inLat + latencyMs / 1000;
      this.take.position = position;
      this.take.startFrame = Math.round((ctxTime + comp) * ctx.sampleRate);
    } catch (err) {
      this.take = null;
      metronome.release();
      engine.stop();
      this.setStatus({ error: err instanceof Error ? err.message : String(err) });
    } finally {
      this.starting = false;
    }
  }

  /** Stop recording + playback. The take is committed asynchronously. */
  stop(): void {
    engine.stop();
  }

  private onWorklet(msg: WorkletMsg) {
    if (msg.type === 'stopped') {
      this.stoppedResolve?.();
      this.stoppedResolve = null;
      return;
    }
    this.take?.chunks.push({ frame: msg.frame, data: msg.data });
  }

  private async finishTake() {
    const take = this.take;
    const node = this.node;
    if (!take) return;
    if (node) {
      await new Promise<void>((resolve) => {
        this.stoppedResolve = resolve;
        node.port.postMessage({ cmd: 'stop' });
        window.setTimeout(resolve, 500); // safety
      });
    }
    this.take = null;
    if (!Number.isFinite(take.startFrame) || take.chunks.length === 0) return;

    const ctx = engine.getContext();
    const sr = ctx.sampleRate;
    const first = take.chunks[0].frame;
    const last = take.chunks[take.chunks.length - 1];
    const endFrame = last.frame + last.data.length;
    const from = Math.max(first, take.startFrame);
    const length = endFrame - from;
    if (length < sr * 0.05) return; // too short to keep

    const buffer = ctx.createBuffer(1, length, sr);
    const out = buffer.getChannelData(0);
    for (const ch of take.chunks) {
      const a = Math.max(ch.frame, from);
      const b = ch.frame + ch.data.length;
      if (b <= a) continue;
      out.set(ch.data.subarray(a - ch.frame, b - ch.frame), a - from);
    }
    const start = Math.max(0, take.position + (from - take.startFrame) / sr);
    const duration = length / sr;

    const s = studio();
    let trackId = take.trackId;
    if (!s.project.tracks.some((t) => t.id === trackId)) trackId = s.addTrack('vocal').id;
    // FL-style take lanes: a take overlapping an existing clip goes to a new vocal track.
    const overlaps = studio().project.clips.some(
      (c) => c.trackId === trackId && c.start < start + duration && c.start + c.duration > start,
    );
    if (overlaps) {
      const n = studio().project.tracks.filter((t) => t.kind === 'vocal').length + 1;
      trackId = studio().addTrack('vocal', `Vocal ${n}`).id;
    }

    const audioId = uid();
    registerBuffer(audioId, buffer);
    const takeNo = studio().project.clips.filter((c) => c.trackId === trackId).length + 1;
    const trackName = studio().project.tracks.find((t) => t.id === trackId)?.name ?? 'Vocal';
    const clip: Clip = {
      id: uid(),
      trackId,
      audioId,
      name: `${trackName} take ${takeNo}`,
      start,
      offset: 0,
      duration,
      gain: 1,
    };
    studio().addClip(clip);
    studio().setTransport({ armedTrackId: trackId });
    studio().select({ trackId, clipId: clip.id });
  }
}

function readStoredDevice(): string {
  try {
    return localStorage.getItem('aquila.inputDevice') ?? '';
  } catch {
    return '';
  }
}

function storeDevice(id: string) {
  try {
    localStorage.setItem('aquila.inputDevice', id);
  } catch {
    /* ignore */
  }
}

export const recorder = new Recorder();
