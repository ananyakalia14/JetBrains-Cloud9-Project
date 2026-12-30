# AI Workflow Story: Lean & Clear

I built Lean & Clear, a 45-second lean-to-peek booth game, by myself, with Junie doing the implementation. I worked in WebStorm and ran my agent sessions in JetBrains Air. This is what worked, what went wrong, and what I learned.

## One phase at a time

I did not ask for the whole game in one prompt. I started with the lean maths and a test harness, then the 45-second rules, then presentation, booth hardening and the extra features. Each request named its files and ended with `npm test` and `npm run build`. The harness from day one is still there at `?lab`.

Every session read `.junie/guidelines.md`: no outside assets, camera frames stay in memory, no Riot material, keyboard play always works, and game and vision maths stay free of the DOM. The last rule paid off most. Because the engine takes time and randomness as inputs, a test can play 50 full rounds in under a second.

A guideline is a request, not a guarantee. The offline rule needed something that enforces it.

## Where checking changed the game

**A library was phoning home.** A browser check showed MediaPipe trying to send logs to `odml.pa.googleapis.com`. My own code made no such call. A self-only Content Security Policy in `index.html` now blocks it, and a test checks the policy. The address is still inside the library bundle; the browser refuses the connection.

**Spam-clicking won.** A scripted round scored 3,910 points at 7% accuracy because missing was free. A 220 ms shot cooldown and a miss penalty fixed it. Later tuning softened the penalty to 20 points and kept your streak through a single miss.

**Doing nothing won too.** Decoys paid a bonus for being ignored, even by someone who never left cover. In a 500-round simulation with no input, the median score was 550. Now you only earn it if you are looking at the decoy's lane when it leaves, and a round with no input scores zero. The coach also stopped calling those players "trigger happy".

**Standing still passed calibration.** A minimum lean distance, meant to help subtle leaners, was being applied to people who had not moved at all. Calibration now rejects that, asks for a bigger lean once, and then offers the keyboard.

**The first tracker was the wrong tool.** I began with `FaceLandmarker`, which computes 478 points per face when the game only needs to know where a head is. I moved to the BlazeFace `FaceDetector`, about 230 KB, and added a 180 ms hold so a blurred frame does not snap you back to cover.

**Late rounds collapsed.** Too many drones fired at once. After capping hostiles at two and adding a short grace period after a hit, a simulated novice lost points in the final 15 seconds in 4 of 300 rounds, down from 144.

**An unattended booth is its own test.** A dedicated audit found startup and shutdown races with the camera, held keys carrying across screens, duplicate score submits and audio that was never released.

## Fairness needed more than a seed

For "Challenge a Friend", the obvious plan was to reuse the random seed. That does not work here: how many random numbers the engine draws depends on what the player does, so two players drift apart. Instead the engine records each drone as it appears and replays that list. A test gives the second player a different random source and three different play styles, and requires identical drones.

## What agents did, and what they could not

Junie was quick at turning a specification into code and tests, tracing what the browser was actually doing, and finding lifecycle bugs. Screenshots caught things tests could not, such as the live board overflowing a 1080p screen and a banner covering the round timer.

The limits are just as real. A fake camera proves the model loads, not that a shoulder movement feels right. Simulated players do not get confused. My tests cover rules and data, not hours of camera and GPU use. Lean feel, pacing, booth ergonomics and what a stranger understands in three seconds are human calls, and they are why the playtest table in the README is filled only from real sessions.

My takeaway: give agents narrow phases and measurable limits, turn invariants into tests, and keep "the tests pass" separate from "people enjoy it".
