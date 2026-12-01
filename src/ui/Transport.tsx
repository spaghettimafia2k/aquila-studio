import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useStudio, studio } from '../state/store';
import { engine } from '../audio/engine';
import { recorder } from '../audio/recorder';
import '../audio/metronome'; // starts the metronome scheduler
import { NOTE_NAMES, type ScaleName } from '../types';
import './Transport.css';

const SCALES: { id: ScaleName; label: string }[] = [
  { id: 'major', label: 'Major' },
  { id: 'minor', label: 'Minor' },
  { id: 'harmonicMinor', label: 'Harmonic minor' },
  { id: 'pentatonicMajor', label: 'Pentatonic major' },
  { id: 'pentatonicMinor', label: 'Pentatonic minor' },
  { id: 'chromatic', label: 'Chromatic' },
];

export function formatTime(t: number): string {
  const s = Math.max(0, t);
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  const ms = Math.floor((s * 1000) % 1000);
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

export function formatBars(t: number, bpm: number): string {
  const beat = 60 / bpm;
  const b = Math.floor(Math.max(0, t) / beat + 1e-6);
  return `${Math.floor(b / 4) + 1}:${(b % 4) + 1}`;
}

function isTyping(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable) return true;
  if (tag === 'INPUT') {
    const type = (el as HTMLInputElement).type;
    return !['button', 'checkbox', 'radio', 'range', 'color', 'file'].includes(type);
  }
  return false;
}

function useRecorderStatus() {
  return useSyncExternalStore(
    (fn) => recorder.subscribe(fn),
    () => recorder.status,
  );
}

export async function togglePlay(): Promise<void> {
  const s = studio();
  if (s.transport.isPlaying) engine.stop();
  else await engine.play();
}

export async function toggleRecord(): Promise<void> {
  if (studio().transport.isRecording || recorder.isRecording()) recorder.stop();
  else await recorder.start();
}

