<div align="center">

# ◈ Riffglass

**One typed source for procedural assets, playable games, films, and the files you deliver.**

A statically typed creative programming language and toolchain. Model a vehicle, drive it in a browser and cut a film from the recording in the same project.

[![Conformance](https://github.com/vaishakh3/riffglass/actions/workflows/ci.yml/badge.svg)](https://github.com/vaishakh3/riffglass/actions/workflows/ci.yml)
[![Toolchain](https://img.shields.io/badge/toolchain-0.1.0-caff69)](package.json)
[![Node](https://img.shields.io/badge/Node.js-22%2B-302343)](package.json)

![Four frames drawn by Riffglass: a box over a moving sea at sunset, hazy red hills, a pool with colliding ripples and floating balls, and the Scout rover from the Rover Rally sample](docs/media/showcase.png)

[**Run the demo**](#run-the-demo-rover-rally) · [**Open Studio**](#open-studio) · [**Compare with Three.js**](#measured-against-threejs) · [**Connect an agent**](#connect-an-agent) · [**Read the language**](docs/language.md) · [**See the action plan**](docs/release/plan.md)

</div>

Every frame above is drawn from a short Riffglass source in this repository: [the sea](docs/examples/ocean.rg), [the hills](docs/examples/terrain.rg), [the pool](docs/examples/pond.rg) and [the Rover Rally sample](templates/rover-rally). The first three are rebuilds of Three.js examples (`webgl_shaders_ocean`, `webgl_geometry_terrain`, `webgl_gpgpu_water`); none matches its original yet, and [what each has and lacks](docs/release/evidence.md) is written down.

## What you write

A sea that moves, mirrors the scene and carries drifting ripples is two declarations:

```riffglass excerpt=docs/examples/ocean.rg
const water = sheet(1000m, 1000m, 128, 128).paint("#001e0f").material(0.0, 0.08).mirroring().drifting(fine)
const sea = water.waving([
    wave(60m, 0.8m, 20deg, 0.6),
    wave(31m, 0.5m, 65deg, 0.6),
    wave(18m, 0.3m, 340deg, 0.5),
    wave(9m, 0.15m, 110deg, 0.5)
])
```

Lengths, angles and times are typed, so `30m + 2s` is a compile error with a line number, not a wrong picture.

## What it makes

| From one project | You get |
| --- | --- |
| **Assets** | Procedural meshes, [programmable materials](docs/fields.md) and textures, exported as validated GLB, sprite atlases and PNG |
| **Scenes** | Lit 3D scenes with sun shadows, lamps, haze, a computed sky, water that mirrors, ripples and bounces off walls, terrain raised from noise |
| **Games** | 2D and 3D browser games, WebGL2, optional [WebGPU stages](docs/webgpu.md), software fallback, keyboard, gamepad and touch |
| **Films** | Shots cut on typed events from a recorded game, real footage, subtitles and audio, delivered as H.264/AAC MP4 or PNG and WAV |
| **Tools** | Studio (a local editor with a timeline), a VS Code extension, a browser playground, and an MCP server for coding agents |

The software renderer and WebGL draw the same picture from the same source, so a film frame is reproducible on a machine without a graphics card.

**Rover Rally** is the sample project that exercises all of it: it builds a procedural rover and a pair of browser games, the race emits typed checkpoint events, and a film uses an event to decide exactly when to cut. It is one example, not what the language is for.

[**Pelagic**](docs/examples/pelagic/README.md) turns a swim through an underwater reef into a 14-second film. Three young rays respond to your call. Seven moving shots follow the family home, and the [framing check](docs/render-quality.md#check-the-framing) finds scenery between the camera and the guide.

[![Pelagic underwater game](docs/examples/pelagic/opening.jpg)](docs/examples/pelagic/README.md)

[**Tidemark**](docs/examples/tidemark/README.md) builds an offline hydrofoil slalom, five glTF models and a 12-second film from a keyboard recording. The film cuts on gate events, replaces the racing mesh with a higher-detail hull and drives the simulated water from the recorded path. [Play or render the supplied run](docs/examples/tidemark/README.md#play).

[![Tidemark on Caldera Strait](docs/examples/tidemark/opening.jpg)](docs/examples/tidemark/README.md)

[Atelier](docs/examples/atelier.rg) lights a studio with a single emissive panel. The [film path tracer](docs/path-tracing.md) follows the light between the walls, brass and painted surfaces. It also works on a recorded 3D game.

[Solstice](docs/path-tracing.md#solstice) moves from orange blossoms to a bottle of amber perfume. Its five-second film, three stereo stems and reusable glTF model come from [one source file](docs/examples/solstice.rg).

[Meridian](docs/examples/meridian.rg) is a four-second study of a moving brass orrery. Its [lens and focus controls](docs/render-quality.md) work on animated scenes and recorded 3D games. The camera sees behind foreground edges as it moves across the aperture.

## Measured against Three.js

The [action plan](docs/release/plan.md) lists the picture, timing, asset, determinism and creator targets. The latest [terrain](docs/benchmarks/README.md#matched-terrain) and [clear coat](docs/benchmarks/README.md#clear-coat-and-environment-lighting) comparisons measure image agreement with r187.

[Saffron Court](docs/benchmarks/README.md#a-moving-camera-in-saffron-court) uses a moving camera and 233 objects. In ten paired runs on Chromium 159 with **software WebGL**, Riffglass took 72.42 vs 105.78 ms at the median and 92.75 vs 136.05 ms at p95, including readback at 640 × 360. The five image comparisons differed by 0.95–1.73 RGB levels out of 255 on average. The [report](docs/benchmarks/court.json) includes all runs. This measures throughput on one level. Hardware play at 60 Hz still needs testing.

### Browser games

Riffglass runs the 3D chase and 2D sprite views in WebGL2 with a software fallback. Each Riffglass and Three.js pair draws the same batched geometry, shaders, camera and poses. **Riffglass had lower p95 CPU submission in all three profiles.** Both stayed at a 16.670 ms p95 frame interval, with zero intervals over 20 ms in 718 samples per engine and profile.

| Profile | CPU p95, Riffglass / Three.js | GPU p95, Riffglass / Three.js | Draw calls / triangles |
| --- | ---: | ---: | ---: |
| 2D top-down, 640 × 360 | **0.065 / 0.265 ms** | 0.277 / 0.546 ms | 1 / 552 |
| 3D chase, 640 × 360 | **0.080 / 0.450 ms** | 0.324 / 0.286 ms | 1 / 1,450 |
| 3D chase, 1920 × 1080 | **0.085 / 0.255 ms** | 0.910 / 1.161 ms | 1 / 1,450 |

![Matched Rover Rally chase frames drawn by Riffglass WebGL2 and Three.js r187](docs/benchmarks/rover-rally-webgl2.png)

<details>
<summary>See the top-down comparison</summary>

![Matched top-down Rover Rally frames with the same procedural rover sprite atlas](docs/benchmarks/rover-rally-top.png)

</details>

Every RGB pixel matched across the five sampled frames in each profile, covering **12,672,000 pixels**. Measurements came from headless Chrome 158 on an Apple M1 Max using ANGLE Metal and Three.js r187. These results cover Rover Rally’s batched scenes. [Methodology](docs/benchmarks/README.md) · [Top-down samples](docs/benchmarks/rover-rally-top.json) · [Chase samples](docs/benchmarks/rover-rally-webgl2.json) · [1080p samples](docs/benchmarks/rover-rally-1080p.json)

### Static GLB export

The specialized indexed GLB encoder uses the same prepared geometry as Three.js’s `GLTFExporter`. Every file passed Khronos validation and reloaded through Three.js’s `GLTFLoader` with identical triangles, vertex normals, and material values.

| Asset | Triangles | Riffglass p95 | Three.js p95 | Riffglass / Three.js bytes |
| --- | ---: | ---: | ---: | ---: |
| Gate | 36 | **0.014 ms** | 0.068 ms | 2,716 / 2,824 |
| Game rover | 284 | **0.036 ms** | 0.218 ms | 16,580 / 16,840 |
| Cinematic rover | 796 | **0.026 ms** | 0.224 ms | 38,084 / 38,348 |
| 24-rover batch | 19,104 | **0.182 ms** | 3.559 ms | 850,112 / 850,388 |

These timings cover in-memory encoding of static meshes. Preparation, disk writes, textures, and animations fall outside this fixture. [Asset export methodology](docs/benchmarks/README.md#static-glb-export) · [Raw asset samples](docs/benchmarks/glb-export.json)

The named Creek and Canal bridges encoded at **0.032 ms and 0.021 ms p95** in Riffglass, compared with **0.177 ms and 0.141 ms p95** in Three.js r187 on Apple M1 Max. Both exporters reloaded with identical named material keys, triangle positions, normals, and material values. [Named bridge methodology](docs/benchmarks/README.md#named-bridge-glb-export) · [Raw samples](docs/benchmarks/named-glb-export.json)

### Film frame delivery

[Delivering Saffron Court with sound](docs/benchmarks/README.md#delivering-saffron-court-with-sound) took 21.77 seconds with Riffglass and 30.52 with Three.js in chronological order. Requesting all 240 frames in shuffled order took 21.75 and 31.18 seconds. These five-block comparisons used the same warm 640 × 360 software WebGL setup above, including PNG verification, stereo mixing and H.264/AAC encoding. Each renderer produced its own byte-identical MP4 across all 20 deliveries.

The [movie verifier](docs/render-quality.md#check-the-finished-movie) checked all 624 frames of three 1080p exports, with [mean SSIM from 0.9938 to 0.9974](docs/benchmarks/README.md#checking-encoded-movies). It measures what encoding changed and checks file hashes, frame times and stereo audio.

Both WebGL pipelines exported the same 90 checkpoint PNGs in sequence and in shuffled order. The GPU mode of the Riffglass CLI also resumed an interrupted sequence and encoded a three-second H.264/AAC movie with the checkpoint on frame 30.

| Film profile | Riffglass | Three.js |
| --- | ---: | ---: |
| 640 × 360 render and PNG throughput | 173.8 fps | 166.4 fps |
| 1920 × 1080 render and PNG throughput, one context | 36.9 fps | 36.8 fps |
| 1920 × 1080 verified PNG throughput, two contexts | 56.0 fps | 55.4 fps |

The timed stage covers GPU drawing and browser PNG capture. The two-context run also includes hashing and capture-context initialization. At 1080p the pipelines delivered essentially the same throughput. [Film methodology](docs/benchmarks/README.md#film-frame-delivery) · [360p samples and frame hashes](docs/benchmarks/checkpoint-film.json) · [1080p samples and frame hashes](docs/benchmarks/checkpoint-film-1080p.json) · [Matched two-context run](docs/benchmarks/checkpoint-film-dual-context.json)

**Full 1080p delivery took 4.55 s median** across three fresh runs on Apple M1 Max, including BT.709 conversion and H.264/AAC encoding. Verified re-delivery took **67 ms median**. The warm runs verified all 90 PNGs and the published WAV and MP4 by SHA-256. All six deliveries returned the same movie bytes. [Raw timings, codec checks, and movie hashes](docs/benchmarks/delivery-cache-bt709.json)

| Asset-to-film check | Measured result |
| --- | --- |
| Change one wheel radius | 9 artifacts change, including both game packages and an authored trailer frame |
| Rebuild after the edit | 19.6 ms median / 20.8 ms p95 over 12 timed edits |
| Validate all 3 GLB exports | 0 errors, 0 warnings from Khronos glTF Validator |
| Seek the recorded checkpoint shot | All 90 PNGs match when sampled out of order. The event lands on frame 30. |

The edit timing covers the automated Riffglass build and one authored frame. The PRD’s paired creator comparison against a Three.js and media workflow is still open. [Production checks](docs/benchmarks/README.md#asset-and-production-checks)

### Authored 3D scenes and instancing

At 1080p on the same M1 Max, Riffglass submitted the authored Kinetic Signal scene with **49% lower p95 CPU time**. It submitted a 256-instance scene with **43% lower p95 CPU time**. Three.js had the lower p95 GPU time in the 256-instance run.

| Profile | CPU p95, Riffglass / Three.js | GPU p95, Riffglass / Three.js | Draws / triangles |
| --- | ---: | ---: | ---: |
| Kinetic Signal | **0.170** / 0.335 ms | **0.563** / 0.840 ms | 3 / 612 |
| 256 moving instances | **0.295** / 0.520 ms | 0.582 / **0.380** ms | 1 / 12,288 |

All **20,736,000** sampled RGB pixels matched. Both engines had a 16.670 ms p95 frame interval across these runs, with zero intervals over 20 ms. [Methodology](docs/benchmarks/README.md#authored-3d-scenes-and-instancing) · [Kinetic Signal data](docs/benchmarks/kinetic-scene.json) · [Instancing data](docs/benchmarks/stage-instancing.json)

### Lit scenes on a graphics card

Each engine draws the same lit scene with its own lights, materials and shadow map: a sun with shadows, sky light, a lamp, metal and matte props. On an NVIDIA Tesla T4, 4,096 props at 3840×2160 took Riffglass **2.45 ms** a frame at the median against 2.97 ms for Three.js r187, and the pictures differ by 1.5 of 255 on average. On a software rasterizer the two are level. This is one card and one scene family; no integrated, mobile, AMD, Intel or Apple graphics has been measured. [Methodology and limits](docs/benchmarks/README.md) · [Raw data](docs/benchmarks/lit-scene-4096-4k-t4.json)

## Run the demo: Rover Rally

You need **Node.js 22+**. MP4 export also needs **FFmpeg 4.4 or later with libx264 and AAC**. You can build, play, and export PNG and WAV without FFmpeg.

```sh
git clone https://github.com/vaishakh3/riffglass.git
cd riffglass
npm run demo
```

Not sure what your machine has? `node bin/riffglass.mjs doctor` lists what works, what is missing and how to add it.

Use `npm run demo -- --png-only` for a PNG sequence and WAV. The demo writes to `templates/rover-rally/` and prints the output paths.

| Try this | Open this |
| --- | --- |
| Race from behind Scout | `build/play/rally-3d.html` |
| Race from overhead | `build/play/rally-2d.html` |
| Inspect the cinematic mesh | `build/assets/scout.glb` |
| Use the directional sprites | `build/assets/scout.atlas.png` and `scout.atlas.json` |
| Watch the first edit | `build/film/checkpoint.mp4` |
| Inspect the recording | `takes/final.take` |

**Drive with WASD or the arrows, boost with Shift, and pause with Esc.** The games also accept a standard gamepad and offer touch driving controls on narrow screens. A finished race or paused run can be downloaded as a take. Place the file at `takes/final.take` in the sample project to try editing your own run. For the sample edits, drive without boost and clear every gate so the take includes enough time around checkpoint three.

![An original two-panel Rover Rally meme. Me playing: One last lap. Me editing: Run it back from the other camera.](docs/media/one-last-lap.png)

## Give the editor an event

This is the full checkpoint edit from [Rover Rally’s source](templates/rover-rally/main.rg). The type checker follows the event schema from the race rule into the film.

```riffglass excerpt=templates/rover-rally/main.rg
input race = takeFile("takes/final.take")

video CheckpointShot {
    let racer = race.entity("Scout")
    let pass = race.events<CheckpointPassed>()
                   .where(e => e.racer == racer.id && e.number == 3)
                   .exactlyOne()
    let clip = race.window(pass.time - 1s, pass.time + 2s)
    sequence [clip.withCamera(follow(racer, distance = 4m, angle = -22deg))]
}

export CheckpointShot to "film/checkpoint.mp4" at 30fps
```

The demo crosses gate three at tick **180** at **60 Hz**. The editor reads take time **[2 s, 5 s)**. The crossing lands on output frame **30** and the export contains **90 frames**. If an event query matches zero or multiple times, the CLI reports the available timestamps.

Add `.retime(3, 2)` to play the same clip at 1.5× speed. Riffglass keeps the event, frame and audio sample positions aligned with rational time.

![Three-second checkpoint clip with a lime flash on the frame where Scout passes the gate](docs/media/checkpoint.gif)

## Make it yours

Install the CLI from the checkout, then create a separate project.

```sh
npm install --global .
riffglass init rover-rally
cd rover-rally

riffglass check
riffglass build
riffglass play TimeTrial3D
riffglass capture TimeTrial3D --input drive.json
riffglass render CheckpointShot --frame 30
riffglass render Trailer
riffglass render Trailer --portrait
```

Use `riffglass init motion-study --template motion` for a standalone 15-second film written entirely in Riffglass. Use `riffglass init bridge-pack --template asset` for an adjustable procedural bridge with two builds.

### Write a game beyond Rover Rally

Switchyard defines its board, input rules, state transitions and typed events in Riffglass. The same source builds an offline browser game and cuts a film around its captured gate event.

```sh
riffglass init switchyard --template game
cd switchyard
riffglass play Switchyard
riffglass capture Switchyard --input solve.json
riffglass render GateCut
```

<details>
<summary>See Switchyard running in Chrome</summary>

![Switchyard’s playable grid after both switches open the gate](docs/media/switchyard.png)

</details>

One activated switch keeps the gate closed. Two produce `GateOpened` at tick 8 on the bundled route. The decoded film lasts two seconds and shows the gate opening on frame 15. [Switchyard source](templates/game/main.rg)

More games to read and change, each one file:

| Game | What it shows | Source |
| --- | --- | --- |
| Crates | Box bodies with gravity, stacking and pushing | [crates.rg](docs/examples/crates.rg) |
| Ridge | A walking, jumping character on steps and ledges | [ridge.rg](docs/examples/ridge.rg) |
| Vault | A tilemap level with a guard that finds its way to you | [vault.rg](docs/examples/vault.rg) |
| Burrow | Dungeon floors generated from a seed, with looping music | [burrow.rg](docs/examples/burrow.rg) |
| Warren | A 3D maze whose walls and colliders come from one generated map | [warren.rg](docs/examples/warren.rg) |
| Swarm | An arena game built from one entity store | [swarm.rg](docs/examples/swarm.rg) |

Grid and 3D games get a pause menu, volume settings and a language picker; translations live in `locales/<tag>.json`. [Game reference](docs/language.md)

Switchyard and Docking Bay let players save in the browser or carry a `.rgsave` file between compatible builds. With a damaged browser save, the player can recover the previous checkpoint. [Save format and compatibility](docs/language.md#save-progress)

Open **Controls** in an offline game to remap keys and controller buttons, adjust the stick dead zone, or change focus-loss pause. The browser test solves Switchyard with remapped keys, pointer taps, and a simulated standard controller, then bakes those inputs into an event-driven film cut. Rover Rally downloads a verifiable replay from the player. [Controls and live recordings](docs/language.md#game-controls-and-live-recordings) · [Browser proof](test/game-input.test.mjs)

Edit `wheelRadius` in `main.rg` and rebuild. The two meshes, sprites, collision data, and the trailer’s authored rover shots use that parameter. **CheckpointShot** draws the mesh stored in the take. Run `riffglass capture TimeTrial3D` again to capture the revised rover. The CLI keeps each scripted capture and replay under `takes/objects/`, keyed by the take’s SHA-256 digest.

Render **CheckpointRefresh** before and after the wheel edit to put the revised mesh on the original pose track. These renders both show frame 30 at recorded tick 180. The wheel radius changes from 0.29 m on the left to 0.39 m on the right. The tests verify the take hash, recorded poses, event timing, and PCM mix, then decode both 90-frame deliveries. [Rebind walkthrough](docs/language.md#replace-appearance-in-a-take) · [Conformance tests](test/conformance.test.mjs)

![The same recorded third checkpoint with the original wheels on the left and larger wheels on the right](docs/media/appearance-rebind.png)

With a Playwright Chromium browser installed, use `riffglass render CheckpointShot --renderer webgl` to export the shader-lit chase view. Pass `--chrome /path/to/chrome` to use an existing Chrome installation.

Try `riffglass render CheckpointShot --range 29:32` to render a few frames, or `--png-only` to keep the image sequence and stereo 48 kHz WAV. Use `riffglass check Trailer` for film preflight and `--json` for command results and source diagnostics.

Use `riffglass fmt` to format your project’s source and `riffglass fmt --check --json` to check it in CI. The CLI and editor use the same syntax-aware formatter. [Formatting and diagnostics](docs/language.md)

## Build a modular bridge

```sh
riffglass init footbridges --template asset
cd footbridges
riffglass build CreekCrossing
riffglass build CanalCrossing
```

Both footbridges come from one recipe. Change **Creek span** from 5 m to 7 m in Studio or source and rebuild. The deck keeps its finish through the `deck` key, while the mesh, collision proxy, and directional atlas reflect the new span. Canal Crossing remains a cache hit. The tests reimport both GLBs in Three.js and verify deck dimensions, materials, collision alignment, and sprite pivots. [Named mesh parts](docs/language.md#name-mesh-parts-and-override-materials) · [Rebuild and consumer tests](test/assets.test.mjs)

![Two renders of Creek Crossing using the same deck finish, with spans of five and seven meters](docs/media/bridge-variants.png)

Import a PNG or JPEG and bind it to the `deck` key to add a mapped finish. The export carries its UVs and embedded image into Three.js, and the same texture appears in Studio, the directional atlas, and recorded 3D scenes. The browser fixture verified the texel orientation in Three.js and matched the sampled Riffglass software and WebGL colors within one RGB code value. [Texture walkthrough](docs/language.md#map-a-texture-to-a-mesh) · [Renderer checks](test/textures.test.mjs)

![The same bridge on the left with a solid deck and on the right with mapped green planks](docs/media/textured-bridge.png)

## Edit real footage

Import an MP4, WAV or still with `riffglass ingest`, then pin the returned object in source. Cut footage alongside a gameplay take, add captions, and mix separate narration. The media fixture decodes two complete edits, verifies out-of-order picture sampling, and gets identical PCM bytes from a full mix and uneven audio ranges. [Working recipe and verification](docs/media.md)

Import a numbered PNG or JPEG range with `riffglass ingest-sequence`. Riffglass preserves the exact source rate and PNG alpha through cuts and retimes. The mixed-media fixture combines 30000/1001 fps artwork, H.264 footage, and WAV narration. Studio and the CLI agree on sampled frames, and the 19-frame landscape and 15-frame portrait MP4s both play in Chrome. [Image-sequence walkthrough](docs/media.md#cut-a-numbered-image-sequence)

Use `overlay` for picture-in-picture or transparent text and `dissolve` for a linear-light transition with a stereo crossfade. The **SignalBroadcast** target ships a layered edit you can seek in Studio. [Compositing rules and example](docs/compositing.md)

Cut out a camera view with a feathered ellipse, a polygon, or a pinned alpha or luma matte. **Signal Scope** pairs a live camera inset with a vector title. It renders from one source into 90-frame landscape and portrait editions, and Studio lets you preview a mask adjustment before applying it. [Run the demo](docs/compositing.md#try-signal-scope)

![Signal Scope using a circular camera inset and polygon title in landscape and portrait layouts](docs/media/signal-scope.png)

Run `riffglass render-batch variants.json` in the motion template to deliver English, Spanish, and Arabic editions from one project. Riffglass shapes Unicode text offline, supports pinned project fonts, and checks the shaped text against the layout before rendering. All three Orbit Study MP4s decoded to **450 frames at 30 fps**, with **15 seconds** of 48 kHz stereo audio. A separate conformance test matched every Arabic caption pixel across software and WebGL delivery. [Reproduce the deliveries](docs/batch.md) · [Typography guide](docs/typography.md)

![Orbit Study at nine seconds, with English landscape, accented Spanish portrait, and right-to-left Arabic portrait captions](docs/media/orbit-batch.png)

Each Orbit Study edition also ships **WebVTT and SRT** sidecars. Import existing cues or author them with `subtitleCue`, then trim and retime them with the shot. A conformance fixture verified both formats with FFprobe and checked cue activation while seeking the delivered MP4 in Chrome. [Subtitle interchange and format profile](docs/subtitles.md)

Export a WAV master or a frame range with `riffglass render Film --audio-only`. At **30000/1001 fps**, the 54,000-frame conformance edit produced **86,486,400 stereo sample frames**. Four ranges rendered out of order matched the continuous PCM mix byte for byte. [Audio delivery and test fixture](docs/language.md#audio-only-delivery)

Route dialogue, music, and effects in code, automate gain and stereo balance, and export synchronized WAV stems from the CLI, Studio, or MCP. The **Dock Review** demo exports the docking cue as **12,000 stereo sample frames** with zero clipped samples. A fractional-rate test reassembled the master and all four stems byte for byte from separately rendered ranges. [Run the mix and inspect the evidence](docs/audio-mix.md)

Render **proxy, 1080p, or 4K** from the same source. Preview the work before rendering, then use spatial supersampling for geometry edges and exact-time shutter samples for motion. A conformance fixture puts a hard cut inside the shutter interval and verifies that the next shot contributes zero color to the preceding frame. [Sampling recipe and independent decode checks](docs/render-quality.md)

![Kinetic Signal at the same output frame, with a single sample on the left and spatial and shutter sampling on the right](docs/media/kinetic-exposure.png)

## Own the 3D scene

`riffglass render KineticSignal --frame 36 --glb` opens the same moment to editing in Blender or Three.js. The [GLB scene](docs/formats.md#editable-scenes) includes posed objects, materials, camera and punctual lights. Use `--glb --shot blossom` on Solstice or `--glb` on Meridian to export the [animation](docs/formats.md#animated-scenes). The JavaScript API also exports the current frame of a running stage game.

Kinetic Signal animates a parented sculpture through perspective and orthographic shots. Docking Bay uses the same scene model to run an authored 3D game and cut a replay from its typed docking event. The scene, game logic, cameras and edit live in one Riffglass project. [Source and walkthrough](docs/scenes.md)

![Kinetic Signal, rendered from its Riffglass scene and camera tracks](docs/media/kinetic-signal.gif)

```sh
riffglass init docking-bay --template stage
cd docking-bay
riffglass play DockingBay
riffglass capture DockingBay --input solve.json
riffglass render DockReview
```

Docking Bay plays distinct spatial sounds when you unlock the gate and deliver the module. The replay cut keeps the original stereo mix while changing the camera. An end-to-end test also imports a WAV effect, removes the original and materialized files, then decodes that effect from the finished MP4. [Game audio guide](docs/language.md#game-audio-and-takes) · [Delivery test](test/media.test.mjs)

Docking Bay sweeps the cargo against colliders built from the visible meshes. Widening the gate changed the contact position from **−0.615 m to −0.725 m** in a new take. The original take and its rendered frame stayed byte-identical. [Collision guide and fixture](docs/collision.md)

In 512-query batches against 506 static boxes, the median was **0.647 ms** in Riffglass and **1.365 ms** in Three.js r187 with a segment bounds filter. Three.js led on the 11-box scene. Nearest hits and face normals matched in both scenes on Apple M1 Max. [Reproduce the raycast benchmark](docs/benchmarks/README.md#static-box-raycasts)

Build a desktop ZIP with `riffglass package DockingBay` on macOS arm64 or Windows x64. It ships the runtime and bundled game assets for offline play. Use `--profile debug` for Developer Tools and a separate save profile. [Desktop packaging](docs/desktop.md)

Docking Bay upgrades saves from before the collision update and resumes at the same tick. `riffglass migrate-save DockingBay player.rgsave --json` previews the conversion. Add `--out player-v2.rgsave` to create a separate file. [Authoring save migrations](docs/language.md#upgrade-a-save)

## Connect an agent

Riffglass exposes the compiler and delivery workflow over MCP. A local agent can inspect typed declarations, preview checked edits, and receive a frame as a PNG. With the launch capabilities enabled, it can apply source edits and run cancellable jobs with verified artifact links.

Studio and MCP share jobs on disk. Resume an interrupted render from either interface to reuse its verified frames. The recovery test kills a renderer mid-delivery and independently decodes the resumed film. [Recovery workflow](docs/mcp.md#resume-a-job)

```sh
npm ci
node bin/riffglass.mjs mcp --project templates/rover-rally --allow-write --allow-jobs
```

Configure your MCP host to launch that command over stdio. For a host that uses Streamable HTTP, start `riffglass mcp --transport http --project /path/to/project` and configure it with the loopback URL and bearer header. Both transports are tested with the official MCP client. [Client configuration and tool reference](docs/mcp.md)

## Edit in VS Code

Open a Riffglass project with the repository's VS Code extension for syntax highlighting, live unit errors, type hovers, and cross-file navigation and rename. The extension uses the same compiler as the CLI. Other editors can launch `riffglass lsp --project /path/to/project` over stdio. [Setup and editor tests](docs/editor.md)

## Credit what you use

Name the project's license and author in `riffglass.json`, and the license of each outside model, image, sound or font. Riffglass writes them beside every output and into a GLB's copyright field, and `riffglass credits --check` fails while a used file has no credit. See [Licenses and credits](docs/credits.md).

## Reuse code across projects

Publish typed Riffglass modules to a local archive with `riffglass bundle`. Install and pin them with `riffglass deps`, then import them with `use "@package-name"`. The compiler verifies the archive bytes and builds from the pin offline. [Package walkthrough and provenance](docs/packages.md)

## Build your own tools

Read a project from JavaScript with `import { openProject } from 'riffglass'`: list its targets, take a model's triangles grouped by surface, build, check and format source. The example exporter to OBJ is 40 lines. [JavaScript interface](docs/javascript-api.md)

## Try it in a browser

`npm run playground` builds a static page that compiles and draws Riffglass code as you type: models you can turn, films you can scrub, games you can play, problems with their line, and a link that carries the code. It is not hosted anywhere yet. [What it shows and what it leaves out](docs/playground.md)

## Open Studio

Run `riffglass studio --allow-write --allow-jobs` inside a project and open the printed local link. Scrub the full-width filmstrip or jump between cuts with **[** and **]** while the monitor or timeline has focus. Switch to **Split** to edit code beside the picture. **Apply** checks the edit and refreshes the frame you were on. Use **⌘ K / Ctrl K** to open an output or source file. Play from any frame to hear the stereo delivery mix. [Walkthrough and browser checks](docs/studio.md)

Adjust an authored control, review the candidate frame and source diff, then apply, undo, or redo the edit. The Signal Broadcast camera benchmark measured **32.4 ms p95** across 32 browser previews on Apple M1 Max. [Controls walkthrough](docs/studio.md#edit-a-control) · [Reproduce the timing](docs/benchmarks/README.md#studio-edit-feedback)

![Riffglass Studio scrubbing through the Signal Broadcast camera cut, then opening the shot and its source side by side](docs/media/studio-demo.gif)

## Project status

**0.1 is a pre-release.** The source-to-asset, game-to-take, and take-to-film workflows run on the included samples and examples. It is not on npm, and it has no license yet, so install it from a checkout to evaluate it.

- [What it is tested on](docs/release/support.md): Linux, macOS and Windows in CI; Chromium only; one graphics card.
- [What each release gate has and lacks](docs/release/evidence.md).
- [Security notes and how to report a problem](SECURITY.md) · [Third-party notices](THIRD_PARTY_NOTICES.md)
- [Engineering decisions and release gates](docs/engineering.md)

```sh
npm test
RIFFGLASS_MEDIA_TEST=1 npm test   # also decode the delivered MP4 with ffprobe
```

[Language and interchange reference](docs/language.md) · [Browse the Rover Rally source](templates/rover-rally)
