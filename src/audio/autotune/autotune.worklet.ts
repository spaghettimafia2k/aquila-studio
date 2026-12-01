// Aquila auto-tune: real-time pitch correction AudioWorkletProcessor ('aquila-autotune').
// Self-contained (no imports) so the worklet bundle has no dependencies.
//
//  - Pitch detection: YIN on a ~42 ms window (decimated to ~24 kHz), hop ~10.7 ms, 70..1000 Hz.
//  - Target: nearest note of key+scale (with hysteresis), correction smoothed by retuneMs,
//    humanize keeps part of small deviations + adds a slow random drift.
//  - Shifter: streaming TD-PSOLA (Hann grains of 2 periods at pitch-synchronous analysis
//    marks, re-spaced at period/ratio), overlap-add normalised by the window sum.
//  - Fixed latency ~40 ms while enabled; disabled = direct pass-through (zero latency).
//
// NOTE: no `export`s here (Vite builds worker entries as IIFE). Pure DSP helpers are exposed
// as AutotuneProcessor.dsp for tests.

const MIN_HZ = 70;
const MAX_HZ = 1000;
const YIN_THRESHOLD = 0.2;
const RMS_GATE = 0.003; // ~ -50 dBFS
const LATENCY_SEC = 0.04;
const RING = 1 << 15; // must exceed latency + longest analysis frame at 192 kHz
const MASK = RING - 1;
const XFADE = 256; // samples, enable/disable crossfade

const SCALES: Record<string, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
  pentatonicMajor: [0, 2, 4, 7, 9],
  pentatonicMinor: [0, 3, 5, 7, 10],
};

interface YinResult {
  /** Period in (analysis-rate) samples, 0 if unvoiced. */
  tau: number;
  /** 1 - cmnd at the chosen lag (0..1). */
  confidence: number;
}

/**
 * YIN pitch detection. `x` holds at least w + tauMax samples. `cmnd` scratch must be >= tauMax + 2.
 * Uses early termination at the first dip below `threshold`.
 */
function yin(x: Float32Array, w: number, tauMin: number, tauMax: number, threshold: number, cmnd: Float32Array): YinResult {
  cmnd[0] = 1;
  let running = 0;
  let found = -1;
  let bestTau = -1;
  let bestVal = Infinity;
  for (let tau = 1; tau <= tauMax + 1 && tau < cmnd.length; tau++) {
    let d = 0;
    for (let j = 0; j < w; j++) {
      const diff = x[j] - x[j + tau];
      d += diff * diff;
    }
    running += d;
    const v = running > 0 ? (d * tau) / running : 1;
    cmnd[tau] = v;
    if (tau - 1 >= tauMin && tau - 1 <= tauMax) {
      const t = tau - 1;
      const prev = cmnd[t];
      if (found < 0 && prev < threshold && v >= prev) {
        found = t; // local minimum of the first dip below threshold
        break;
      }
      if (prev < bestVal) { bestVal = prev; bestTau = t; }
    }
  }
  const t = found >= 0 ? found : bestTau;
  if (t <= 0) return { tau: 0, confidence: 0 };
  const val = cmnd[t];
  if (found < 0 && val >= threshold) return { tau: 0, confidence: Math.max(0, 1 - val) };
  // parabolic interpolation
  let refined = t;
  if (t > 1 && t + 1 < cmnd.length) {
    const a = cmnd[t - 1], b = cmnd[t], c = cmnd[t + 1];
    const den = a - 2 * b + c;
    if (Math.abs(den) > 1e-12) {
      const off = (0.5 * (a - c)) / den;
      if (off > -1 && off < 1) refined = t + off;
    }
  }
  return { tau: refined, confidence: Math.max(0, Math.min(1, 1 - val)) };
}

function midiOf(hz: number): number {
  return 69 + 12 * Math.log2(hz / 440);
}

