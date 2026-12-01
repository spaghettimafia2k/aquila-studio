# Aquila Studio ▲

A browser music studio. Import a beat, record your vocals over it, mix, and export a WAV, all in the browser. Nothing is uploaded to a server. It installs as an app (PWA) and works offline after the first load.

## Features

- **Import Beat**: load an MP3/WAV/OGG/M4A beat file from your device.
- **Record vocals**: record multiple takes over the beat (microphone via Web Audio / AudioWorklet).
- **Timeline**: FL-style playlist with waveforms, drag/trim clips (snap to beat), loop region, take lanes (each overlapping take goes on a new vocal track).
- **Recording**: count-in, metronome, mic select, input meter, latency offset, optional monitoring through the FX chain.
- **Auto-tune**: real-time pitch correction (YIN + PSOLA AudioWorklet), key/scale aware, presets: Natural, Light, Hard Tune, Melodic Trap.
- **Mix presets by record type**: Rap/Trap, Melodic Rap, R&B/Soul, Pop, Rock, Drill, Afrobeat, Podcast/Voice-over, Acoustic. One click sets the whole vocal chain and beat level.
- **My presets (favorites)**: save your current vocal + beat settings as a preset, star, rename, apply in one click (also in Pocket mode), and export/import them as a `.json` file to move them to another device.
- **Mixer**: strips with meters, fader, pan, mute/solo and insert FX: EQ, compressor, de-esser, saturation, delay, reverb, auto-tune. Master limiter.
- **Projects**: work is autosaved locally (IndexedDB) and stays in your browser.
- **Export**: WAV mixdown (16/24-bit), stems, and `.aquila` project backups.
- **Beat Finder**: genre chips (Trap, Boom Bap, Drill, R&B, Afrobeat, Lo-fi, Pop, Reggaeton, Melodic, Jersey Club) that open a YouTube search for free type beats. You can also paste a YouTube link to preview it and save beats with BPM/key notes. No API key is needed.
- **Installable / offline**: PWA with an app-shell cache.

## Keyboard

Space = play/stop, R = record, Home = return to start, Delete = remove selected clip, Ctrl+wheel = zoom, Shift+drag ruler = loop.

## Run locally

Requires Node.js 20+ (22 recommended).

```bash
npm install
npm run dev        # http://localhost:5173
```

Other scripts:

```bash
npm run build      # type-check + production build into dist/
npm run preview    # serve the built app
```

Microphone access needs a secure context: `localhost` or HTTPS.

## Deploy to GitHub Pages

1. Create a new repository on GitHub (for example `aquila-studio`).
2. Push this project to the `main` branch:
   ```bash
   git init
   git add .
   git commit -m "Aquila Studio"
   git branch -M main
   git remote add origin https://github.com/<you>/aquila-studio.git
   git push -u origin main
   ```
3. On GitHub, open **Settings → Pages → Build and deployment → Source** and select **GitHub Actions**.
4. The workflow `.github/workflows/deploy.yml` builds the app with `BASE_PATH=/<repo-name>/` and deploys it. The site will be at `https://<you>.github.io/<repo-name>/`. To redeploy by hand, use **Actions → Deploy to GitHub Pages → Run workflow**.

For a user/organization site (`<you>.github.io`) or a custom domain, set `BASE_PATH` to `/` in the workflow.

## About beats and licenses

Aquila **cannot take audio from YouTube**, and it does not try to. Beat Finder only helps you find and preview beats. To use a beat:

1. Open the video and find the producer's **free download link** (it is usually in the description).
2. **Read the license.** Many "free" beats are *free for non-profit use only* and require you to **credit the producer** (for example "prod. by …"). Releasing a song for money (streaming, sales) usually needs a paid lease or an exclusive license.
3. Download the file and load it with **Import Beat**.

You are responsible for following each producer's terms.

## Tech

React 18 + TypeScript + Vite 5, Zustand, IndexedDB (`idb`), Web Audio + AudioWorklet, `vite-plugin-pwa` (Workbox).

## Roadmap

- Desktop app with **Tauri** (native file access, lower-latency audio I/O)
- Vocal doubler, stereo auto-tune output
- Punch-in recording and take comping
- MP3 export
- Fades, split, undo/redo, multi-select
- Time signatures other than 4/4
