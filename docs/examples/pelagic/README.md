# Pelagic

A reef manta built entirely in Riffglass. [The model](manta.rg) includes the curling feeding lobes, mobile jaw, gill slits, dorsal fin and tail. The wing motion travels from the shoulders toward the tips. Both levels of detail use the same 17-joint skeleton, two swim cycles and one procedural atlas.

## Build the assets

Run from the repository root with Node.js 22 or later.

```sh
npm ci --ignore-scripts
cd docs/examples/pelagic
node ../../../bin/riffglass.mjs build
node ../../../bin/riffglass.mjs render MantaStudy --renderer webgl --size 1280x720
```

Set `RIFFGLASS_CHROME` to the path of Chrome for the browser renderer. Film delivery uses FFmpeg. Omit `--renderer webgl` for the software renderer or use `--renderer webgpu` on a compatible host.

| Model | Source | Triangles | Use |
| --- | --- | ---: | --- |
| `build/models/manta.glb` | `ReefManta(6, 1)` | 1,452 | Groups and distant views |
| `build/models/hero.glb` | `ReefManta()` | 11,296 | Close views of the wing tips, mouth and eyes |
| `build/models/fan.glb` | `SeaFan()` | 5,124 | Branches grown along curves |
| `build/models/sponges.glb` | `Sponges()` | 2,160 | Hollow tubes with a baked rim pattern |
| `build/models/table.glb` | `Tables()` | 2,016 | Scalloped plates, deformed with a noise field |
| `build/models/grass.glb` | `Eelgrass()` | 1,872 | Four-joint sway on a 4.8-second loop |

The model spans 5.8 metres at rest. It faces −Z with +Y up. The origin lies near the middle of the body. Each GLB contains a 2.4 second `cruise` cycle and a quieter 4.8 second `glide`. `MantaStudy` shows the swimming animal from the front, above, below and behind. It lasts 9.6 seconds at 25 fps.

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
