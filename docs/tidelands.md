# Tidelands recipes

[Play Tidelands or render the crossing](examples/tidelands/README.md). The ferry, three stilt houses, footbridge, pines and rocks all come from typed asset functions. Each of the three modules below works on its own. Copy the ones you want alongside your entry file and import them with `use "wharf.rg"`, `use "ferry.rg"` or `use "headland.rg"`.

![A gull banks over the ferry and lanterns at Tower Quay](examples/tidelands/quay.jpg)

*Evening Service*, frame 274. The renderer samples the same game recording from six moving cameras. To reproduce this view, follow the [capture instructions](examples/tidelands/README.md#film-the-crossing), then run `node ../../../bin/riffglass.mjs render EveningService --frame 274 --size 1152x648 --renderer webgl` from the example directory.

## Build a waterfront

[wharf.rg](examples/tidelands/wharf.rg) places the waterline at Y = 0 and the deck at Y = 1.4 m. The windows face +Z. Supply dimensions as `Length`, colors as `String` values like `"#438c89"` and detail as a `Bool`. These calls in [inlet.rg](examples/tidelands/inlet.rg) share a roof style while varying silhouette, palette and height.

```riffglass excerpt=examples/tidelands/inlet.rg
const saffron = Lacquer("#ed9637", "#1e3a4c", "#482937", "#fee8c3", "#ff9738")
const jade = Lacquer("#197a80", "#9e291f", "#392237", "#ffcb85", "#ffac34")
pub input Workshop: Mesh = StiltHouse()
pub input Loft: Mesh = StiltHouse(HouseKind.Loft(), 6.285m, saffron)
pub input Tower: Mesh = StiltHouse(HouseKind.Belfry(), 6.69m, jade)
```

| Recipe | Default shape | Try |
| --- | --- | --- |
| `StiltHouse(kind, span, finish, detailed)` | A 5.7 m workshop with a 4.24 m deep building and its own pier. The roof and platform overhang the walls. | `StiltHouse(HouseKind.Loft(), 7.1m, Lacquer(wall = "#215249"))` |
| `Pier(width, depth, stain, detailed)` | A 7 × 6 m platform with braces and piles. | `Pier(4m, 2.7m, "#67403a")` |
| `MoonBridge(span, rise, rail, detailed)` | A parabolic deck along X, spanning 18 m and rising 3.44 m above the landings. | `MoonBridge(14m, 3.14m, "#198f84")` |

`HouseKind` has three cases. Choose `Workshop()`, `Loft()` or `Belfry()` through the enum. `Lacquer` takes wall, roof, beam, trim and glow colors in that order. The default house uses vermilion walls, blue roofing and warm emissive windows. The glow colors the panes. Three separate lamps in `dusk` illuminate nearby surfaces.

[ferry.rg](examples/tidelands/ferry.rg) lofts the hull, sweeps the brass rails and shapes the wheel guards. The bow points down −Z. Use `Ferry("#118ece", "#ffb321")` for a complete blue and gold boat. Its first two arguments set enamel and trim. For moving wheels, place `Launch()` at the waterline and parent two `Paddle()` nodes to it as in [signals.rg](examples/tidelands/signals.rg). The axle runs along X. Both paddles inherit the boat’s roll, pitch and heading.

```riffglass excerpt=examples/tidelands/signals.rg
    let port = object3d("leftPaddle", paddle, point3(-1.066m, 0.39m, 0.48m), "ferry", pitch = s.wheel)
    let starboard = object3d("rightPaddle", paddle, point3(1.066m, 0.39m, 0.48m), "ferry", pitch = s.wheel)
```

## Grow the banks

[headland.rg](examples/tidelands/headland.rg) uses integer seeds. Each size is a nominal scale. Wind, branching and rock displacement change the final bounding box. Read the generated `.mesh.manifest.json` for exact extents.

| Recipe | Default | Try |
| --- | --- | --- |
| `ShorePine(seed, tall, foliage, detailed)` | Seed 23, 4.1 m. Six boughs grow along a curved spine leaning toward +X. | `ShorePine(61, 4.418m, Foliage("#412435", "#5e133d", "#d03623", "#ffad34"))` |
| `Stack(seed, width, tall, rock, moss, detailed)` | Seed 17, 7.8 × 2.32 m. A fractured column with a slope-dependent moss layer. | `Stack(12, 3.8m, 3.3m)` |
| `Sedge(seed, blade, gold, detailed)` | Seed 94. Fourteen tapering leaves with a green-to-gold gradient. | `Sedge(173)` |
| `Headland(seed, tall, foot, grass)` | Seed 184, 10 m. Two displaced ridges form an asymmetric skyline. | `Headland(43, 7.2m)` |

`Foliage` names the bark, shade, midtone (`mid`) and tip (`tips`) colors. The island seed in `inlet.rg` changes the distribution of 22 shoreline groups, 22 cliffs and 27 distant islets. It leaves the crossing, buoys and berth in place. Try changing the **Island seed**, **Rail colour** or **Ferry paint** controls. Rebuild and capture again to carry a change into the film.

## Choose the detail level

All the asset recipes except `Headland` accept `detailed = false`. Both versions share their pivot. Use lower detail farther from the camera, as in this pair from `inlet.rg`. The distance threshold is measured from the eye to the object origin, divided by its scale.

```riffglass excerpt=examples/tidelands/inlet.rg
pub input Arch: Mesh = MoonBridge(rail = bridgeRed)
input arch: Mesh = MoonBridge(rail = bridgeRed, detailed = false)
// Inside dock(), place the arch in the list of village nodes.
        object3d("bridge", Arch, point3(0m, 0m, Crossing)).withDetail(24m, arch),
```

The lighter bridge drops the plank seams and post caps and uses ten segments instead of thirty. The workshop, loft and belfry switch at 28, 28 and 31 m respectively. Pine crowns lose the smaller clusters at 27 m. The ferry keeps its full mesh throughout the run. Detail changes are discrete and can be visible in a slow pan. The recorder always stores the original meshes, so the film can revisit distant subjects in close-up.

## Take the moving scene into Three.js

After [capturing the reference crossing](examples/tidelands/README.md#film-the-crossing), run this command from the example directory.

```sh
node ../../../bin/riffglass.mjs render EveningService --glb --range 244:288 --preset proxy
```

Open `build/film/evening.scene/480x270/clip-000244-000288.glb`. The last 44 frames keep the same 209 objects as the camera rises and the gulls sweep past. The exporter shares 26 meshes and writes 47 animation channels. This range starts after the last wake particles disappear. Cuts and changes in the set of visible objects require separate exports.

From the repository root, run `node benchmarks/tidelands-scene.mjs` to [check every pose](examples/tidelands/animation.json) against Three.js r187’s `AnimationMixer`. Across 9,240 object and camera samples, the largest position error was 0.00132 mm. The scene includes four lights. The glTF export leaves out the sky, reflection shader, shadow settings, fog, display effects and sound. See [scene interchange](formats.md#animated-scenes).

## Check the result

The [benchmark](../benchmarks/tidelands.mjs) measures a complete crossing from a fresh project. The [recorded results](examples/tidelands/verified.json) include the host, timings, meshes, replay digest, shot boundaries and encoder checks.

The [offline browser run](examples/tidelands/browser.json) drove the standalone player with the keyboard on a simulated clock. It downloaded the inputs for all 360 ticks. Recapturing those inputs gave the same take and replay digest as the supplied route. The browser’s ten stereo sound buffers matched the recorded sound sources byte for byte. Timings are snapshots on a shared Linux host with Node.js 24 and a single Mesa llvmpipe render worker.

| Check | Recorded result |
| --- | --- |
| Player and recording | 2,673,376 bytes of standalone HTML. The compact 360-tick take occupied 20,569,856 bytes. |
| Game step and scene layout | 24.16 ms median and 88.26 ms p95 across 360 ticks on this shared host, excluding rendering. |
| Geometry | 51,282,834 selected triangles versus 77,265,424 at full detail, summed over the route before frustum culling. The selected meshes have 33.63% fewer triangles. Peak scene size was 231 objects. |
| Nine static GLBs | No errors or warnings from the Khronos validator. Three.js r187 loaded all nine with matching triangle counts and bounds within 0.01 mm per coordinate. |
| [Blender 4.3.2 import](examples/tidelands/blender.json) | All 29,484 triangles and 43 part labels survived. The largest difference in a bounding coordinate was 0.000312 mm. |
| Framing | No flags in 288 frames at 5% margin on a 65 × 37 ray grid. At least 78.29% of rays hitting the ferry body saw it unobstructed. |
| 480 × 270 WebGL2 proxy | 12 seconds at 24 fps, rendered and encoded in 1,139 seconds. Mean SSIM 0.984081 and minimum 0.9754 against the source PNGs. |
| Sound | The edit preserved all 576,000 stereo sample pairs before loudness adjustment. Decoded AAC measured −16.05 LUFS with no clipped samples. |

The landing sound and `Arrived` share one timestamp, tick 284 on the 30 Hz game clock and sample 454,400 in the 48 kHz mix. That is frame 227.2 at 24 fps. Frame 228 is the first sampled picture of the docked ferry. Cross-correlation of the next 160 ms of the master with decoded AAC found a peak at zero samples of delay (0.999894) within a two-frame search either side.

Of 81,371 object poses in the recording, 68,040 reused the previous frame. Embedded sound sources still occupy 11.29 MB of the take. Textures use 5.94 MB and the compressed mesh data uses 0.85 MB. These are JSON sizes in decimal megabytes, including Base64 overhead.

**Limits.** The 30 Hz simulation allows 33.33 ms per tick. The shared host exceeded that budget at p95 before drawing. The simulated browser clock verifies input, replay and sound. Actual frame rate and input latency need separate device tests.

The [regression tests](../test/tidelands.test.mjs) cover missed bells, reverse travel, deck view, a mid-turn save, control edits and deterministic replay. The touch and gamepad checks exercise the input model. A second take adds two seconds of sightseeing before departure and moves the camera cuts, landing cue and end of the film accordingly.

Navigation uses a bounded channel with an arcade steering model. Each of the nine model exports captures one static mesh and its materials. In Blender, inspect the `riffglassPart` property on the material slots for individual part labels. The checks measure geometry, names and the presence of vertex colors on the natural assets. Each viewer lights the materials independently. The controls, pivot hierarchy, detail selection, sky and score live in the Riffglass source. The stage counts exclude culling, shadows and reflection passes.
