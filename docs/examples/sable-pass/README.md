# Sable Pass

## Inversion

[Watch Inversion at 1080p60](https://raw.githubusercontent.com/vaishakh3/riffglass/main/docs/examples/sable-pass/inversion.mp4) · [Edit the film](inversion.mjs) · [Rebuild Vector 04](blackwater-assets/README.md#blackwater-rs)

[![Vector 04 at dawn, through water and in the storm](inversion.jpg)](https://raw.githubusercontent.com/vaishakh3/riffglass/main/docs/examples/sable-pass/inversion.mp4)

A rally coupe throws gravel into the lens. The camera finds the car upside down in a single droplet, rolls back onto the course and meets a second car in the rain. The same Vector 04 paint, body and wheels appear in all seven shots.

| Frames | Riffglass source | Camera and light |
| --- | --- | --- |
| 0–89, 90–305 | [BlackwaterRS](blackwater-shot.rg) | See the driver through the glazing, then look for the lamps reflected in the pool. |
| 306–425 | [BlackwaterContact](corners.rg) | Ride beside the rear hub at 30% speed through backlit spray. |
| 426–605 | [Bead](bead.rg) | Push through airborne grit. The wheel comes into focus upside down as the background falls away. |
| 606–755 | [BlackwaterRoll](corners.rg) | Pick up the inverted horizon and unwind the camera around the bend. |
| 756–974, 975–1115 | [Tempest](tempest.rg) | Track two cars with four spotlights, then cut to the verge and fade through the last 30 frames. |

Run from the repository root with Node.js, FFmpeg, FFprobe and a WebGL 2 browser with float attachments. Allow several GB of space for resumable PNG sequences. Omit the environment variable when using the pinned Chromium.

```sh
RIFFGLASS_CHROME="/path/to/chrome" node docs/examples/sable-pass/inversion.mjs
```

The script records and replays 383 ticks of `TempestRun`. It renders five setups in WebGL, then checks the order and bytes of their source pictures. The [stereo effects](blackwater-assets/foley.mjs) are synthesized at 48 kHz. Riffglass adds them to a 1,116-frame timeline. The SDK delivery applies [shot-specific print curves](blackwater-assets/print.mjs) and a linear-light fade. The final check compares the decoded MP4 with its graded frames and the sound with its PCM mix.

Find the movie and WAV under `build/inversion/build/film` inside this example. The command prints their paths. Open `build/inversion` in Studio for a still-frame storyboard with the same cut points and audio. To finish again from existing renders, give the script five complete video manifest paths in the order in the table.

The macro shot uses 12 aperture samples per picture. A curved glass surface with water's refractive index bends the transmitted image. A compressed, inverted copy of the 3D car and road approximates the second interface. That arrangement is specific to the macro camera. The full film combines authored driving, the optical insert and a separate recorded storm take.

## Blackwater RS

[Watch the 5.1-second film at 60 fps](https://raw.githubusercontent.com/vaishakh3/riffglass/main/docs/examples/sable-pass/blackwater-rs.mp4) · [Open the shot source](blackwater-shot.rg) · [Rebuild the assets](blackwater-assets/README.md)

![Vector 04 under the firs in Blackwater RS](blackwater-rs.jpg)

The camera tracks the driver and then cuts behind the car as it crosses a sunlit puddle. Both views follow the same suspension, wheel rotation and spray on one 3.6-second source track. At frame 90, the edit changes from 3/5 to 3/4 speed. The 60 fps output samples that motion directly through a 152° shutter. There is no soundtrack.

From the repository root, with Node.js, FFmpeg, FFprobe and Chrome available, run the following commands. Install the pinned Chromium or add `--chrome /path/to/chrome` to the render command.

```sh
node bin/riffglass.mjs build BlackwaterCoupe --project docs/examples/sable-pass
node docs/examples/sable-pass/inspect-rs.mjs
node bin/riffglass.mjs framing BlackwaterRS --project docs/examples/sable-pass \
  --preset 1080p --subject bw-car --margin 0.04
node bin/riffglass.mjs render BlackwaterRS --project docs/examples/sable-pass \
  --preset 1080p --renderer webgl --temporal 8
node bin/riffglass.mjs verify-film build/film/blackwater-rs.1080p.aa1.t8-s180.webgl.video.manifest.json \
  --project docs/examples/sable-pass --compare
```

For a single frame add `--frame 155` to the render command. Open `build/models/blackwater-rs.html` in a WebGL 2 browser to rotate the car under studio lights. Find the assembled model in `build/models/blackwater-rs.glb` under the example directory. Use `BlackwaterRun` for the unretimed chase view.

| Feature | Where to look |
| --- | --- |
| Procedural instancing | [The forest](blackwater.rg) places 374 firs from two shared meshes. Nearby trees switch detail with distance. |
| PBR textures | The wet course combines a color map, tangent-space normals and a packed material map with procedural rut roughness. |
| Planar reflections | The camera dips at the puddle. At frame 155 two red lamp arrays appear upside down under the car. A normal map breaks up the water highlight. |
| Emissive bloom | At frame 55 the projector lenses and running lights glow against dark recesses. Emission and bloom are separately adjustable. |
| Volumetric light | Sunlight passes through the gaps between branches. The mist samples the sun shadow maps along the view ray. The [tire wake](wake.rg) uses separate layers of spray, droplets and gravel. |
| Color grading | Each shot uses ACES tone mapping with its own exposure. The front view lifts the driver out of shadow and the rear view protects sunlit highlights. |

The WebGL reflection and bloom passes need floating-point color attachments. The canopy HDR provides fixed indirect light and paint reflections. The puddle renders the moving scene from a mirrored camera. For a breakdown, run [the effect comparisons](https://github.com/vaishakh3/riffglass/blob/main/benchmarks/blackwater-effects.mjs) from a source checkout.

## Original Sable Pass

A copper-and-ivory rally coupe crosses a wet spruce hollow. A low front tracking shot cuts to the rear quarter, where a puddle catches the wheel and tail lights as the car passes. The terrain, car, wheel motion, lights, and cut are authored in Riffglass.

![The coupe in a spruce hollow, with its rear wheel and tail light reflected in a puddle](puddle.jpg)

[Watch the six-second rally film](https://raw.githubusercontent.com/vaishakh3/riffglass/main/docs/examples/sable-pass/sable-pass.mp4). The 768 × 432 preview comes from the 1080p master.

## Blackwater fidelity studies

Blackwater adds a treaded version of the coupe, generated spruce geometry with two levels of detail, a normal-mapped wet course and separate particle tracks for the translucent plume, droplets and gravel. Compare the originals against the [visual quality plan](https://github.com/vaishakh3/riffglass/blob/main/docs/release/blackwater-quality.md) and [frame audit](https://github.com/vaishakh3/riffglass/blob/main/docs/release/rally-pixels.md).

[Watch the dawn pursuit](https://raw.githubusercontent.com/vaishakh3/riffglass/main/docs/examples/sable-pass/blackwater-pursuit.mp4) · [Watch the captured storm shot](https://raw.githubusercontent.com/vaishakh3/riffglass/main/docs/examples/sable-pass/sable-storm.mp4) · [Watch the traced focus study](https://raw.githubusercontent.com/vaishakh3/riffglass/main/docs/examples/sable-pass/blackwater-optics.mp4) · [Droplet still](blackwater-optics.jpg)

```sh
node bin/riffglass.mjs render BlackwaterPursuit --project docs/examples/sable-pass \
  --frame 37 --preset 1080p --renderer webgl
node bin/riffglass.mjs render BlackwaterOptics --project docs/examples/sable-pass \
  --frame 40 --size 1280x720
node bin/riffglass.mjs capture SableStormRun --project docs/examples/sable-pass \
  --input storm-drive.json --out takes/sable-storm.take --compact
node bin/riffglass.mjs render SableStorm --project docs/examples/sable-pass \
  --size 960x540 --renderer webgl --temporal 3 --shutter 132
```

The pursuit preview uses six shutter samples per frame. The lens shot traces both boundaries of the water bead. The storm shot reads four moving spotlights from a stage take. The lights scatter in mist and illuminate the road as the cars move. [Spruce generator and asset validation](blackwater-assets/README.md)

### Exposure and materials pass

[Watch the 60 fps pursuit excerpt](https://raw.githubusercontent.com/vaishakh3/riffglass/main/docs/examples/sable-pass/blackwater-fidelity.mp4). The [fidelity still](blackwater-fidelity.jpg) adds a visible cockpit, tinted glazing and wheel contact shadows. The [soft-light optics still](blackwater-optics-soft.jpg) keeps the inverted image while replacing the bright rectangular emitter with a graded light source.

```sh
node bin/riffglass.mjs render BlackwaterFidelity --project docs/examples/sable-pass \
  --frame 130 --preset 1080p --renderer webgl --temporal 24
node bin/riffglass.mjs render BlackwaterOpticsSoft --project docs/examples/sable-pass \
  --frame 40 --size 480x270
```

## Render the film

From the repository root, with Node.js 22 or later and FFmpeg available, run the following commands. Install the pinned Chromium with `npx playwright install chromium`, or pass `--chrome /path/to/chrome`.

```sh
npm ci --ignore-scripts
node bin/riffglass.mjs check SablePass --project docs/examples/sable-pass
node bin/riffglass.mjs render SablePass --project docs/examples/sable-pass \
  --preset 1080p --renderer webgl --temporal 4 --shutter 110
node bin/riffglass.mjs build SableCar --project docs/examples/sable-pass
```

`SablePass` is a six-second cut at 24 fps. Frame 88 shows the puddle in the rear-quarter shot. Use `--frame 88 --preset proxy` for a quick still. The source also exposes **Tire radius** as a Studio control. It sets the tire size and wheel openings for the film, game, and standalone GLB.

The road cut and the placement of trees, rocks, and grass share one [height field](forest.rg). The wet surface uses varying roughness, while a small planar puddle draws an actual reflection. Seeded particles leave the rear axles in world space, while shadows and low mist put depth between the trees. The [car](car.rg) has Boolean wheel openings, independent rotating wheels, clear-coated paint, and emissive lamps. Its headlights and tail lights are emissive mesh surfaces in this cut.

The framing check sampled all 144 frames at the 1080p aspect with a 4% margin and found no camera or framing flags for the car body. Khronos glTF Validator reported zero errors and zero warnings for the 31,275-triangle coupe.

Apple M1 Max with Chrome 159.0.8154.113 and ANGLE Metal delivered the full 1080p cut in 59.65 seconds from an empty frame cache. The verifier decoded all 144 BT.709 frames and compared them with the ordered PNGs, measuring 0.992695 mean SSIM and 0.988580 minimum SSIM. Those figures measure encoding fidelity within Riffglass.

```sh
node bin/riffglass.mjs framing SablePass --project docs/examples/sable-pass \
  --subject car --preset 1080p --margin 0.04 --check
node bin/riffglass.mjs verify-film build/film/sable-pass.1080p.aa1.t4-s110.webgl.video.manifest.json \
  --project docs/examples/sable-pass --compare
node --test test/sable-pass.test.mjs
```

## Watch the focus pull

[View the two-second rain-bead shot](https://raw.githubusercontent.com/vaishakh3/riffglass/main/docs/examples/sable-pass/sable-macro.mp4). `SableMacro` uses the same terrain and vehicle in a short roadside shot. Focus shifts from the distant subject to a refractive foreground droplet. The raster renderer bends its view through the available screen-space image. [Macro source](macro.rg)

![A roadside focus pull follows a refractive rain bead](rain-bead.jpg)

```sh
node bin/riffglass.mjs render SableMacro --project docs/examples/sable-pass \
  --renderer webgl --size 640x360
```

## Drive and recut the stage

[Watch the recorded run](https://raw.githubusercontent.com/vaishakh3/riffglass/main/docs/examples/sable-pass/sable-replay.mp4) · [Watch the portrait cut](https://raw.githubusercontent.com/vaishakh3/riffglass/main/docs/examples/sable-pass/sable-replay-portrait.mp4).

```sh
node bin/riffglass.mjs build SableTrial --project docs/examples/sable-pass
node bin/riffglass.mjs capture SableTrial --project docs/examples/sable-pass \
  --input rally-drive.json --out takes/sable-trial.take --compact
node bin/riffglass.mjs render SableReplay --project docs/examples/sable-pass \
  --preset proxy --renderer webgl
```

Open the printed HTML file and choose **Drive**. Use the arrow keys to steer, accelerate, and brake. The game shares the authored terrain, coupe, wheel mesh, and tire spray. `SableReplay` cuts at the recorded finish crossing. The film uses the recorded positions and event time, so a different run moves the edit. [Game and edit source](rally-game.rg)

Render both 1080p layouts from the same take. The portrait edit uses cameras that leave room for both headlights in the finish shot.

```sh
node bin/riffglass.mjs render SableReplay --project docs/examples/sable-pass \
  --preset 1080p --renderer webgl
node bin/riffglass.mjs render SableReplayPortrait --project docs/examples/sable-pass \
  --portrait --preset 1080p --renderer webgl
```

Use the printed manifests with `riffglass verify-film MANIFEST --project docs/examples/sable-pass --compare`. To move the cut to the braking run, repeat capture with `--input rally-drive-brake.json` and render either edit again.
