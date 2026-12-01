import { Transport } from './ui/Transport';
import { Playlist } from './ui/Playlist';
import { ImportBeat } from './ui/ImportBeat';
import { Mixer } from './ui/Mixer';
import { PresetPicker } from './ui/PresetPicker';
import { BeatFinder } from './ui/BeatFinder';
import { Projects } from './ui/Projects';
import { Pod } from './pod/Pod';
import { useAutosave } from './storage/autosave';
import { useCallback, useEffect, useState } from 'react';
import { engine } from './audio/engine';

type Mode = 'pod' | 'studio';

function readMode(): Mode {
  try {
    return localStorage.getItem('aquila.mode') === 'studio' ? 'studio' : 'pod';
  } catch {
    return 'pod';
  }
}

function Brand({ sub }: { sub: string }) {
  return (
    <div className="brand" aria-label={`Aquila ${sub}`}>
      <span className="brand-mark" aria-hidden="true">▲</span>
      {'AQUILA'.split('').map((ch, i) => (
        <span key={i} className="rn" aria-hidden="true">
          {ch}
        </span>
      ))}
      <span className="brand-sub" aria-hidden="true">{sub}</span>
    </div>
  );
}

export function App() {
  useAutosave();
  const [mode, setModeState] = useState<Mode>(readMode);
  const setMode = useCallback((m: Mode) => {
    setModeState(m);
    try {
      localStorage.setItem('aquila.mode', m);
    } catch {
      /* ignore */
    }
  }, []);

  // Build the audio graph (loads worklets) on the first user gesture, so the first Play starts instantly.
  useEffect(() => {
    const warm = () => void engine.ensureGraph().catch(() => {});
    window.addEventListener('pointerdown', warm, { once: true });
    window.addEventListener('keydown', warm, { once: true });
    return () => {
      window.removeEventListener('pointerdown', warm);
      window.removeEventListener('keydown', warm);
    };
  }, []);

  if (mode === 'pod') {
    return (
      <div className="app-pod">
        <Brand sub="Pocket" />
        <Pod onStudio={() => setMode('studio')} />
      </div>
    );
  }

  return (
    <div className="app">
      <header className="app-header">
        <Brand sub="Studio" />
        <button type="button" className="mode-btn" onClick={() => setMode('pod')} title="Switch to the click-wheel recorder">
          ◉ Pocket mode
        </button>
        <Transport />
        <Projects />
      </header>
      <aside className="app-side">
        <section className="side-section">
          <h2>Presets</h2>
          <PresetPicker />
        </section>
        <section className="side-section">
          <h2>Beat Finder</h2>
          <BeatFinder />
        </section>
      </aside>
      <main className="app-main">
        <ImportBeat />
        <Playlist />
      </main>
      <footer className="app-mixer">
        <Mixer />
      </footer>
    </div>
  );
}
