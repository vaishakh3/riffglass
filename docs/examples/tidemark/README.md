# Tidemark

A time trial through Caldera Strait. The same Riffglass project builds an offline browser game, a five-model kit and two films. All geometry, skies, water, sound effects and music come from the three source files here.

![The Kestrel at the Tidemark start screen](opening.jpg)

## Play

From the repository root, after installing the project dependencies with `npm ci --ignore-scripts`, run

```sh
cd docs/examples/tidemark
node ../../../bin/riffglass.mjs build
```

Open `build/play/tidemark.html` from disk. That generated file has no server or asset dependencies. On a slower device try **Settings → Resolution → 640 × 360**. The type and the controls keep their own resolution.

| Input | Action |
| --- | --- |
| Left and right arrows | Steer. Release a little before a gate to allow for drift. |
| Up or down arrow | Accelerate or brake. The boat cruises if neither is pressed. |
| Space | Spend boost. Braking cancels boost. |
| Escape | Pause, change controls, manage saves or download the run. |

The orange pointer shows your line across the channel. Place it inside the mint section when crossing. Each gate gives 2.25 metres on either side of the centre. Clean gates recharge boost. A miss slows the boat and adds two seconds. The game scores the point where the boat crossed the plane, even if the boat has moved outside the gate by the end of that tick.

| Medal | Total time including penalties |
| --- | --- |
| Gold | Under 15 s and all nine gates |
| Silver | Under 20 s |
| Bronze | Under 27 s |

Personal bests use unrounded times. Start from the beginning to set one. Continuing a save is a practice run.

## Render the recorded route

Run these commands from this directory. The supplied [trial.json](trial.json) contains 486 ticks of keyboard input at 30 Hz. The last gate is crossed during tick 390, at 12.98 seconds. Keep the last 96 ticks for the coast and the result screen.

```sh
node ../../../bin/riffglass.mjs capture Tidemark --input trial.json --out takes/trial.take
node ../../../bin/riffglass.mjs render Strait --check
node ../../../bin/riffglass.mjs render Strait --frame 97 --size 960x540
node ../../../bin/riffglass.mjs render Strait --audio-only --stems --loudness=-16
```

The capture prints a replay path under `takes/objects/`. Pass that path to `node ../../../bin/riffglass.mjs replay Tidemark` to check the full trajectory. To use your own run, finish a race and choose **Saves & recording**. Put the downloaded inputs in this project and substitute their filename for `trial.json` in the capture command. Use the same source and toolchain as the game you played. The supplied script omits build identifiers so it can be exercised on each new compiler build.

The movie uses finish and gate events, so a partial run will fail the edit. The supplied cameras are choreographed for the recorded racing line. Wider turns may need different keys to keep the boat in view.

The final render needs FFmpeg and a WebGL2-capable Chromium executable. Substitute its absolute path for `$RIFFGLASS_CHROME` or export that variable. For a quick preview, use `--preset proxy` and omit `--temporal` and `--shutter`.

```sh
node ../../../bin/riffglass.mjs render Strait --renderer webgl --chrome "$RIFFGLASS_CHROME" \
  --preset 1080p --temporal 6 --shutter 72 --stems --loudness=-16
```

The 12-second cut runs at 24 fps. It contains 288 frames and 576,000 stereo sample frames. Its four audio buses carry the game, the melodic score, percussion and air. The `Hangar` target gives a separate three-second model inspection without requiring a recording.

## Change the world

- [boats.rg](boats.rg) describes the Kestrel by lofting cross-sections. Edit a station on the hull to change both exported mesh densities. The bow faces negative Z and the waterline is at Y = 0.
- [course.rg](course.rg) makes the gates, viaduct, moving train, turbines and coast. Short tapered pieces of foam expand and fade in world space along the last fourteen poses.
- [main.rg](main.rg) contains the pilot system, scoring, music, title, HUD, capture inputs and camera edit. The boats share a named rig and a canopy socket. The game uses a plane with animated normals and a reflection. The film replaces that plane with a simulated surface disturbed along the recorded boat path. Its slow-motion shot interpolates poses between ticks while percussion stays on the 120 BPM clock.

| File under `build/models/` | Use |
| --- | --- |
| `racer.glb` | Game hull, 2,944 triangles |
| `kestrel.glb` | Close-up hull, 12,048 triangles |
| `gate.glb` | Standard hoop and footings |
| `turbine.glb` | Fixed support |
| `blades.glb` | Rotor, with its origin at the hub |

From the repository root, `node --test test/tidemark.test.mjs` checks gate and penalty logic, the race, replay checkpoints, 576 line-of-sight samples against the gate frames and posts, the wave path, package size and the five GLBs with the Khronos validator.

Run `npm run verify:tidemark -- --chrome "$RIFFGLASS_CHROME" --pictures` from the repository root to drive the exported HTML offline. It presses the keys, downloads the browser recording, captures and replays the download, and compares both channels of every played Web Audio buffer with the take. The report and optional screenshots go to `build/tidemark/`. The clock is simulated. This test measures correctness only.

On a WebGPU-capable browser, append `?renderer=webgpu` to the game URL to opt into WebGPU. The default renderer still works where WebGPU is unavailable. Run the same race and enforce WebGPU throughout with

```sh
npm run verify:tidemark -- --webgpu --pictures --out build/tidemark-gpu
```

The automated check requires Chromium and WebGPU support on local files. It fails if the player falls back at the title or after any of the 25 input commands.
