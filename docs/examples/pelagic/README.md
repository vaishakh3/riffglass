# Pelagic

Lead three young rays through a reef, then cut a film from your swim. The offline game, seven glTF models and all the pictures and music in *Homewater* come from the Riffglass sources here.

![Pelagic title screen with the guide and a school of fusiliers](opening.jpg)

## Play

Run from the repository root with Node.js 22 or later.

```sh
npm ci --ignore-scripts
cd docs/examples/pelagic
node ../../../bin/riffglass.mjs build
```

Open `build/play/pelagic.html` from disk. The guide swims forward on its own. Use the arrows, a gamepad or the touch controls. Turn toward a bright marker, then rise or dive until the call indicator lights up. Hold **Space** or **Call** to slow down. Keep the young ray within 4.54 m for 18 ticks (0.6 s). Each tick away from it loses one tick of progress. Any order works. After the third note, lead all three through the arch.

Use **Escape** to pause, remap controls, save or download the inputs. If the reef is slow, lower the resolution in **Settings**. The player uses WebGL2 by default. Add `?renderer=webgpu` to try the [WebGPU player](../../webgpu.md) on a compatible host. The current turns the guide back toward the lagoon boundary. The rocks and plants are scenery, so a wing can pass through them.

## Make Homewater

Continue in this folder. [The supplied route](call.json) turns 43 short keyboard commands into a 486-tick take. These commands capture the swim, check the camera and deliver one shot for review.

```sh
node ../../../bin/riffglass.mjs capture Pelagic --out takes/call.take --input call.json
node ../../../bin/riffglass.mjs framing Homewater --subject guide --preset 1080p --check
node ../../../bin/riffglass.mjs render Homewater --shot sunward --preset proxy --renderer webgl
```

Use `npx playwright install chromium` or pass `--chrome /path/to/chrome` for the browser renderer. MP4 delivery needs FFmpeg. To render the full 14 seconds with four shutter samples, a stereo mix and separate stems, run

```sh
node ../../../bin/riffglass.mjs render Homewater --renderer webgl --preset 1080p \
  --temporal 4 --shutter 108 --stems --loudness=-16
```

[The edit](main.rg) follows the three `Joined` events and the `Home` event. It samples poses between game ticks, removes player cues and uses a different moving camera and fill light from the game. `passage` opens out to show the reef and `home` comes back in below the family. The four sound buses carry the original game, water, strings and bells. The score uses seven chords and detuned resonators with independent decay times.

To try a different swim, save the downloaded input script here, give it a new name and pass that filename to `--input`. The current cut expects a completed run with at least 1.22 s before the second join, 3 s after it, 1.89 s before reaching home and 3.18 s after it. The shot names follow the supplied order. Adjust the windows and names to fit a different recording. The game saves an input script separately from the take. Capture it with the same project version you played.

## Use the assets

[The adult](manta.rg) includes curling feeding lobes, a mobile jaw, gill slits, a dorsal fin and a tail. The wing motion travels from the shoulders toward the tips. Both levels of detail use the same 17-joint skeleton, two swim cycles and one procedural atlas. Render `MantaStudy` or `Reef` for standalone studies, for example `node ../../../bin/riffglass.mjs render MantaStudy --renderer webgl --size 1280x720`.

| Model | Source | Triangles | Use |
| --- | --- | ---: | --- |
| `build/models/manta.glb` | `ReefManta(6, 1)` | 1,452 | Groups and distant views |
| `build/models/hero.glb` | `ReefManta()` | 11,296 | Close views of the wing tips, mouth and eyes |
| `build/models/fan.glb` | `SeaFan()` | 5,124 | Branches grown along curves |
| `build/models/sponges.glb` | `Sponges()` | 2,160 | Hollow tubes with a baked rim pattern |
| `build/models/table.glb` | `Tables()` | 2,016 | Scalloped plates, deformed with a noise field |
| `build/models/fusilier.glb` | `Fusilier()` | 420 | Five-joint fish with a `dart` cycle |
| `build/models/grass.glb` | `Eelgrass()` | 1,872 | Four-joint sway on a 4.8-second loop |

The model spans 5.8 metres at rest. It faces −Z with +Y up. The origin lies near the middle of the body. Each manta GLB contains a 2.4 second `cruise` cycle and a quieter 4.8 second `glide`. `MantaStudy` shows the swimming animal from the front, above, below and behind. It lasts 9.6 seconds at 25 fps.

## Adapt the motion

- Change the phase offsets in `swim` to move the bend along the wing. Change `effort` to alter the amplitude.
- The sections in `disc` run from one wing tip to the other. Move the corresponding joint positions and falloff intervals in `spanWeights` when changing span.
- One atlas supplies the whole animal. The upper region wraps around the wing chord. The last fifth contains the swatches for the mouth, eyes and tail. `smoothTextures(1, "linear")` gives the same trilinear filtering policy as the exported GLB.

Use a single rig from a close view out to open water. This node starts on the detailed model, switches to the 1,452-triangle version at 14 m for an animal at unit scale, and eases into a glide at two seconds.

```riffglass
const swimmer = object3d("manta", Hero, center)
    .withDetail(14m, Manta)
    .playing("cruise")
    .crossfade("glide", 2s, 800ms)
```

For speed control, replace the last line with `.blendClip("glide", 1 - effort)` where `effort` ranges from 0 to 1. The engine rotates each joint along the shorter arc before composing with its parent. An imported GLB can also animate local translation and scale, which change linearly with the weight. Missing channels use the rest transform. Both clips retain their own start time, duration and looping rule. Recorded games keep both clocks and a film can sample the motion between game ticks.

## Compare the renderers

From the repository root run `npm run benchmark:shoal -- --pictures` to compare five poses against Three.js. Add `--instanced` for the single-draw baseline or `--webgpu` for WebGPU. The benchmark rejects a frozen actor, a missing draw, a corner displaced by 1 mm or more, or mean full-frame error over 4/255. See [the method](../../../benchmarks/shoal.mjs) and [raw comparisons](../../benchmarks/README.md#animating-72-mantas-on-the-gpu).

## Check a change

From the repository root, the first command tests the seven assets and all six approach orders. The second records the game again and checks the projected guide against every frame and a deliberately obstructed camera. The last three compare two browser playthroughs with simulated clocks.

```sh
node --test test/pelagic*.test.mjs
npm run verify:homewater
npm run verify:pelagic -- --pictures --out build/pelagic-gl
npm run verify:pelagic -- --pictures --webgpu --out build/pelagic-gpu
node benchmarks/tidemark-compare.mjs build/pelagic-gl build/pelagic-gpu
```

See the [camera measurements](../../benchmarks/homewater-framing.json) and [renderer comparison](../../benchmarks/pelagic-renderers.json). The browser check includes the input download, replay checkpoints and ten sound buffers. A simulated clock checks the game rules and pictures. It cannot establish a hardware frame rate.
