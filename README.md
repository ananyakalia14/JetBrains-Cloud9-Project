**Live demo:** [Live Demo URL] · **Video (under 3 minutes):** [3-Minute YouTube Demo]

# Lean & Clear

A 45-second booth game for the Cloud9 × JetBrains Hackathon (Category 3: Event Mini Game). You lean your real body to peek out from cover, click the red drones, leave the cyan decoys alone, and find out which side you react faster on.

![A round in progress: two hostile drones in the left lane, one locking its laser on the cover](docs/screenshots/gameplay.jpg)

## Who this is for and why

Event booths get people who have half a minute, have never seen the game, and often have friends waiting. So the game has to explain itself on its start screen, finish quickly, and give onlookers something to watch. It also has to work on unreliable venue Wi-Fi, and nobody should have to wonder where their camera picture goes.

## How to play

1. **Lean** left or right to uncover that lane (or hold `A` / `D`).
2. **Click** red drones before they fire.
3. **Don't click** cyan decoys. Watch one until it leaves for a discipline bonus.

Standing in cover is always safe, but it scores nothing.

| Start screen | Score card |
| --- | --- |
| ![Start screen with the three steps and both play buttons](docs/screenshots/start.jpg) | ![Score card with reaction times, coach line and replay](docs/screenshots/results.jpg) |

The screenshots come from scripted keyboard rounds in a headless browser, so the scores in them are not from real players.

## Features

- **Webcam leaning with a keyboard fallback.** A short calibration learns your lean. If you barely move, it asks you to lean further, then offers the keyboard.
- **Three phases.** `WARMUP`, `MIND GAMES` (armored drones, jiggle-peek bonus) and `CLUTCH TIME` (double-point Overdrive drones).
- **Challenge a Friend.** The next player gets the same drones at the same times, with your score to beat.
- **Live booth board.** Open `?board` on a second monitor for the daily top 10, and the current player's score, streak, time left and pace against the pro or today's leader.
- **Fair comparison.** Every score is labelled webcam or keyboard.
- **Score card.** Left and right reaction times, a coaching line, a five-second replay drawn from numbers only, and a PNG to take away.
- **Private and offline.** Camera frames stay in browser memory, a strict Content Security Policy blocks outside connections, and after one visit the app launches with Wi-Fi off.
- **Staff tools.** `Ctrl+Shift+S` sets a pro benchmark, exports CSV, and resets or restores the day's board.
- **Shortcuts.** `M` sound, `P` pulse, `F` flip left and right, `R` restart the replay.

![The second-monitor board during a round](docs/screenshots/live-board.jpg)

## Run locally

```bash
npm install
npm run dev
npm test
```

Open the URL Vite prints (usually `http://localhost:5173`). Browsers allow the camera only on `localhost` or HTTPS.

## Deploy and booth setup

Vercel and Netlify settings are included: build with `npm run build`, publish `dist/`. No server code or outside model host is needed.

- Load the page once while online and let it cache before taking the booth offline.
- Run the board in the same browser on the same computer as the game. Scores belong to the address, so keep one URL and port for the whole event.
- Players should be within about 2 m of the camera.

## Methodology

- **Tools.** I wrote and ran the project in **WebStorm** (editor and terminal), ran my agent sessions in **JetBrains Air**, and used **Junie** to implement and check the work.
- **Small phases.** Each request named one feature area and ended with `npm test` and `npm run build`.
- **Standing rules.** [`.junie/guidelines.md`](.junie/guidelines.md) holds the rules every session had to keep: offline only, camera frames never saved, original art and names, keyboard fallback, and game logic with no DOM.
- **Testable core.** Rules take time and randomness as inputs, so 45-second rounds run instantly in Vitest.
- **Checks.** 171 tests in 23 files cover the logic, including 50 rounds back to back. Layout, offline launch and the two-window board were checked in headless Chrome with a fake camera.

The full story is in [AI_WORKFLOW_STORY.md](AI_WORKFLOW_STORY.md). Asset sources are in [CREDITS.md](CREDITS.md).

## Playtest results

Not recorded yet.

| Measure | Result |
| --- | --- |
| Participants | — |
| Completed a round | — |
| Preferred controls (webcam / keyboard) | — |
| Webcam tracking feel | — |
| Dim light and bystanders | — |
| Changes made from feedback | — |

## Licence

[MIT](LICENSE) for the code. Third-party files keep their own terms, listed in [CREDITS.md](CREDITS.md).
