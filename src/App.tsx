import { Transport } from './ui/Transport';
import { Playlist } from './ui/Playlist';
import { ImportBeat } from './ui/ImportBeat';
import { Mixer } from './ui/Mixer';
import { PresetPicker } from './ui/PresetPicker';
import { BeatFinder } from './ui/BeatFinder';
import { Projects } from './ui/Projects';
import { useAutosave } from './storage/autosave';
import { useEffect } from 'react';
import { engine } from './audio/engine';

export function App() {
  useAutosave();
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
  return (
    <div className="app">
      <header className="app-header">
        <div className="brand" aria-label="Aquila Studio">
          <span className="brand-mark" aria-hidden="true">▲</span>
          {'AQUILA'.split('').map((ch, i) => (
            <span key={i} className="rn" aria-hidden="true">
              {ch}
            </span>
          ))}
          <span className="brand-sub" aria-hidden="true">Studio</span>
        </div>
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
