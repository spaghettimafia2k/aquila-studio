// Click-wheel recorder: the whole studio driven by a menu screen + touch wheel.
// Drag in circles on the wheel to scroll or change values. Tap a wheel edge for
// MENU (top), next (right), play/pause (bottom), previous (left). Center = select.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useStudio, studio } from '../state/store';
import { engine, projectLength } from '../audio/engine';
import { recorder } from '../audio/recorder';
import { clearBuffers } from '../audio/buffers';
import { exportMixdown, exportTrackStems } from '../audio/exportWav';
import { listProjects, loadProject, setLastProjectId } from '../storage/db';
import { flushAutosave, markSaved, markUnsaved, saveNow, useSaveStatus } from '../storage/autosave';
import { newProject } from '../defaults';
import { importBeatFile } from '../ui/ImportBeat';
import { togglePlay, toggleRecord } from '../ui/Transport';
import { fmtLen, resolveScreen, type PodEnv, type Row, type ScreenRef } from './menus';
import './pod.css';

const VISIBLE_ROWS = 6;
const STEP_DEG = 15; // one wheel "click" per 15° of rotation

type Entry = { ref: ScreenRef; index: number };

function readClicker(): boolean {
  try {
    return localStorage.getItem('aquila.clicker') !== '0';
  } catch {
    return true;
  }
}

function assertNotRecording() {
  if (studio().transport.isRecording || recorder.isRecording()) throw new Error('Stop recording first');
}

// ---- clicker sound (straight to the speakers: never recorded or exported) ----
let clickBuf: AudioBuffer | null = null;
function playClick(strong = false) {
  const ctx = engine.getContext();
  if (!clickBuf || clickBuf.sampleRate !== ctx.sampleRate) {
    const n = Math.round(ctx.sampleRate * 0.004);
    clickBuf = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = clickBuf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3);
  }
  const src = ctx.createBufferSource();
  const g = ctx.createGain();
  g.gain.value = strong ? 0.12 : 0.06;
  src.buffer = clickBuf;
  src.connect(g).connect(ctx.destination);
  src.start();
  try {
    navigator.vibrate?.(strong ? 12 : 4);
  } catch {
    /* not supported */
  }
}

function useRecorderStatus() {
  return useSyncExternalStore(
    (fn) => recorder.subscribe(fn),
    () => recorder.status,
  );
}

