# Project Guidelines — Lean & Clear (Cloud9 × JetBrains Category 3 Booth Mini-Game)

## Core Product Rules
- **100% Offline Booth-Ready:** Never load models, fonts, images, or scripts from external CDNs. MediaPipe `FaceDetector` uses the local WASM files in `/wasm` and `/models/blaze_face_short_range.tflite` from `public/`.
- **Privacy First:** Webcam frames stay strictly in browser memory. Never upload, record, or persist video frames. Always display an on-screen "Camera stays on this device" indicator.
- **Original IP Only:** No Riot Games, VALORANT, or League of Legends names, logos, maps, or artwork. Use original tactical cyber-arcade visuals (Cloud9-inspired electric cyan/navy palette).
- **Zero-Friction Dual Controls:** Primary control is physical webcam head-lean (`LEFT / CENTER / RIGHT`). `A` / `D` keys (and ArrowLeft / ArrowRight) must always work as an instant fallback for judges without webcams or poor booth lighting.

## Architecture & Code Quality
- Keep **pure game/vision math** (smoothing, calibration, hysteresis, scoring, wave scheduling) in pure TypeScript modules with zero DOM/browser dependencies so Vitest can test them deterministically.
- Render with native HTML5 Canvas 2D and create procedural sound effects with the Web Audio API; do not add external audio files.
- Keep the daily leaderboard local. Sync the game and `?board` display with `BroadcastChannel('lean-and-clear-booth')` and the storage-event fallback.
- Preserve the `?lab` vision calibration harness and its local-only asset loading.
- Always run `npm test` and `npm run build` after changes and fix any TypeScript or test errors before finishing.