[Live Demo URL] · [3-Minute YouTube Demo]

# Lean & Clear

Lean & Clear is a privacy-first event mini-game built for the Cloud9 × JetBrains Hackathon, Category 3: Event Mini Game. Players peek from cover by physically leaning, tag threats, and compare their left- and right-side reaction times in a fast, booth-friendly round. Its booth-ready build keeps vision assets local and pairs an offline experience with accessible keyboard controls.

## Built for the Booth

- **Webcam lean controls:** physically lean left or right to peek, with `A`/`D` keyboard controls as an immediate fallback.
- **2.5D tactical range:** layered parallax scenery, physical lean tilt, a diegetic cover gauge, charged hostiles, and holographic decoys, drawn with Canvas 2D.
- **Physical cover:** both lanes are dimmed from behind cover, with arrows pointing at active drones; leaning slides the cover aside to reveal one lane and hide the other.
- **Three-phase 45-second loop:** `WARMUP`, `MIND GAMES`, and `CLUTCH TIME` introduce armored drones, jiggle-return bonuses, and Overdrive bursts; Results include left/right reaction metrics and a stat-backed coach archetype.
- **Fair late-round pacing:** at most two hostiles are active at once, cover always blocks fire, and a hit is followed by 650ms of grace.
- **Spatial procedural audio:** offline Web Audio effects pan toward each lane, with a toggleable adaptive pulse.
- **Offline-first privacy:** camera frames stay in browser memory; local WASM/model files and a strict Content Security Policy block external network access.
- **Installable offline PWA:** a standalone landscape manifest and production service worker cache the built app, including WASM and the BlazeFace model, for later launches without Wi-Fi.
- **Telemetry-only highlight:** Results loop the strongest five-second gameplay window without saving any camera image or video, and can export a shareable esports score-card PNG.
- **Live second-monitor board:** open `?board` for the daily leaderboard, archetype titles, and a cyan burst on a new #1; tabs synchronize locally with `BroadcastChannel` and a storage-event fallback.
- **Hidden booth staff controls:** press `Ctrl+Shift+S` to open staff tools for the live board, pro benchmark, CSV export, and daily-board reset/undo.
- **Shortcuts:** `M` toggles sound, `F` flips webcam lean directions, and `R` restarts the highlight replay on Results; controls ignore keys typed into text fields.
- **Vision calibration harness:** open `?lab` to inspect camera tracking and run the lean calibration test.

## Run Locally

From the project directory, run these three commands:

```bash
npm install
npm run dev
npm test
```

Vite prints the local URL (usually `http://localhost:5173`). Camera access is available on `localhost` and on HTTPS deployments; allow camera permission when prompted. Keyboard play does not require a camera.

## Static Deployment

The repository includes Vercel and Netlify settings for `npm run build` and the `dist/` output directory. Deploy the repository root with either provider; no server-side runtime or external model CDN is required. The build prepares a content-versioned service-worker cache for every file in `dist/`, including `/wasm/*` and `/models/blaze_face_short_range.tflite`. On HTTPS or localhost, let the first production visit finish caching; later launches can use the installed app with Wi-Fi disabled. For a disconnected booth's first launch, serve the built files from a local static server.

## JetBrains Tooling

- **WebStorm:** TypeScript project editing, terminal, and local Vite development.
- **JetBrains Air:** assisted browser and workflow checks during iteration.
- **Junie:** AI-assisted implementation and code review, guided by the repository's `.junie/guidelines.md`.

## Verification

The current suite contains **138 passing tests across 18 files**. `npm run build` runs TypeScript checking, Vite production bundling, and offline precache generation.

## Booth Playtest Results

Fill this in after a 10–15 person playtest; no playtest results are claimed yet.

| Measure | Result |
| --- | --- |
| Participants | `[add count]` |
| Players who completed a round | `[add count / total]` |
| Preferred controls (webcam / keyboard) | `[add result]` |
| Webcam tracking feel (lag / jitter) | `[add observations]` |
| Dim-light and bystander behavior | `[add observations]` |
| Player feedback / changes to make | `[add notes]` |