export function Pod({ onStudio }: { onStudio: () => void }) {
  const project = useStudio((s) => s.project);
  const transport = useStudio((s) => s.transport);
  const rec = useRecorderStatus();
  const save = useSaveStatus((s) => s.status);

  const [stack, setStack] = useState<Entry[]>([{ ref: { id: 'main' }, index: 0 }]);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [volumeFlash, setVolumeFlash] = useState(0);
  const [projects, setProjects] = useState<PodEnv['projects']>([]);
  const [inputs, setInputs] = useState<MediaDeviceInfo[]>([]);
  const [clicker, setClickerState] = useState(readClicker);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const toastTimer = useRef(0);

  const toast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastMsg(null), 2200);
  }, []);

  const run = useCallback(
    async (label: string, fn: () => Promise<void>) => {
      if (busy) return;
      setBusy(true);
      toast(label);
      try {
        await fn();
      } catch (e) {
        toast(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(false);
      }
    },
    [busy, toast],
  );

  const env: PodEnv = useMemo(
    () => ({
      project,
      projects,
      inputs,
      inputId: rec.deviceId,
      monitor: rec.monitor,
      clicker,
      toast,
      importBeat: () => fileRef.current?.click(),
      exportWav: () =>
        run('Rendering…', async () => {
          const r = await exportMixdown(studio().project);
          toast(r.clipped ? 'Exported (mix clipped!)' : 'WAV exported');
        }),
      exportStems: () =>
        run('Rendering stems…', async () => {
          const n = await exportTrackStems(studio().project);
          toast(`${n} stems exported`);
        }),
      newProject: () =>
        run('New project…', async () => {
          assertNotRecording();
          await flushAutosave();
          engine.stop();
          clearBuffers();
          markUnsaved();
          studio().setProject(newProject());
          await setLastProjectId(null);
          setStack([{ ref: { id: 'main' }, index: 0 }]);
          toast('New project');
        }),
      openProject: (id: string) =>
        run('Opening…', async () => {
          assertNotRecording();
          await flushAutosave();
          engine.stop();
          const p = await loadProject(id, { replaceRegistry: true });
          if (!p) throw new Error('Project not found');
          markSaved(p);
          studio().setProject(p);
          setStack([{ ref: { id: 'main' }, index: 0 }, { ref: { id: 'now' }, index: 0 }]);
          toast(`Opened ${p.name}`);
        }),
      saveNow: () =>
        run('Saving…', async () => {
          await saveNow();
          toast('Saved');
        }),
      setInput: (id: string) => void recorder.openInput(id),
      setMonitor: (on: boolean) => {
        if (on) toast('Use headphones — speakers will feed back');
        void recorder.setMonitor(on);
      },
      setClicker: (on: boolean) => {
        setClickerState(on);
        try {
          localStorage.setItem('aquila.clicker', on ? '1' : '0');
        } catch {
          /* ignore */
        }
      },
      goStudio: onStudio,
    }),
    [project, projects, inputs, rec.deviceId, rec.monitor, clicker, toast, run, onStudio],
  );

  const top = stack[stack.length - 1];
  const screen = resolveScreen(top.ref, env);

  // Load async data when a screen that needs it opens.
  // The mic is held only while the Record / Inputs screens are up (or while recording/monitoring).
  useEffect(() => {
    if (top.ref.id === 'open') void listProjects().then(setProjects);
    if (top.ref.id !== 'inputs' && top.ref.id !== 'record') return;
    const release = recorder.retain();
    let alive = true;
    void (async () => {
      if (!recorder.status.inputOpen) await recorder.openInput();
      if (alive && top.ref.id === 'inputs') setInputs(await recorder.listInputs());
    })();
    return () => {
      alive = false;
      // Deferred so moving between Record and Inputs doesn't close/reopen the mic.
      window.setTimeout(release, 0);
    };
  }, [top.ref.id]);

  // ---------- wheel actions ----------
  const scroll = useCallback(
    (dir: number) => {
      const s = resolveScreen(top.ref, env);
      if (s.kind === 'list') {
        const next = Math.max(0, Math.min(s.rows.length - 1, top.index + dir));
        if (next !== top.index) {
          setStack((st) => [...st.slice(0, -1), { ...st[st.length - 1], index: next }]);
          if (clicker) playClick();
        }
      } else if (s.kind === 'value') {
        const v = Math.max(s.min, Math.min(s.max, +(s.value + dir * s.step).toFixed(4)));
        if (v !== s.value) {
          s.set(v);
          if (clicker) playClick();
        }
      } else {
        // Now Playing / Record: wheel = master volume, like a pocket player.
        const p = studio().project;
        const v = Math.max(0, Math.min(1.2, +(p.masterVolume + dir * 0.02).toFixed(3)));
        if (v !== p.masterVolume) {
          studio().patchProject({ masterVolume: v });
          if (clicker) playClick();
        }
        setVolumeFlash(Date.now());
      }
    },
    [top, env, clicker],
  );

  const select = useCallback(() => {
    const s = resolveScreen(top.ref, env);
    if (clicker) playClick(true);
    if (s.kind === 'list') {
      const row: Row | undefined = s.rows[top.index];
      if (!row || row.disabled) return;
      if (row.open) setStack((st) => [...st, { ref: row.open!, index: 0 }]);
      else if (row.action) void row.action();
    } else if (s.kind === 'value') {
      setStack((st) => (st.length > 1 ? st.slice(0, -1) : st));
    } else if (s.kind === 'record') {
      void toggleRecord();
    } else {
      void togglePlay();
    }
  }, [top, env, clicker]);

  const menu = useCallback(() => {
    if (clicker) playClick(true);
    setStack((st) => (st.length > 1 ? st.slice(0, -1) : st));
  }, [clicker]);

  const playPause = useCallback(() => {
    if (clicker) playClick(true);
    if (studio().transport.isRecording) recorder.stop();
    else void togglePlay();
  }, [clicker]);

  const skip = useCallback(
    (dir: 1 | -1) => {
      if (clicker) playClick(true);
      const p = studio().project;
      const bar = (60 / p.bpm) * 4;
      const pos = engine.getPosition();
      const target = dir > 0 ? (Math.floor(pos / bar + 1e-6) + 1) * bar : pos - Math.floor(pos / bar) * bar > 0.25 ? Math.floor(pos / bar) * bar : Math.max(0, (Math.floor(pos / bar) - 1) * bar);
      engine.seek(Math.min(target, projectLength(p)));
    },
    [clicker],
  );

  // ---------- keyboard ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      const map: Record<string, () => void> = {
        ArrowUp: () => scroll(-1),
        ArrowDown: () => scroll(1),
        Enter: select,
        Escape: menu,
        Backspace: menu,
        ' ': playPause,
        ArrowLeft: () => skip(-1),
        ArrowRight: () => skip(1),
        r: () => void toggleRecord(),
        R: () => void toggleRecord(),
      };
      const fn = map[e.key];
      if (fn) {
        e.preventDefault();
        fn();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [scroll, select, menu, playPause, skip]);

  const status = transport.isRecording ? 'rec' : transport.isPlaying ? 'play' : 'pause';

  return (
    <div className="pod-stage">
      <div className="pod" role="application" aria-label="Aquila click-wheel recorder">
        <div className="pod-screen" aria-live="polite">
          <div className="lcd">
            <div className="lcd-title">
              <span className={`lcd-status ${status}`} aria-label={status}>
                {status === 'rec' ? '●' : status === 'play' ? '▶' : '❚❚'}
              </span>
              <span className="lcd-title-text">{screen.title}</span>
              <span className={`lcd-batt ${save}`} title={`Save: ${save}`}>
                <i />
              </span>
            </div>
            <div className="lcd-body">
              {screen.kind === 'list' && <ListView rows={screen.rows} index={top.index} onPick={(i) => {
                setStack((st) => [...st.slice(0, -1), { ...st[st.length - 1], index: i }]);
              }} />}
              {screen.kind === 'value' && <ValueView {...screen} />}
              {screen.kind === 'now' && <NowView volumeFlash={volumeFlash} />}
              {screen.kind === 'record' && <RecordView volumeFlash={volumeFlash} />}
            </div>
            {toastMsg && <div className="lcd-toast">{toastMsg}</div>}
          </div>
        </div>

        <Wheel onScroll={scroll} onSelect={select} onMenu={menu} onPlay={playPause} onSkip={skip} />
        <div className="pod-badge" aria-hidden="true">AQUILA · REC</div>
      </div>

      <div className="pod-help">
        <span>Drag the wheel in circles</span>
        <span>Center = select · MENU = back</span>
        <span>Keys: ↑↓ Enter Esc Space R</span>
        <button type="button" className="pod-studio-btn" onClick={onStudio}>
          Studio mode ⇄
        </button>
      </div>

      <input
        ref={fileRef}
        type="file"
        accept="audio/*,.mp3,.wav,.ogg,.m4a,.flac"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void run('Loading beat…', async () => {
            await importBeatFile(f);
            toast(`Beat loaded: ${f.name}`);
          });
        }}
      />
    </div>
  );
}

