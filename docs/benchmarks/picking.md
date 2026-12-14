# Picking a bell in Chromium

The player taps the struck bronze while it moves. [Carillon](../examples/carillon/README.md) needs a nearest-hit test on the shell, crown, enamel and clapper of each bell. On this saved pose, both engines agreed on **every one of 2,048 rays**. Riffglass took 3.82–4.11 ms per warm batch in the two runs against accelerated Three.js. Only the CPU query is timed. A display frame also includes the game logic, input delivery and rendering.

![The five bells at sunset](../examples/carillon/opening.jpg)

## Measurements

Each row pairs the implementations inside six fresh Chromium 159 browsers on a Linux x64 AMD EPYC 7763 host. Each cell gives **Riffglass / Three.js** times in milliseconds. The last two columns give the paired ratio and its 95% bootstrap interval. Lower ratios favor Riffglass. Use the two accelerated rows for sustained queries.

| Three.js r187 configuration | First pick | Median batch | p95 batch | Median ratio | p95 ratio |
| --- | ---: | ---: | ---: | ---: | ---: |
| [MeshBVH + ObjectBVH, SAH](scene-rays-sah-final.json) | 10.64 / 48.22 | 4.11 / 7.06 | 5.35 / 10.44 | 0.583 [0.544, 0.631] | 0.513 [0.394, 0.666] |
| [MeshBVH + ObjectBVH, CENTER](scene-rays-center-final.json) | 10.18 / 22.92 | 3.82 / 6.27 | 4.94 / 9.03 | 0.608 [0.555, 0.666] | 0.546 [0.371, 0.759] |
| [Core Raycaster, no add-on](scene-rays-direct-final.json) | 16.91 / 20.09 | 4.42 / 1035.84 | 5.25 / 1181.11 | 0.00427 [0.00377, 0.00484] | 0.00444 [0.00408, 0.00482] |

**Variation.** The first series, before adding the core-only option, had the same fixture and Riffglass query hashes. With [SAH](scene-rays.json) the median batch was 4.54 / 6.37 ms and p95 was 6.41 / 9.13 ms. With [CENTER](scene-rays-center.json) the median was 4.54 / 8.30 ms and p95 was 5.63 / 10.57 ms. Which Three.js build strategy gave a shorter median changed between series. Both series cleared the 0.90 median and p95 targets against both strategies. Other projects need their own measurements.

## What counts

- The [driver](../../benchmarks/scene-rays.mjs) freezes tick 29 of an actual game. It keeps the 20 selectable objects, 8 shared meshes, 73,296 triangles and the game's 16∶9 perspective camera. The village and sea are scenery. Both sides start with their own geometry in memory, the same original triangle fans, double-precision coordinates, UVs, scales, rotations and translations. Loading, converting geometry and playing to this tick are outside the timer.
- **First pick** is the median of six individual calls on the Sun bell before warmup. The order alternates across browsers. Riffglass builds an instance tree, checks local bounds and expands only the parts and polygon runs it visits. Three.js with `three-mesh-bvh` 0.10.1 builds the object and mesh trees at that time, with `firstHitOnly` enabled. The core-only row includes no such build. Later clicks can incur work on new Riffglass parts. A project that builds trees during loading can move these costs away from its first interaction.
- **Correctness** comes before timing warm batches. The [page](../../benchmarks/scene-rays-page.mjs) compares every ID and miss, distance and primary UV. There are 532 hits. Distance and UV errors stayed below 1.39 × 10⁻¹³ m and 7.73 × 10⁻¹² respectively. Any wrong ID or error at or above 10⁻⁸ aborts. Both sides see both faces of a triangle.
- **Warm batches** include camera projection through to hit records. Riffglass calls the same screen-picking routine as `Scene3D.pick` with an already sampled scene. Three.js uses `Raycaster.setFromCamera` and queries the object tree or calls `intersectObjects`. After 12 warm batches per engine, each browser runs 24 batches per leg in Riffglass, Three.js, Three.js, Riffglass order. The slower core-only baseline uses three warmups and six batches per leg. Its p95 is thus the maximum in each leg. Timers use an isolated page. Each result contributes to a checksum.
- The [statistics](../../benchmarks/paired-samples.mjs) combine per-leg medians or nearest-rank p95s geometrically. The 10,000 bootstrap draws resample whole paired browsers. The intervals characterize these runs. Ray distribution, changing poses, browser, machine and background load can change the result. Concurrent film exports were confined to CPU 0 while the driver ran on logical CPUs 2–4.

## Reproduce

From the repository root, install the pinned dependencies with `npm ci --ignore-scripts` and set `RIFFGLASS_CHROME` to a Chromium executable.

```sh
npm run benchmark:scene-rays -- --output sah.json
npm run benchmark:scene-rays -- --center --output center.json
npm run benchmark:scene-rays -- --direct --output direct.json
```

Add `--smoke` for a quick one-browser check. The [picking tests](../../test/picking.test.mjs) also exercise shared geometry, rotated instances, roll, both projections, moving skins and morphs, UV interpolation and closed ray segments.