/** Nearest note (MIDI number) in root+scale; keeps `prev` unless the new note is clearly closer. */
function nearestNote(midi: number, root: number, scale: number[], prev: number | null): number {
  const base = Math.round(midi);
  let best = base;
  let bestDist = Infinity;
  for (let n = base - 7; n <= base + 7; n++) {
    const pc = (((n - root) % 12) + 12) % 12;
    if (scale.indexOf(pc) < 0) continue;
    const d = Math.abs(midi - n);
    if (d < bestDist) { bestDist = d; best = n; }
  }
  if (prev !== null && prev !== best) {
    const ppc = (((prev - root) % 12) + 12) % 12;
    if (scale.indexOf(ppc) >= 0 && Math.abs(midi - prev) < bestDist + 0.15) return prev;
  }
  return best;
}

interface Params {
  enabled: boolean;
  root: number;
  scale: string;
  retuneMs: number;
  humanize: number;
  mix: number;
}

class AutotuneProcessor extends AudioWorkletProcessor {
  static readonly dsp = { yin, midiOf, nearestNote, SCALES };

  private p: Params = { enabled: true, root: 0, scale: 'chromatic', retuneMs: 40, humanize: 0, mix: 1 };
  private scaleSet: number[] = SCALES.chromatic;

  // rings (absolute sample index & MASK)
  private mono = new Float32Array(RING);
  private dryL = new Float32Array(RING);
  private dryR = new Float32Array(RING);
  private acc = new Float32Array(RING);
  private wacc = new Float32Array(RING);
  private n = 0; // samples written

  // analysis
  private readonly decim: number;
  private readonly frameLen: number;
  private readonly aFrame: Float32Array;
  private readonly cmnd: Float32Array;
  private readonly aW: number;
  private readonly aTauMin: number;
  private readonly aTauMax: number;
  private readonly hop: number;
  private sinceHop = 0;

  // pitch state
  private readonly latency: number;
  private readonly defaultP: number;
  private readonly maxP: number;
  private period: number;
  private voiced = false;
  private corr = 0; // smoothed correction, semitones
  private ratio = 1;
  private prevTarget: number | null = null;
  private drift = 0;
  private driftTarget = 0;
  private driftCount = 0;

  // PSOLA state
  private synthT: number;
  private anaMark: number;

  // enable crossfade: fade=1 → processed, 0 → direct
  private fade = 1;
  private active = true; // processed path running

  /** Last detected pitch info, for debugging/tests. */
  lastHz = 0;

  constructor(options?: { processorOptions?: unknown }) {
    super();
    const sr = sampleRate;
    this.decim = Math.max(1, Math.round(sr / 24000));
    this.frameLen = this.decim * 1024;
    this.aFrame = new Float32Array(1024);
    const ra = sr / this.decim;
    this.aTauMax = Math.min(1024 - 256, Math.ceil(ra / MIN_HZ));
    this.aTauMin = Math.max(2, Math.floor(ra / MAX_HZ));
    this.aW = 1024 - this.aTauMax - 2;
    this.cmnd = new Float32Array(this.aTauMax + 3);
    this.hop = Math.max(128, 128 * Math.round((sr * 0.0107) / 128));
    this.latency = Math.round(sr * LATENCY_SEC);
    this.maxP = Math.min(sr / MIN_HZ, (this.latency - 4) / 2.5);
    this.defaultP = Math.round(sr * 0.006);
    this.period = this.defaultP;
    this.synthT = 0;
    this.anaMark = 0;

    const init = options?.processorOptions as Partial<Params> | undefined;
    if (init) this.applyParams(init);
    this.fade = this.p.enabled ? 1 : 0;
    this.active = this.p.enabled;

    this.port.onmessage = (e: MessageEvent) => {
      const d = e.data as { type?: string; params?: Partial<Params> };
      if (d && d.type === 'params' && d.params) this.applyParams(d.params);
    };
  }