// ---------------- screens ----------------

function ListView({ rows, index, onPick }: { rows: Row[]; index: number; onPick: (i: number) => void }) {
  const start = Math.max(0, Math.min(index - Math.floor(VISIBLE_ROWS / 2), rows.length - VISIBLE_ROWS));
  const visible = rows.slice(start, start + VISIBLE_ROWS);
  return (
    <div className="lcd-list">
      <ul>
        {visible.map((r, i) => {
          const idx = start + i;
          return (
            <li
              key={idx}
              className={`${idx === index ? 'sel' : ''} ${r.disabled ? 'dis' : ''}`}
              onPointerDown={() => onPick(idx)}
            >
              <span className="lbl">{r.label}</span>
              <span className="det">
                {r.checked !== undefined && <span className="chk">{r.checked ? '✓' : ''}</span>}
                {r.detail && <span>{r.detail}</span>}
                {r.chevron && <span className="chev">›</span>}
              </span>
            </li>
          );
        })}
      </ul>
      {rows.length > VISIBLE_ROWS && (
        <div className="lcd-scrollbar">
          <i style={{ top: `${(start / rows.length) * 100}%`, height: `${(VISIBLE_ROWS / rows.length) * 100}%` }} />
        </div>
      )}
    </div>
  );
}

function ValueView({ value, min, max, format }: { value: number; min: number; max: number; format: (v: number) => string }) {
  const f = (value - min) / (max - min || 1);
  return (
    <div className="lcd-value">
      <div className="big">{format(value)}</div>
      <div className="bar">
        <i style={{ width: `${f * 100}%` }} />
      </div>
      <div className="hint">Turn the wheel · center = done</div>
    </div>
  );
}

