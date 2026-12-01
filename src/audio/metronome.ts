// Metronome: scheduled oscillator clicks on the live AudioContext (never part of export).
// While playing and project.metronome is on, clicks follow the engine position and BPM.
// countIn() schedules a fixed number of clicks before recording starts.
import { engine } from './engine';
import { studio, useStudio } from '../state/store';

const LOOKAHEAD = 0.12; // seconds scheduled ahead
const INTERVAL = 25; // ms between scheduler runs

class Metronome {
  private timer: number | null = null;
  private nextBeat = 0;
  private lastPos = -Infinity;
  /** Do not schedule playback clicks earlier than this ctx time (count-in owns that span). */
  private blockUntil = 0;
  private pending: OscillatorNode[] = [];

  constructor() {
    useStudio.subscribe((s, prev) => {
      if (s.transport.isPlaying && !prev.transport.isPlaying) this.start();
      else if (!s.transport.isPlaying && prev.transport.isPlaying) this.stop();
    });
  }

  private click(ctx: AudioContext, when: number, accent: boolean) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'square';
    osc.frequency.value = accent ? 1760 : 1100;
    const t = Math.max(when, ctx.currentTime);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(accent ? 0.35 : 0.2, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    osc.connect(g).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.06);
    this.pending.push(osc);
    osc.onended = () => {
      g.disconnect();
      this.pending = this.pending.filter((o) => o !== osc);
    };
  }

  /** Suppress playback clicks until countIn() sets the real start (call before engine.play). */
  holdForCountIn(): void {
    this.blockUntil = Number.POSITIVE_INFINITY;
  }

  /** Cancel a hold that was never followed by countIn(). */
  release(): void {
    this.blockUntil = 0;
  }

  /** Schedule `bars` bars of 4/4 clicks starting at ctx time `startCtx`. */
  countIn(startCtx: number, bars: number): void {
    if (bars <= 0) {
      this.blockUntil = startCtx - 0.01;
      return;
    }
    const ctx = engine.getContext();
    const beat = 60 / studio().project.bpm;
    for (let i = 0; i < bars * 4; i++) this.click(ctx, startCtx + i * beat, i % 4 === 0);
    this.blockUntil = startCtx + bars * 4 * beat - 0.01;
  }

  private start() {
    this.lastPos = -Infinity;
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = window.setInterval(() => this.tick(), INTERVAL);
    this.tick();
  }

  private stop() {
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
    this.blockUntil = 0;
    const ctx = engine.getContext();
    for (const o of this.pending) {
      try {
        o.stop(ctx.currentTime);
      } catch {
        /* not started / already stopped */
      }
    }
    this.pending = [];
  }

  private tick() {
    const s = studio();
    if (!s.transport.isPlaying) return;
    const ctx = engine.getContext();
    const pos = engine.getPosition();
    const beat = 60 / s.project.bpm;
    // Resync after seek / loop jump / start.
    if (pos < this.lastPos - 0.005 || pos > this.lastPos + 1) {
      this.nextBeat = Math.max(0, Math.ceil(pos / beat - 1e-6));
    }
    this.lastPos = pos;
    if (!s.project.metronome) {
      this.nextBeat = Math.max(this.nextBeat, Math.ceil((pos + LOOKAHEAD) / beat));
      return;
    }
    const loop = s.project.loop;
    const loopEnd = loop.enabled && !s.transport.isRecording ? loop.end : Infinity;
    while (this.nextBeat * beat < pos + LOOKAHEAD) {
      const bp = this.nextBeat * beat;
      const when = ctx.currentTime + (bp - pos);
      if (bp < loopEnd - 1e-4 && when >= this.blockUntil && bp >= pos - 0.01) {
        this.click(ctx, when, this.nextBeat % 4 === 0);
      }
      this.nextBeat++;
    }
  }
}

export const metronome = new Metronome();