  private applyParams(np: Partial<Params>): void {
    const p = this.p;
    if (typeof np.enabled === 'boolean') p.enabled = np.enabled;
    if (typeof np.root === 'number' && isFinite(np.root)) p.root = ((Math.round(np.root) % 12) + 12) % 12;
    if (typeof np.scale === 'string' && SCALES[np.scale]) { p.scale = np.scale; this.scaleSet = SCALES[np.scale]; this.prevTarget = null; }
    if (typeof np.retuneMs === 'number' && isFinite(np.retuneMs)) p.retuneMs = Math.max(0, Math.min(1000, np.retuneMs));
    if (typeof np.humanize === 'number' && isFinite(np.humanize)) p.humanize = Math.max(0, Math.min(1, np.humanize));
    if (typeof np.mix === 'number' && isFinite(np.mix)) p.mix = Math.max(0, Math.min(1, np.mix));
  }

  private resetProcessing(): void {
    this.acc.fill(0);
    this.wacc.fill(0);
    this.corr = 0;
    this.ratio = 1;
    this.prevTarget = null;
    this.voiced = false;
    this.period = this.defaultP;
    this.synthT = this.n - this.latency - this.period;
    this.anaMark = this.synthT;
    this.sinceHop = 0;
  }

  private analyse(): void {
    const D = this.decim;
    const start = this.n - this.frameLen;
    const f = this.aFrame;
    let energy = 0;
    for (let i = 0; i < 1024; i++) {
      let s = 0;
      const b = start + i * D;
      for (let k = 0; k < D; k++) s += this.mono[(b + k) & MASK];
      s /= D;
      f[i] = s;
      energy += s * s;
    }
    const rms = Math.sqrt(energy / 1024);
    let voiced = false;
    let periodSamples = 0;
    if (rms > RMS_GATE) {
      const r = yin(f, this.aW, this.aTauMin, this.aTauMax, YIN_THRESHOLD, this.cmnd);
      if (r.tau > 0) {
        periodSamples = r.tau * D;
        voiced = periodSamples <= this.maxP && periodSamples >= sampleRate / MAX_HZ;
      }
    }

    const hopSec = this.hop / sampleRate;
    const h = this.p.humanize;
    // slow random drift (new random target every ~250 ms, smoothed)
    if (--this.driftCount <= 0) { this.driftTarget = Math.random() * 2 - 1; this.driftCount = Math.round(0.25 / hopSec); }
    this.drift += (this.driftTarget - this.drift) * (1 - Math.exp(-hopSec / 0.3));

    let desired = 0;
    let tau: number;
    if (voiced) {
      const hz = sampleRate / periodSamples;
      this.lastHz = hz;
      const m = midiOf(hz);
      const target = nearestNote(m, this.p.root, this.scaleSet, this.prevTarget);
      this.prevTarget = target;
      let dev = target - m;
      if (h > 0) {
        // keep part of small deviations (natural variation on sustained notes) + slow drift
        const keep = 0.6 * h * Math.max(0, 1 - Math.abs(dev) / 0.6);
        dev = dev * (1 - keep) + this.drift * h * 0.12;
      }
      desired = dev;
      tau = this.p.retuneMs / 1000;
      if (!this.voiced && this.p.retuneMs <= 15) this.corr = desired; // snap on onset for hard tune
      this.period = periodSamples;
    } else {
      this.lastHz = 0;
      this.prevTarget = null;
      tau = 0.03;
      this.period = this.defaultP;
    }
    this.voiced = voiced;
    const alpha = tau <= 0 ? 1 : 1 - Math.exp(-hopSec / tau);
    this.corr += (desired - this.corr) * alpha;
    const r = Math.pow(2, this.corr / 12);
    this.ratio = Math.max(0.6, Math.min(1.7, r));
  }