export function Transport() {
  const isPlaying = useStudio((s) => s.transport.isPlaying);
  const isRecording = useStudio((s) => s.transport.isRecording);
  const bpm = useStudio((s) => s.project.bpm);
  const key = useStudio((s) => s.project.key);
  const scale = useStudio((s) => s.project.scale);
  const metronomeOn = useStudio((s) => s.project.metronome);
  const countIn = useStudio((s) => s.project.countInBars);
  const loopOn = useStudio((s) => s.project.loop.enabled);
  const latencyMs = useStudio((s) => s.project.latencyMs);
  const patch = useStudio((s) => s.patchProject);
  const rec = useRecorderStatus();

  const timeRef = useRef<HTMLSpanElement>(null);
  const barsRef = useRef<HTMLSpanElement>(null);
  const meterRef = useRef<HTMLDivElement>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [bpmText, setBpmText] = useState(String(bpm));

  useEffect(() => setBpmText(String(bpm)), [bpm]);

  // Time display without React re-render per frame.
  useEffect(() => {
    const show = (t: number) => {
      const b = studio().project.bpm;
      if (timeRef.current) timeRef.current.textContent = formatTime(t);
      if (barsRef.current) barsRef.current.textContent = formatBars(t, b);
    };
    show(engine.getPosition());
    const offTick = engine.onTick(show);
    const offStore = useStudio.subscribe((s, prev) => {
      if (s.transport.position !== prev.transport.position || s.project.bpm !== prev.project.bpm) {
        if (!s.transport.isPlaying || s.project.bpm !== prev.project.bpm) show(engine.getPosition());
      }
    });
    return () => {
      offTick();
      offStore();
    };
  }, []);

  // Input meter.
  useEffect(() => {
    if (!rec.inputOpen) {
      if (meterRef.current) meterRef.current.style.width = '0%';
      return;
    }
    let raf = 0;
    let held = 0;
    const loop = () => {
      const peak = recorder.getLevel();
      held = Math.max(peak, held * 0.92);
      const db = 20 * Math.log10(Math.max(held, 1e-5));
      const pct = Math.max(0, Math.min(100, ((db + 60) / 60) * 100));
      if (meterRef.current) {
        meterRef.current.style.width = `${pct}%`;
        meterRef.current.classList.toggle('clip', held > 0.98);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [rec.inputOpen]);

  // Devices.
  useEffect(() => {
    const refresh = () => void recorder.listInputs().then(setDevices);
    refresh();
    navigator.mediaDevices?.addEventListener?.('devicechange', refresh);
    return () => navigator.mediaDevices?.removeEventListener?.('devicechange', refresh);
  }, [rec.inputOpen]);

  // Keyboard shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (e.target instanceof HTMLButtonElement) e.target.blur();
        void togglePlay();
      } else if (e.code === 'KeyR') {
        e.preventDefault();
        void toggleRecord();
      } else if (e.code === 'Home') {
        e.preventDefault();
        engine.seek(0);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const commitBpm = () => {
    const v = Number(bpmText);
    if (Number.isFinite(v) && v >= 30 && v <= 300) patch({ bpm: Math.round(v * 100) / 100 });
    else setBpmText(String(bpm));
  };

  const toggleLoop = () => {
    const loop = studio().project.loop;
    patch({ loop: { ...loop, enabled: !loop.enabled } });
  };

  return (
    <div className="transport">
      <div className="tp-group">
        <button className="tp-btn" title="Return to start (Home)" onClick={() => engine.seek(0)}>
          ⏮
        </button>
        <button
          className={`tp-btn${isPlaying && !isRecording ? ' on' : ''}`}
          title="Play / Stop (Space)"
          onClick={() => void togglePlay()}
        >
          {isPlaying ? '■' : '▶'}
        </button>
        <button
          className={`tp-btn tp-rec${isRecording ? ' on' : ''}`}
          title="Record (R)"
          onClick={() => void toggleRecord()}
        >
          ●
        </button>
      </div>

      <div className="tp-time" title="Time / bar:beat">
        <span ref={timeRef}>00:00.000</span>
        <span ref={barsRef} className="tp-bars">
          1:1
        </span>
      </div>

      <div className="tp-group">
        <label className="tp-field">
          BPM
          <input
            type="number"
            className="tp-num"
            min={30}
            max={300}
            value={bpmText}
            onChange={(e) => setBpmText(e.target.value)}
            onBlur={commitBpm}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            }}
          />
        </label>
        <label className="tp-field">
          Key
          <select value={key} onChange={(e) => patch({ key: Number(e.target.value) })}>
            {NOTE_NAMES.map((n, i) => (
              <option key={n} value={i}>
                {n}
              </option>
            ))}
          </select>
          <select value={scale} onChange={(e) => patch({ scale: e.target.value as ScaleName })}>
            {SCALES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="tp-group">
        <button
          className={`tp-toggle${metronomeOn ? ' on' : ''}`}
          title="Metronome"
          onClick={() => patch({ metronome: !metronomeOn })}
        >
          Click
        </button>
        <label className="tp-field" title="Count-in bars before recording">
          Count-in
          <select value={countIn} onChange={(e) => patch({ countInBars: Number(e.target.value) })}>
            <option value={0}>Off</option>
            <option value={1}>1 bar</option>
            <option value={2}>2 bars</option>
          </select>
        </label>
        <button className={`tp-toggle${loopOn ? ' on' : ''}`} title="Loop region" onClick={toggleLoop}>
          Loop
        </button>
        <label className="tp-field" title="Recording latency compensation: takes are shifted earlier by this many ms">
          Latency
          <input
            type="number"
            className="tp-num"
            step={1}
            min={-500}
            max={1000}
            value={latencyMs}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (Number.isFinite(v)) patch({ latencyMs: v });
            }}
          />
          ms
        </label>
      </div>

      <div className="tp-group tp-input">
        <select
          className="tp-device"
          title="Microphone input"
          value={rec.deviceId}
          onChange={(e) => void recorder.openInput(e.target.value)}
          onFocus={() => {
            if (!rec.inputOpen) void recorder.openInput();
          }}
        >
          <option value="">Default mic</option>
          {devices
            .filter((d) => d.deviceId && d.deviceId !== 'default')
            .map((d, i) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label || `Microphone ${i + 1}`}
              </option>
            ))}
        </select>
        <div
          className="tp-meter"
          title={rec.inputOpen ? 'Input level' : 'Click to enable the microphone'}
          onClick={() => {
            if (!rec.inputOpen) void recorder.openInput();
          }}
        >
          <div ref={meterRef} className="tp-meter-fill" />
        </div>
        <button
          className={`tp-toggle${rec.monitor ? ' on' : ''}`}
          title="Hear your mic through the armed track's FX (auto-tune)"
          onClick={() => void recorder.setMonitor(!rec.monitor)}
        >
          Monitor FX
        </button>
        {rec.monitor && <span className="tp-hint">Use headphones</span>}
        {rec.error && (
          <span className="tp-error" title={rec.error}>
            Mic: {rec.error}
          </span>
        )}
      </div>
    </div>
  );
}