function VolumeBar({ flash }: { flash: number }) {
  const vol = useStudio((s) => s.project.masterVolume);
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!flash) return;
    setShow(true);
    const t = window.setTimeout(() => setShow(false), 1400);
    return () => window.clearTimeout(t);
  }, [flash]);
  if (!show) return null;
  return (
    <div className="lcd-vol">
      <span>🔈</span>
      <div className="bar">
        <i style={{ width: `${(vol / 1.2) * 100}%` }} />
      </div>
      <span>🔊</span>
    </div>
  );
}

function NowView({ volumeFlash }: { volumeFlash: number }) {
  const project = useStudio((s) => s.project);
  const pos = useStudio((s) => s.transport.position);
  const armed = useStudio((s) => s.transport.armedTrackId);
  const len = projectLength(project);
  const beat = project.tracks.find((t) => t.kind === 'beat');
  const beatClip = beat && project.clips.find((c) => c.trackId === beat.id);
  const takes = project.clips.filter((c) => c.trackId !== beat?.id).length;
  const armedName = project.tracks.find((t) => t.id === armed)?.name ?? '—';
  return (
    <div className="lcd-now">
      <div className="art" aria-hidden="true">
        <span>▲</span>
      </div>
      <div className="meta">
        <b>{project.name}</b>
        <span>{beatClip ? beatClip.name : 'No beat — Beats › Import'}</span>
        <span>
          {takes} take{takes === 1 ? '' : 's'} · {armedName}
        </span>
      </div>
      <div className="prog">
        <div className="bar">
          <i style={{ width: `${Math.min(1, pos / len) * 100}%` }} />
        </div>
        <div className="times">
          <span>{fmtLen(pos)}</span>
          <span>-{fmtLen(Math.max(0, len - pos))}</span>
        </div>
      </div>
      <VolumeBar flash={volumeFlash} />
    </div>
  );
}