  private placeGrains(): void {
    const n = this.n;
    const mono = this.mono, acc = this.acc, wacc = this.wacc;
    for (let guard = 0; guard < 256; guard++) {
      const P = this.period;
      const t = this.synthT;
      if (t + 1.5 * P + 2 > n) break;
      // nearest pitch-synchronous analysis mark to t
      if (this.anaMark < t - 4 * P || this.anaMark > t + P) this.anaMark = t;
      while (this.anaMark + 0.5 * P < t) this.anaMark += P;
      const a = this.anaMark;
      const tr = Math.round(t);
      const frac = tr - t; // window/read offset for exact centring
      const K = Math.ceil(P) + 1;
      const invP = Math.PI / P;
      for (let k = -K; k <= K; k++) {
        const off = k + frac;
        if (off <= -P || off >= P) continue;
        const w = 0.5 + 0.5 * Math.cos(off * invP);
        const pos = a + off;
        const ip = Math.floor(pos);
        const fr = pos - ip;
        const s0 = mono[ip & MASK], s1 = mono[(ip + 1) & MASK];
        const idx = (tr + k) & MASK;
        acc[idx] += w * (s0 + (s1 - s0) * fr);
        wacc[idx] += w;
      }
      this.synthT = t + P / this.ratio;
    }
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const input = inputs[0] || [];
    const output = outputs[0];
    if (!output || output.length === 0) return true;
    const frames = output[0].length;
    const nIn = input.length;
    const in0 = nIn > 0 ? input[0] : null;
    const in1 = nIn > 1 ? input[1] : in0;

    // write input rings
    const start = this.n;
    for (let i = 0; i < frames; i++) {
      const idx = (start + i) & MASK;
      let s = 0;
      for (let c = 0; c < nIn; c++) s += input[c][i];
      this.mono[idx] = nIn > 0 ? s / nIn : 0;
      this.dryL[idx] = in0 ? in0[i] : 0;
      this.dryR[idx] = in1 ? in1[i] : 0;
    }
    this.n += frames;

    const wantOn = this.p.enabled;
    if (wantOn && !this.active) { this.resetProcessing(); this.active = true; }

    if (!this.active) {
      // bypass: direct pass-through
      for (let c = 0; c < output.length; c++) {
        const src = nIn === 0 ? null : c === 0 ? in0 : in1;
        if (src) output[c].set(src); else output[c].fill(0);
      }
      return true;
    }

    // analysis + synthesis
    this.sinceHop += frames;
    while (this.sinceHop >= this.hop) { this.sinceHop -= this.hop; this.analyse(); }
    this.placeGrains();

    const L = this.latency;
    const mix = this.p.mix;
    const outL = output[0];
    const outR = output.length > 1 ? output[1] : null;
    const fadeStep = 1 / XFADE;
    const target = wantOn ? 1 : 0;
    for (let i = 0; i < frames; i++) {
      const ri = (start + i - L) & MASK;
      const wsum = this.wacc[ri];
      const wet = wsum > 1e-3 ? this.acc[ri] / Math.max(wsum, 0.15) : 0;
      this.acc[ri] = 0;
      this.wacc[ri] = 0;
      const dl = this.dryL[ri], dr = this.dryR[ri];
      let l = dl + (wet - dl) * mix;
      let r = dr + (wet - dr) * mix;
      if (this.fade !== 1 || target !== 1) {
        if (this.fade < target) this.fade = Math.min(target, this.fade + fadeStep);
        else if (this.fade > target) this.fade = Math.max(target, this.fade - fadeStep);
        const g = this.fade;
        const xl = in0 ? in0[i] : 0, xr = in1 ? in1[i] : 0;
        l = xl + (l - xl) * g;
        r = xr + (r - xr) * g;
      }
      outL[i] = l;
      if (outR) outR[i] = r;
    }
    for (let c = 2; c < output.length; c++) output[c].set(outL);
    if (!wantOn && this.fade <= 0) this.active = false;
    return true;
  }
}

registerProcessor('aquila-autotune', AutotuneProcessor);
