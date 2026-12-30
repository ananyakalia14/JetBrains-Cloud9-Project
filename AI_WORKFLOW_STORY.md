# AI Workflow Story: Lean & Clear

Lean & Clear is a 45-second Cloud9 × JetBrains Category 3 booth game. Players lean to peek, tag hostiles, ignore decoys, and compare lane reaction times. This account distinguishes checked-in behavior from workflow and physical-booth details the repository cannot prove.

## Focused phases instead of one large prompt

The build was divided into small phases with named files and test/build exit criteria. The structure shows the sequence: `src/vision/leanMath.ts` and `src/vision/leanTracker.ts` support `?lab`; `src/game/gameEngine.ts` owns deterministic rules; `src/game/renderer.ts` and `src/game/audio.ts` handle presentation; later modules add fairness, leaderboard sync, endurance, replay, and score-card export. Each phase was easier to inspect than a one-shot app generation.

The workflow used WebStorm, Junie, and JetBrains Air for implementation and browser checks, as reported by the builder. Source files verify the result, not which UI was used for each action. `.junie/guidelines.md` supplied constraints across sessions.

## Standing rules

`.junie/guidelines.md` fixes the invariants: no CDN assets, camera frames stay in memory, no Riot IP, keyboard fallback, and DOM-free game/vision math. `src/game/audit.test.ts` checks the self-only CSP; Vitest checks core logic without a camera.

Pure modules paid off most: injected time and RNG make the game loop and 50-round endurance test deterministic.

A guideline is not enforcement: originality still needs review, and offline behavior needed a CSP.

## Four catches

### 1. Silent telemetry

Browser validation caught MediaPipe attempting to send logs to `odml.pa.googleapis.com`. `index.html`'s self-only `connect-src` blocks it, though the hostname remains in the dependency bundle. `src/game/audit.test.ts` checks the policy. Offline behavior is enforced at the browser boundary, not assumed from app code.

### 2. Spam-clicking won

A scripted round scored **3,910 points at 7% accuracy** because misses were free. The fix added a 220ms cooldown, a miss penalty, a streak reset, and a zero score floor before the leaderboard existed. Later tuning in `src/game/gameEngine.ts` made a miss cost 20 points and break the streak only on the second in a row; `src/game/gameEngine.test.ts` covers those rules.

### 3. The webcam felt slow

The initial tracker used 478-landmark `FaceLandmarker`; `src/vision/leanTracker.ts` now uses BlazeFace `FaceDetector`, the largest face box, 480×360 video, and GPU with CPU fallback. `src/vision/leanMath.ts` uses 0.6 smoothing, 38%/20% hysteresis, and a 180ms dropout hold. The repo has no physical-camera record or latency measurements, so I can't claim a human test proved the old detector lagged. The local model is about 230 KB.

A fake-camera pattern was detected at 0.4 confidence, so the threshold is now 0.55.

### 4. The blind audit

The unattended-booth audit fixed startup/shutdown races, lost camera tracks, held keys crossing screens, duplicate submits, audio cleanup, HiDPI alignment, and board lifecycle. The audit is documented; I don't label it multi-agent because the repo can't verify that.

`src/game/endurance.test.ts` simulates 50 rounds against fresh engines and checks leaderboard ordering, CSV, and reset undo. It does not simulate eight hours of camera, DOM, or GPU use.

The current suite has **138 passing tests in 18 files**. That is automated coverage, not an eight-hour soak result.

## The later booth features

Later phases added the 2.5D range, lane-panned procedural audio, and the adaptive pulse (`renderer.ts`, `audio.ts`). `gameEngine.ts` runs `WARMUP`, `MIND GAMES`, and `CLUTCH TIME` with armored and Overdrive targets. `replay.ts` stores numeric telemetry only and selects a five-second highlight; `scoreCardExport.ts` creates a 1080×1350 PNG without camera imagery. The live board shows archetypes and bursts cyan for a new #1.

The PWA manifest requests standalone landscape display. Production-only registration and `prepare-pwa.mjs` cache the built app, local model, and WASM. The first HTTPS/localhost visit must finish caching; a never-loaded hosted site is not available offline.

## What agents did, and what they couldn't

Agents were fast at implementing specs, adding tests, tracing network behavior, and finding lifecycle bugs. A browser screenshot caught the top-10 board overflowing at 1920×1080. Logic is assertable in Vitest; canvas and browser behavior need visual checks.

Agents cannot judge real lean feel. A fake feed proves model loading, not whether a shoulder movement registers naturally. Pacing, lighting feedback, player comfort, and staff recovery are human calls; no real-camera, dim-light, second-monitor, or 10–15 person playtest is recorded here.

Calibration is forgiving enough that standing still can pass. Real lighting, unplug recovery, long soak, and event setup remain unverified; the README playtest table is blank.

My takeaway: use narrow phases and measurable limits, automate invariants where possible, and keep "tests pass" separate from "people enjoy playing it." Agents accelerate implementation; people still judge whether the booth is comfortable and fun.