function RecordView({ volumeFlash }: { volumeFlash: number }) {
  const isRec = useStudio((s) => s.transport.isRecording);
  const pos = useStudio((s) => s.transport.position);
  const project = useStudio((s) => s.project);
  const armed = useStudio((s) => s.transport.armedTrackId);
  const rec = useRecorderStatus();
  const meterRef = useRef<HTMLDivElement>(null);

  // input meter: 16 LCD segments
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const el = meterRef.current;
      if (el) {
        const lvl = recorder.getLevel();
        const dbv = lvl > 0 ? 20 * Math.log10(lvl) : -60;
        const lit = Math.round(Math.max(0, Math.min(1, (dbv + 48) / 48)) * 16);
        el.style.setProperty('--lit', String(lit));
        el.dataset.clip = dbv > -1 ? '1' : '0';
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const armedName = project.tracks.find((t) => t.id === armed)?.name ?? 'new vocal track';
  return (
    <div className={`lcd-rec ${isRec ? 'on' : ''}`}>
      <div className="rec-top">
        <span className="dot">●</span>
        <b>{isRec ? 'RECORDING' : 'READY'}</b>
        <span className="t">{fmtLen(pos)}</span>
      </div>
      <div className="meter" ref={meterRef} aria-label="Input level">
        {Array.from({ length: 16 }, (_, i) => (
          <i key={i} style={{ ['--i' as string]: i }} />
        ))}
      </div>
      <div className="rec-info">
        <span>→ {armedName}</span>
        <span>
          {project.bpm} BPM · count-in {project.countInBars} · {project.metronome ? 'click on' : 'click off'}
        </span>
        {rec.error && <span className="err">{rec.error}</span>}
        {!rec.inputOpen && !rec.error && <span>Waiting for mic permission…</span>}
      </div>
      <div className="hint">{isRec ? 'Center or ▶❚❚ = stop' : 'Center = start recording · headphones on'}</div>
      <VolumeBar flash={volumeFlash} />
    </div>
  );
}

// ---------------- wheel ----------------

function Wheel(props: {
  onScroll: (dir: number) => void;
  onSelect: () => void;
  onMenu: () => void;
  onPlay: () => void;
  onSkip: (dir: 1 | -1) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ last: number; acc: number; moved: number; x: number; y: number } | null>(null);
  const [pressed, setPressed] = useState<string | null>(null);
  const wheelAcc = useRef(0);

  const angleOf = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return (Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)) * 180) / Math.PI;
  };
  const quadrant = (e: React.PointerEvent) => {
    const a = angleOf(e); // 0 = right, 90 = bottom
    if (a > -135 && a <= -45) return 'menu';
    if (a > -45 && a <= 45) return 'next';
    if (a > 45 && a <= 135) return 'play';
    return 'prev';
  };

  return (
    <div
      className="wheel"
      ref={ref}
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest('.wheel-center')) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { last: angleOf(e), acc: 0, moved: 0, x: e.clientX, y: e.clientY };
        setPressed(quadrant(e));
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const a = angleOf(e);
        let delta = a - d.last;
        if (delta > 180) delta -= 360;
        if (delta < -180) delta += 360;
        d.last = a;
        d.acc += delta;
        d.moved += Math.abs(delta);
        if (d.moved > 8) setPressed(null);
        while (d.acc >= STEP_DEG) {
          d.acc -= STEP_DEG;
          props.onScroll(1);
        }
        while (d.acc <= -STEP_DEG) {
          d.acc += STEP_DEG;
          props.onScroll(-1);
        }
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        drag.current = null;
        setPressed(null);
        if (!d || d.moved > 8) return;
        const q = quadrant(e);
        if (q === 'menu') props.onMenu();
        else if (q === 'play') props.onPlay();
        else if (q === 'next') props.onSkip(1);
        else props.onSkip(-1);
      }}
      onPointerCancel={() => {
        drag.current = null;
        setPressed(null);
      }}
      onWheel={(e) => {
        wheelAcc.current += e.deltaY;
        while (wheelAcc.current >= 40) {
          wheelAcc.current -= 40;
          props.onScroll(1);
        }
        while (wheelAcc.current <= -40) {
          wheelAcc.current += 40;
          props.onScroll(-1);
        }
      }}
    >
      <span className={`wl menu ${pressed === 'menu' ? 'down' : ''}`}>MENU</span>
      <span className={`wl next ${pressed === 'next' ? 'down' : ''}`}>▶▶❙</span>
      <span className={`wl play ${pressed === 'play' ? 'down' : ''}`}>▶❙❙</span>
      <span className={`wl prev ${pressed === 'prev' ? 'down' : ''}`}>❙◀◀</span>
      <button
        type="button"
        className="wheel-center"
        aria-label="Select"
        onClick={props.onSelect}
      />
    </div>
  );
}
