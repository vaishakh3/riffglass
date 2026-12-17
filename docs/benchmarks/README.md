# Riffglass benchmarks

Use the [revision map](../release/revision-map.tsv) to match a commit in a raw report to its current ID. The columns give the previous commit, current commit and shared file tree.

[**Matched frames against Three.js r187**](stages.md) · Courtyard, 72 mantas and 72 moths on WebGL2 and WebGPU. The comparison includes the paired timing samples, pictures, geometric errors, asset sizes and reproduction commands.

[**Fly Sunthread**](../examples/sunthread/) · A 240 m race, a three-shot replay and a [test of both routes](../../test/sunthread.test.mjs). [Box collisions](box-motion/) kept every step unchanged in four games and a 64-body pile.

[**Standalone game download size**](web-transfer.md) · Seven published games and three controls. Compare complete pages, gzip sizes and decoded assets side by side.

[**Simulation across nine routes**](game-steps-4/README.md) · The proposed runtime change reduced CPU time on three primary routes but missed two latency checks. Read the decision and replay it from 108 raw records.

[**Moving shadows**](game-shadows/README.md) · Fewer draw calls still cost more time on a moving view. See the rejected change, all six recordings and a verifier.

[**One portrait, two performances**](portrait/README.md) · Watch both takes, inspect three fitted heads from several angles and check the measured contact frames, audio and geometry.

[**Mira**](mira/README.md) · Compare two speaking performances using the same six models, including measured lip seals, blinks and an SDK smile edit.

[**Waymark**](../examples/waymark/README.md) · Hear the latch in Last Train and watch the moving light in Daybreak. Both 1080p masters have ordered frame and audio comparisons. The editable clock retained 35 named groups in Blender and Three.js.

[**A closer look**](../release/agent-proof/README.md#put-one-part-in-frame) · A camera orbit frames a clock crown or a radio dial with 15–16 extra bytes of source. See paired pictures, occlusion counts and the unchanged model hashes.

[**Second Bell**](second-bell/) · Three successive changes to a ferry trailer gave the same 16 review pictures through both clients. See every call, including the stale approvals, and recount the 6,162 versus 43,991 text tokens.

[**One synth, three languages**](../release/agent-proof/README.md#editing-the-same-synthesizer-in-three-languages) · Qwen 7B delivered one of six edits in Riffglass, five in Three.js and three in Blender. The report includes missed edits, refusals and total tokens.

[**One change in English**](authoring/directions/) · The first offline editor made 15 of 40 changes and declined every ambiguous or unsupported request in a 60-case study. A [second study](authoring/directions/transfer/) raised correct edits from 11 to 16 out of 48 on two new projects. Both versions declined all 16 negative cases. On [three starters](authoring/directions/templates/) correct edits rose from 8 to 9 of 48. The [clock study](authoring/directions/waymark/RESULTS.md) regressed from 13 to 12 of 42.

The studies below cover game startup, display cadence, rendering, asset conversion and film delivery. Each reports the workload and revision it measured. Use the paired measurements within a run when comparing engines.

## Reproduce

Use Node.js 22 or newer from the repository root.

```sh
npm ci
npx playwright install chromium
npm run benchmark -- --view chase --output /tmp/rover-rally.json --image /tmp/rover-rally.png
npm run benchmark -- --view top --output /tmp/rover-rally-top.json
npm run benchmark -- --view chase --size 1920x1080 --output /tmp/rover-rally-1080p.json
```

Pass `--chrome /path/to/chrome` to try the same browser build as the published run. Pass `--smoke` for a shorter correctness check. `--swiftshader` enables a software WebGL adapter for machines without hardware acceleration. The report records the actual adapter and whether GPU timing was available.

## Finding the right control

A model choosing one change needs the possible names, values, units and shared outputs. The [SDK control sheet](../javascript-api.md#give-an-agent-the-available-controls) sends those once per target. The host can keep the revision and ask the model for one ID and typed literal or `null`. Complete sheets used **58.7–79.7% fewer tokens** than complete SDK control lists on these five projects. When you know the name, a filtered MCP page costs less.

| Target | Controls | SDK list | Full sheet | Host keeps revision | All MCP pages | MCP exact match |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Campaign | 9 | 1,372 | 513 | 473 | 697 | 185 |
| Workshop | 7 | 781 | 266 | 232 | 347 | 130 |
| Breeze | 10 | 1,373 | 567 | 527 | 711 | 166 |
| Desk film | 37 | 4,472 | 1,207 | 1,166 | 1,680 | 136 |
| Tiles | 256 | 29,378 | 5,950 | 5,907 | 9,590 | 123 |

[Raw counts](authoring/directions/sheets.json) use `o200k_base` on compact JSON with Node 24.22.3. Each MCP page counts once. The SDK list includes source spans and per-module hashes. The sheet omits these and descriptions. MCP pages have a different set of fields and the filtered column assumes an exact query. Request text, model output, tool schemas, previews and inference time are outside this comparison. These sizes say nothing about whether an agent will choose the right change.

To reproduce, run `node benchmarks/control-sheet.mjs --tokens DIR` with `js-tiktoken@1.0.21` installed in `DIR`. Omit `--tokens DIR` for byte counts only.

[**Previewing a control change**](preview-control/) · Across 30 paired runs, the SDK returned the same saved and draft PNGs as editing a temporary copy. It ran with filesystem writes disabled on three existing projects and took less time in 10 of the 30 pairs.

[**Changing one shot**](shot-reuse/) · A camera edit reduced software draws from 24 to 8. Extending the middle shot reduced draws from 28 to 12. Both MP4s matched clean renders byte for byte at 160 × 90. These counts measure work avoided. Larger renders still need timing tests.

## Building turned shapes

A sphere, cylinder, cone, torus and custom profile form 12,140 faces. Sharing the rings of the surface keeps both ends of a texture seam distinct. All five meshes matched the previous engine at every corner, including signed zero, and produced identical GLB bytes.

| Five shapes in Node 24 | Riffglass [`77b2e2c`](https://github.com/vaishakh3/riffglass/tree/77b2e2c970b9162cf6e568095c174eeedc7ca29a) | Riffglass [`454948b`](https://github.com/vaishakh3/riffglass/tree/454948ba151509542f5f436d9d14c614d50d3b44) | New / previous (95% interval) |
| --- | ---: | ---: | ---: |
| Median build time | 19.07 ms | 7.64 ms | 0.400 (0.356–0.453) |
| p95 build time | 38.02 ms | 21.99 ms | 0.578 (0.471–0.702) |
| Distinct position arrays | 45,562 | 13,639 | 0.299 |
| Distinct UV arrays | 45,562 | 13,949 | 0.306 |

[Eight fresh Node processes](revolve.json) each ran current, previous, previous, current on the same compiled recipes. Each run warmed up 16 times and built the five shapes 48 times from a fresh evaluator. The timings exclude parsing, GLB encoding and GPU upload. Array counts describe the live mesh and do not measure heap bytes. Both columns use Riffglass.

To repeat, run the [benchmark](../../benchmarks/revolve.mjs) with the current `src` from `454948b` and a copy of `src` from `77b2e2c`, with the project's dependencies available to both.

```sh
node benchmarks/revolve.mjs --reference ../previous/src --blocks 8
```

## Vertex and index memory

Both browser renderers reuse corners with identical attributes and use 16-bit
indices when every vertex fits below the WebGL2 restart value. WebGPU keeps
32-bit indices for its wave solver. This leaves UV seams, hard edges, paint,
normals and rig influences intact.

| Film and time | Instances | Meshes | Bytes before | Bytes now | Saved |
|---|---:|---:|---:|---:|---:|
| Vesper · 2.75 s | 230 | 8 | 3,078,720 | 1,208,488 | 60.7% |
| Counterlight · 5 s | 8 | 8 | 10,806,880 | 6,777,368 | 37.3% |
| Homewater · 4 s | 241 | 14 | 12,902,896 | 4,759,480 | 63.1% |
| FirstLight · 8 s | 177 | 37 | 14,996,784 | 3,676,356 | 75.5% |

Run `npm run benchmark:buffers` to [reproduce the counts](geometry-buffers.json).
The script samples each timeline and counts unpadded vertex and index data once
per distinct mesh before culling. It reconstructs the layout at `3ed637f`,
which already shared skinned and morph vertices, and checks the expanded
attribute words, triangle order, material ranges and shadow ranges for exact
equality. These counts exclude textures, poses, uniforms, driver allocations
and instance data. See [stage timings](stages.md) for time per frame.

## Sampling a school of animated characters

[Pelagic](../examples/pelagic/README.md) exports an original 5.8 m reef manta as a 1,452-triangle game asset and an 11,296-triangle close-up asset. The [model](../examples/pelagic/manta.rg) defines the geometry, weights, markings and skeleton in Riffglass.

The [CPU comparison](../../benchmarks/pose-sampling.mjs) measures a change inside Riffglass. It samples 72 distinct phases of a 17-joint cycle at 60 Hz, including joint boxes, packing and comparison with the previous upload. It excludes the scene graph, browser and draw. Each of six paired blocks runs the indexed sampler (`2b379d2`), the previous sampler (`f38f9b8`) twice, then the indexed sampler. All four runs have independent processes under the [corrected timing method](stages.md#sampling-shapes-and-skeletons). Only the skeleton module varies in this test.

```sh
mkdir -p build
git show 2b379d2:src/skeleton.mjs > build/indexed-skeleton.mjs
git show f38f9b8:src/skeleton.mjs > build/previous-skeleton.mjs
node benchmarks/pose-sampling.mjs --current build/indexed-skeleton.mjs --reference build/previous-skeleton.mjs
```

[Raw results](pose-sampling.json) on a Linux AMD EPYC 7763 host with Node 24.22.3 show **0.983 vs 6.905 ms per frame**. The geometric mean of paired ratios was 0.142 with a 95% block bootstrap interval of [0.117, 0.168]. Process CPU cost fell from 6.980 to 1.033 ms per frame. The new code groups keys once, uses binary search and reuses parent indices. Each implementation produces the same 58,752-byte joint palette per frame. Concurrent film jobs shared a separate CPU.

### Updating a complete animated scene

The stage sampler writes 3 × 4 joint matrices directly, keeps double precision until upload and shares exact clip samples across actors. A core retains up to 512 sets of matrices and 512 KiB of matrix data. Blends keep both clocks and bypass the shared table. Bounds also depend on the rest surface, so a character swapping to a simpler model keeps its own culling box.

The [same benchmark](../../benchmarks/pose-sampling.mjs) with `--scene` includes the scene graph and playback clocks. It compares Riffglass `21fd559` against `b2c21b1`, before these changes. For the first schedule, characters spaced evenly around a loop can reach one another's earlier poses. The second staggers their starts and advances time continuously, so the sampler has to calculate new matrices. Both schedules use 72 animals, 17 joints and 432 timed frames per pass. Every one of the first 144 verification frames must have identical GPU bytes and identical double-precision box centers, extents, radii and joint offsets on both sides.

| Phase schedule and raw samples | Median ms, new / previous | Ratio [95%] | p95 ms, new / previous | Ratio [95%] |
| --- | ---: | ---: | ---: | ---: |
| [Even](pose-scene-even.json) | 0.386 / 1.402 | 0.275 [0.248, 0.305] | 0.861 / 2.920 | 0.295 [0.231, 0.373] |
| [Staggered](pose-scene-stagger.json) | 1.149 / 1.771 | 0.649 [0.597, 0.704] | 2.289 / 4.009 | 0.571 [0.470, 0.700] |

Each row combines six paired blocks on Linux with Node 24.22.3 and an AMD EPYC 7763. The benchmark had three logical CPUs. Concurrent films shared a separate CPU. The revised sampler runs in a fresh process on each side of each pair, with 432 untimed frames after verification. Intervals resample whole blocks. The times cover CPU work through preparation of the upload buffer. See the next comparison for drawing and GPU completion.

```sh
for rev in 21fd559 b2c21b1; do
  mkdir -p build/$rev
  git archive "$rev" src | tar -x -C build/$rev
done
node benchmarks/pose-sampling.mjs --scene --current build/21fd559/src --reference build/b2c21b1/src --output build/even.json
node benchmarks/pose-sampling.mjs --scene --current build/21fd559/src --reference build/b2c21b1/src --stagger --output build/stagger.json
```

### Animating 72 mantas on the GPU

The [school benchmark](../../benchmarks/shoal.mjs) uses the same rest mesh and clip in three implementations. Each animal has its own clock. All 72 stay in view, so each frame must draw 104,544 triangles and show 72 distinct poses. The [Three.js control](../../benchmarks/shoal-three.mjs) loads a validated GLB and samples each cloned rig with `AnimationMixer`. Stock draws 72 skinned meshes. The instanced version uploads one matrix atlas to `InstancedMesh` and uses a joint texture on WebGL2 or a TSL storage buffer on WebGPU. It keeps the standard material lighting. [Riffglass](../../benchmarks/shoal-page.mjs) evaluates the compiled model and uses the game stage directly. It sends 58,752 bytes of affine joint matrices, no geometry and one draw per measured frame. Three's WebGPU renderer also uses a final screen pass.

Reproduce at `2855299` with `npm ci` and Chrome set in `RIFFGLASS_CHROME`. Use `--gpu` for a separate hardware run and check the adapter names in the report.

```sh
node benchmarks/shoal.mjs --frames 30 --blocks 6 --out build/gl-stock
node benchmarks/shoal.mjs --frames 30 --blocks 6 --instanced --out build/gl-batch
node benchmarks/shoal.mjs --frames 30 --blocks 6 --webgpu --out build/gpu-stock
node benchmarks/shoal.mjs --frames 30 --blocks 6 --webgpu --instanced --out build/gpu-batch
```

Chrome 159.0.8154.6 used **SwiftShader software rendering** on Linux at 640 × 360 with four-sample antialiasing. The other render on this host was paused. Each row uses six fresh browser processes. After warmup each ran Riffglass, Three, Three, Riffglass for 30 full frames apiece. Times include the scene and animation update through `readPixels` on WebGL2 or `onSubmittedWorkDone` on WebGPU. Compare only within a row. Each pair is Riffglass / Three.js r187 in ms. Ratios use the geometric mean and 95% bootstrap interval over paired blocks. The linked files include every sample, image hashes, load times, shader module hashes and both renderer profiles.

| Control and raw samples | Median | Ratio [95%] | p95 | Ratio [95%] | p99 |
| --- | ---: | ---: | ---: | ---: | ---: |
| [WebGL2 stock](shoal-gl-stock.json) | 95.07 / 101.55 | 0.936 [0.905, 0.971] | 128.66 / 136.88 | 0.940 [0.882, 1.017] | 148.00 / 153.54 |
| [WebGL2 instanced](shoal-gl-batch.json) | 88.16 / 92.14 | 0.957 [0.924, 0.994] | 116.87 / 123.17 | 0.949 [0.839, 1.079] | 140.00 / 139.82 |
| [WebGPU stock](shoal-gpu-stock.json) | 110.50 / 151.56 | 0.729 [0.709, 0.754] | 142.44 / 192.54 | 0.740 [0.681, 0.801] | 156.04 / 210.75 |
| [WebGPU instanced](shoal-gpu-batch.json) | 110.43 / 140.93 | 0.784 [0.728, 0.847] | 150.98 / 184.56 | 0.818 [0.694, 0.978] | 163.33 / 207.85 |

Both WebGPU medians clear the 10% target across their intervals. Only stock WebGPU clears it at p95 across the interval. WebGL2 misses. In particular, WebGL2 submission alone takes **1.62 / 1.19 ms median and 7.53 / 2.24 ms p95** against the instanced control. WebGPU submission takes 1.61 / 1.98 ms and 4.43 / 4.21 ms against its instanced control. Neither renderer meets 60 Hz here. These results cannot establish hardware performance.

Loading also needs work. The compiled JSON with baked textures is 479,098 bytes gzipped against a 402,733-byte GLB. With those assets already fetched, median WebGL2 model creation in the instanced run took 68.03 / 21.71 ms, setting up copies took 0.31 / 22.83 ms and completing the first draw took 290.66 / 190.97 ms. The WebGPU equivalents were 71.16 / 19.89, 0.31 / 27.70 and 445.84 / 498.30 ms. These measurements exclude navigation, import and device setup.

Five poses per run check 34,848 deformed corners apiece against the Three.js skin to within 0.003 mm. Every actor's screen region must change. Full-frame mean absolute RGB errors were 0.486–0.489 on [WebGL2](shoal-gl-batch.png) and 0.894–0.906 on [WebGPU](shoal-gpu-batch.png). Background covers most of this picture. Restricting the comparison to the union of both silhouettes raises the ranges to **3.96–4.00** and **7.32–7.39**. The renderers resolve their own antialiased edges. Riffglass also includes a sky reflection where Three's hemisphere light supplies diffuse irradiance. The full-frame gate passes with visible differences on the animals. The reports keep both measures.

### Instanced school after the animation update

These runs use the two `--instanced` commands above after the [CPU changes](#updating-a-complete-animated-scene). Chromium 159.0.8154.6 had three logical CPUs on the same Linux host. Four Riffglass film renders shared a separate CPU. This differs from the earlier runs, so compare only the engines in the same row. All **20 decoded image hashes** matched the earlier instanced runs for the same engine, backend and pose. That includes the visible silhouette differences described above.

Both engines draw 72 independently animated mantas in a single batch. Each row combines six fresh browsers, each with four 30-frame runs in the same alternating order as before. Times are in milliseconds, Riffglass / Three.js r187. Submission covers updating the scene through issuing the draw. Completion includes that time and waits for the GPU.

| Backend and raw samples | Median | Ratio [95%] | p95 | Ratio [95%] | p99 |
| --- | ---: | ---: | ---: | ---: | ---: |
| [WebGL2 submission](shoal-gl-poses.json) | 0.778 / 1.441 | 0.540 [0.512, 0.570] | 2.169 / 3.270 | 0.663 [0.607, 0.728] | 3.620 / 6.092 |
| [WebGL2 completion](shoal-gl-poses.json) | 192.72 / 190.48 | 1.012 [0.974, 1.047] | 252.43 / 245.06 | 1.030 [0.974, 1.079] | 278.73 / 266.27 |
| [WebGPU submission](shoal-gpu-poses.json) | 1.096 / 2.600 | 0.422 [0.374, 0.473] | 4.034 / 12.521 | 0.322 [0.227, 0.483] | 9.356 / 22.138 |
| [WebGPU completion](shoal-gpu-poses.json) | 229.81 / 312.54 | 0.735 [0.673, 0.795] | 310.22 / 412.01 | 0.753 [0.674, 0.869] | 328.89 / 465.37 |

WebGPU cleared the 10% completion target at both percentiles on SwiftShader. WebGL2 submission improved relative to the control. Its completed frames were slightly slower and both intervals include a tie. Neither backend reached 60 Hz here. Physical GPU results are still open.

### Opening a school of mantas

Which part of the wait comes from rebuilding the model? Use `node benchmarks/shoal.mjs --instanced --startup --prepared --blocks 12 --out build/shoal-load`. Substitute `--packed` to run the mesh recipe in the browser with the same packed textures. The prepared version indexes vertices, stores shared skeletons once and inflates an immutable `input` in parallel with its textures. The control loads a GLB with Three.js r187 and sets up the instanced renderer above.

These WebGL2 runs start after fetching assets, importing code and initializing the device. They include decoding the model, setting up 72 characters with distinct clocks, submitting the first 640 × 360 four-sample frame and waiting for `readPixels`. The first draw includes shader compilation and uploads. The first four rows alternate the starting engine across twelve fresh Chrome 159 processes on Linux with SwiftShader. Later rows use sixteen (`--blocks 16`). Two consecutive processes form one ABBA block. Each column measures Riffglass / Three.js in ms, using geometric means over the paired blocks. Total times are computed per run before averaging. Payloads use gzip and exclude engine code.

| Model and measurements | Payload in bytes | Decode | Decode + setup | First draw | Total | Total ratio [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [Recipe](shoal-load-recipe.json) · `972cb5f` | 292,646 / 402,733 | 103.80 / 24.80 | 104.31 / 50.90 | 356.73 / 269.17 | 464.27 / 321.21 | 1.445 [1.273, 1.599] |
| [Prepared](shoal-load-prepared.json) · `972cb5f` | 308,845 / 402,733 | 13.00 / 23.99 | 13.48 / 50.59 | 351.52 / 247.48 | 365.09 / 299.67 | 1.218 [1.063, 1.345] |
| [Prepared, new sRGB filter](shoal-load-mips.json) · `68f851c` | 308,845 / 402,733 | 23.76 / 39.85 | 24.34 / 77.40 | 532.16 / 389.76 | 558.97 / 472.99 | 1.182 [1.013, 1.383] |
| [Prepared + GPU buffers](shoal-load-buffers.json) · `c1986fe` | 351,750 / 402,733 | 21.62 / 26.49 | 22.45 / 60.87 | 359.61 / 283.08 | 384.30 / 348.11 | 1.104 [1.029, 1.191] |
| [Buffers, texture storage and shader queue](shoal-load-storage.json) · `e69a086`¹ | 351,750 / 402,733 | 18.41 / 27.97 | 19.04 / 61.12 | 315.83 / 283.35 | 335.55 / 349.11 | 0.961 [0.894, 1.029] |

¹ This row used the engine in `e69a086` with the benchmark in `c1986fe`. The updated benchmark preloads the WebGPU shading module and labels the prepared model's extra buffers.

Compare within each row. Both engines slowed down on the third run. Preparing the model, bounding each joint at rest and packing GPU attributes adds 59,104 compressed bytes over the recipe. It brings decode and setup below the control. Total WebGL2 time still misses 0.90 and the last interval includes a tie. The five Riffglass picture hashes match the animated WebGL2 run above in every case. Navigation and download still matter in a full game.

[WebGPU, prepared with buffers](shoal-load-gpu.json) at `e69a086` uses `--prepared --instanced --startup --webgpu --blocks 16`. Both shading modules load before timing. This comparison waits for `onSubmittedWorkDone` on the two WebGPU queues. Riffglass / Three.js took **20.80 / 28.69 ms** to decode, **21.41 / 63.29 ms** through actor setup and **362.11 / 714.90 ms** for the first completed draw. Total **384.89 / 780.37 ms** gave a ratio of **0.493 [0.430, 0.570]**. All five pictures matched their earlier WebGPU hashes. This clears the 0.90 target for this scene on SwiftShader. Separate completion methods and driver stacks make comparisons across APIs unreliable.

## Moving underwater light

[Underwater lighting](../underwater.md) projects moving lines of concentrated light onto a tilted view of a sand bed. How much does the pattern flicker as it moves? Run `npm run benchmark:underwater`. For each of four times, [the test](../../benchmarks/underwater.mjs) draws the same 240 × 135 view with one central sample, an analytic pixel filter, and 8 × 8 unfiltered samples averaged in linear light. This measures reconstruction error against that high-sample image. It does not test the physics against a real pool.

| [Single sample](underwater-point.png) | [Filtered](underwater-filtered.png) | [64-sample reference](underwater-reference.png) |
| --- | --- | --- |
| ![Single point per pixel](underwater-point.png) | ![Filtered bright folds](underwater-filtered.png) | ![Sixty-four points per pixel](underwater-reference.png) |

| Error against the reference, 8-bit channels | Single sample | Filtered |
| --- | ---: | ---: |
| Mean absolute RGB over each frame | 4.66–4.74 | 1.47–1.48 |
| p95 of worst channel per pixel | 28–29 | 10–11 |
| Pixels with a channel off by more than 8 | 23.1–23.5% | 6.6–6.9% |
| Mean absolute error in the frame-to-frame RGB change, first 1/24 s | 1.588 | 0.507 |

[The report](underwater.json) includes the scene source, per-frame errors and RGBA hashes. A separate [renderer test](../../test/underwater.test.mjs) compares eight frames at 128 × 72 without multisampling. On Chrome 159 with SwiftShader the largest average difference from software was 0.023 for WebGL2 and 0.023 for WebGPU, including the camera roll, clear coat, entry from air, bloom and seek cases. The direct lighting and view attenuation also have an analytic test on a traced ray. The shafts are checked against 65,536 midpoint samples along each of four segments.

## Atelier path tracing

The [scene](../examples/atelier.rg) contains 5636 triangles, including a warm ceiling light and colored studio walls. A white plaster pedestal holds a rough brass sphere. A painted red ball is close to the camera. The other sphere has a clear coat. All runs here use 160 × 90 pixels, four indirect bounces, no path clamp, exposure 0.82 and the same ACES display curve.

```sh
npm run benchmark:atelier -- --convergence --out build/atelier-filter
npm run benchmark:atelier -- --samples 64 --budget 250000 --out build/atelier-webgpu
npm run benchmark:atelier -- --samples 1024 --budget 250000 --out build/atelier-webgpu-1024
```

The first command runs only the Riffglass tracer. The other two compare it with Three.js r187, three-gpu-pathtracer 0.0.31 and three-mesh-bvh 0.10.1. Use `--chrome` to select a browser. WebGPU defaults to SwiftShader. Use `--gpu` to request the system adapter and inspect the recorded adapter information. Add `--smoke` to either command for a much smaller installation check.

### Independent light transport

[The harness](../../benchmarks/atelier.mjs) sends the actual exported GLBs, including the double-sided emissive panel, through Three.js GLTFLoader into [its WebGPU path tracer](../../benchmarks/atelier-page.mjs). A plain diffuse surface disables the extra dielectric lobe on the Three.js side. Both tracers have a black environment and no other light. Each image includes every pixel. The comparison uses the raw paths with no denoising. Both images go through the same display transform to isolate light transport.

| Paths per pixel | Riffglass | Three.js and three-gpu-pathtracer | Mean RGB error | p95 largest channel error | Pixels over 8 |
| ---: | --- | --- | ---: | ---: | ---: |
| [64](atelier-64.json) | ![Riffglass with 64 paths](atelier-64-riffglass.png) | ![Three.js with 64 paths](atelier-64-three.png) | 8.710 | 51 | 48.32% |
| [1,024](atelier-1024.json) | ![Riffglass with 1024 paths](atelier-1024-riffglass.png) | ![Three.js with 1024 paths](atelier-1024-three.png) | 2.935 | 14 | 15.46% |

The 1,024-path run meets the four-level mean RGB target. The 64-path run misses it. Independent random samples contribute to both errors. Even the longer render leaves visible speckles and disagreement in the shadows. This study measures one small shot under an area emitter. It cannot establish the accuracy of glass, moving lights or temporal stability.

Both records come from a shared Linux host with Chrome 159 on SwiftShader. The WebGPU runs completed exactly the requested number of samples at **every** pixel. The elapsed times include contention with other render jobs and use different backends. They are diagnostic only. No speed ratio is inferred.

### Filter convergence

![Unfiltered 16-sample image, filtered 16-sample image and independent 1024-sample reference](atelier-convergence.png)

Each pair uses exactly the same raw paths, once with the filter disabled and once with it enabled. The reference uses 1024 paths per pixel and a separate seed. The left and middle panels are the two 16-sample results with seed 72. See the [full measurements](atelier-convergence.json) for SHA-256 hashes, signed bias, proportion above eight and both additional seeds. Errors use display codes from 0 to 255. The p95 column uses the largest channel difference per pixel.

| Samples and seed | Mean RGB, raw | Mean RGB, filtered | p95 raw → filtered |
| --- | ---: | ---: | ---: |
| 8, 11 | 10.38 | 4.44 | 51 → 22 |
| 16, 72 | 8.86 | 3.72 | 45 → 19 |
| 16, 100 | 9.09 | 3.83 | 46 → 19 |
| 16, 1307 | 9.06 | 3.83 | 46 → 20 |
| 32, 17 | 7.69 | 3.24 | 39 → 16 |
| 32, 1831 | 7.70 | 3.19 | 39 → 16 |
| 64, 21 | 6.40 | 2.82 | 32 → 14 |

The spatial filter improves every pair here. It misses the four-level target at eight samples. Softening of reflections is visible on the brass. The reference still has noise. This test measures convergence in one still and says little about flicker, small moving highlights or the fidelity of a different rendering engine.

## Independent texture layouts

[The import test](../../test/three-picture.test.mjs) sends one GLB through both Riffglass and Three.js r187 GLTFLoader. The sphere and box use separate texture sets with unequal scales, rotation, a negative normal scale along U, repeated paint and clamped glow. The normal texture uses the file's tangents. The floor uses neither texture set. The difference image multiplies each absolute channel error by four.

![Riffglass, Three.js and absolute difference times four](r187-layouts.png)

On Linux with Chromium 159 and SwiftShader, the 200 × 200 comparison had a mean absolute RGB error of 0.080 out of 255 and a 95th percentile largest channel error of zero. 0.608% of pixels differed by more than two levels and 0.273% by more than eight. The worst pixel differed by 182. The full frame includes silhouettes and texel boundaries. This is a picture comparison.

```sh
RIFFGLASS_PICTURE_REPORT=1 RIFFGLASS_PICTURE_SHEET=/tmp/model.png \
  node --test --test-name-pattern='an imported GLB matches' test/three-picture.test.mjs
```

Set `RIFFGLASS_CHROME` to a WebGL2-capable Chromium executable. The independent image ends in `-independent.png`. [The separate map tests](../../test/uv-layouts.test.mjs) exercise all five images, including occlusion, and compare WebGL with the CPU renderer.

## Stage budgets

```sh
npm run benchmark:stages -- --check
```

This times each stage of the work on every template, in Node.js with no GPU, browser or FFmpeg: compiling the project, working out its models, building its models and games, drawing one film frame with the software renderer at 320×180 (the mean of three frames spread over each film), and one game tick of the template's own input script. Each figure is the fastest of 15 rounds, each from an empty `build` folder.

A budget is not in milliseconds, which would hold on one machine only. Each round also times a fixed piece of plain JavaScript work, the yardstick, and a stage is counted in units of it: a stage of 0.5 units takes half as long as the yardstick on the same machine. Across four runs on the machine below (a unit of about 23 ms) and two on GitHub's Linux runners (units of 9 ms and 15 ms), a stage's units differed by at most 1.6 times.

With `--check` the run exits 1 when a stage takes more units than its budget in [budgets.json](../../benchmarks/budgets.json), when a stage has no budget, or when a budget names a stage that no longer exists. CI runs it on Linux with Node.js 24 on every push. A budget is one and a half times the most units the stage took in those six runs, so it catches a stage that becomes about twice as slow, not one that becomes 20% slower. A game tick under 0.01 units has a budget of 0.01. [Harness](../../benchmarks/stages.mjs) · [Raw results](stages.json)

| Stage, on an 8-thread Xeon 8259CL with Node.js 24 | Rover Rally | Asset | Motion | Game | Stage |
| --- | ---: | ---: | ---: | ---: | ---: |
| Compile | 2.65 ms | 1.06 ms | 0.943 ms | 1.7 ms | 4.05 ms |
| Models worked out | 5.17 ms | 2.98 ms | – | – | – |
| Models and games built | 37.1 ms | 15.4 ms | – | 10.1 ms | 12.7 ms |
| One film frame at 320×180, software | 11.4 ms | – | 1.63 ms | 1.37 ms | 127 ms |
| One game tick | 0.002 ms | – | – | 0.785 ms | 0.03 ms |

Not covered: WebGL frame time, MP4 encoding time on its own and Studio. Those have the measured runs below but no budget. Delivery has memory and time budgets under [1080p delivery](#delivering-the-30-second-trailer-at-1080p-and-4k).

## Renderer comparison

The published run used an Apple M1 Max with 32 GB RAM, macOS 26.5.1, headless Chrome 158.0.8127.88 with ANGLE Metal, and Three.js r187. Both renderers draw one merged batch. The chase view uses 1,450 triangles and 4× MSAA at 640 × 360 and 1920 × 1080. The top-down view uses 552 triangles and the same nearest-sampled sprite atlas at 640 × 360. They share the same interleaved buffer, GLSL shaders, camera and 60 Hz simulation poses. The Three.js adapter uses `WebGLRenderer` and an interleaved `BufferGeometry` with `RawShaderMaterial`. The shader handles projection and clipping in both adapters. The page renders each adapter alone and releases its context before starting the next one. [Three.js WebGLRenderer](https://threejs.org/docs/pages/WebGLRenderer.html)

The run order is Riffglass, Three.js, Three.js, Riffglass. Each run warms up for 60 frames, then measures 360. The JSON contains all CPU and animation interval samples and the available GPU timer queries. Percentiles use nearest rank on pooled samples. The animation interval count excludes the first measured callback of each run.

| Metric | Definition |
| --- | --- |
| CPU submission | Wall time around the shared frame parameter update and the synchronous renderer call, measured with `performance.now()` on a cross-origin-isolated page |
| GPU draw | WebGL2 `EXT_disjoint_timer_query_webgl2` duration for each clear and draw. Reports omit disjoint series. |
| Animation frame interval | Timestamp difference between successive `requestAnimationFrame` callbacks. The report includes the share over the PRD’s 20 ms threshold. |
| Pixel equality | RGB readback from both renderers at fixture indices 60, 120, 180, 300 and 420. Readbacks run separately from timed draws. |

The scene is deliberately a small batch with project-specific shaders. This isolates overhead against an equivalent Three.js implementation. The measured CPU interval excludes simulation, input, DOM updates, capture, and display latency. Frame cadence includes browser scheduling. Results apply to this workload and driver. Multi-object scenes, lighting complexity, WebGPU, asset streaming and production-scale games need separate profiles. [Animation frame timing](https://developer.mozilla.org/en-US/docs/Web/API/Window/requestAnimationFrame) · [WebGL2 GPU timer query](https://registry.khronos.org/webgl/extensions/EXT_disjoint_timer_query_webgl2/)

## Asset and production checks

- Build the three reference GLBs and validate each with the pinned Khronos glTF Validator. Report errors, warnings and triangle counts. [Khronos glTF Validator](https://github.com/KhronosGroup/glTF-Validator)
- Generate all 90 checkpoint frames at 320 × 180. Re-evaluate a permutation of all 90 indices and compare the PNG hashes. Locate the first frame at the third gate from the sampled position.
- Alternate the wheel radius between 0.29 m and 0.39 m in one declaration. Time 12 post-warmup runs from the source write through project check, build of two mesh bundles and two HTML games, and evaluation and generation of one authored trailer PNG. Exclude final hash verification. Compare all nine selected artifacts after each edit. Verify that the original take and its checkpoint frame remain byte-identical.
- Workflow latency is a machine measurement. The PRD’s paired, human edit-time comparison against an experienced Three.js and media workflow requires a separate creator trial.

[Chase timings](rover-rally-webgl2.json) · [Top-down timings](rover-rally-top.json) · [1080p chase timings](rover-rally-1080p.json) · [Chase frame](rover-rally-webgl2.png) · [Top-down frame](rover-rally-top.png)

## Authored 3D scenes and instancing

```sh
npm run benchmark -- --view stage --size 1920x1080 --output /tmp/kinetic-scene.json --image /tmp/kinetic-scene.png
npm run benchmark -- --view stage --instances 256 --size 1920x1080 --output /tmp/stage-instancing.json
```

The first profile samples authored Kinetic Signal object poses and both camera projections. Four visible objects use three mesh buffers and 612 triangles. The second arranges 256 independently rotating copies of a mesh from the clip, totaling 12,288 triangles. Both adapters use the same indexed geometry, GLSL, depth test, clear color, camera, and per-instance data. The Three.js adapter uses `WebGLRenderer`, `InstancedBufferGeometry`, and `RawShaderMaterial`. The harness uses the same warmup, run order, GPU queries, and timing windows as the Rover Rally profiles. Pose sampling and asset creation occur before timing.

CPU submission p95 favored Riffglass in both profiles. The GPU p95 measurements favored Riffglass on Kinetic Signal and Three.js in the 256-instance run. The 256-instance GPU medians were 0.343 ms and 0.342 ms. Per-run GPU tails are included in the raw reports. Five distinct 1080p snapshots matched exactly in each profile. These measurements cover the bundled opaque shader and the Apple M1 Max ANGLE Metal driver. [Three.js instanced geometry](https://threejs.org/docs/pages/InstancedBufferGeometry.html) · [Kinetic Signal timings](kinetic-scene.json) · [Instancing timings](stage-instancing.json) · [Frame comparison](kinetic-scene.png)

## Lit scenes, each engine's own pipeline

```sh
npm run benchmark -- --gpu --view lit --size 1280x720 --output /tmp/lit-scene.json --image /tmp/lit-scene.png
npm run benchmark -- --view lit --instances 1024 --size 1280x720 --output /tmp/lit-scene-1024.json
```

The profiles above give Three.js Riffglass's shaders, so they measure submission overhead. This one does not share shaders. A yard of matte crates, smooth metal posts and glowing plastic cones turns under a sun with a 2048-pixel shadow map, an even sky, one lamp and an ACES curve, while the camera circles. Riffglass draws it with its stage renderer. Three.js draws it the way a Three.js project would: `InstancedMesh`, `MeshLambertMaterial` for matte paint and `MeshStandardMaterial` for authored surfaces, a `DirectionalLight` with `PCFShadowMap` fitted to the same bounds, a `PointLight`, a one-color environment for the sky, and `ACESFilmicToneMapping`. Both use 4× MSAA and update every instance each frame.

The pictures are close and not equal: the mean RGB difference over five frames was 0.5 of 255 with 144 props and 1.8 with 1,024, mostly at shadow edges and on the metal posts. The harness refuses a mean above 4.

Frame time here is wall time: 30 frames are submitted back to back and one pixel is read, which cannot return until all of them are drawn. It covers script, driver and drawing together. Twelve batches per run, two runs per engine in the order Riffglass, Three.js, Three.js, Riffglass, after one unrecorded pass of each. CPU submission is the script time of one frame at display rate.

Add `--gpu` to ask headless Chrome on Linux for the graphics card; without it Chrome there draws in software. Each report records the renderer WebGL got.

**NVIDIA Tesla T4**, Chrome 156 through ANGLE Vulkan, driver 580, on a cloud Xeon machine:

| Props | Engine | CPU submission p50 / p95 | Frame time p50 / p95 |
| --- | --- | --- | --- |
| 144 | Riffglass | 0.21 / 0.36 ms | 0.42 / 0.56 ms |
| 144 | Three.js r187 | 0.34 / 0.53 ms | 0.43 / 0.50 ms |
| 1,024 | Riffglass | 0.38 / 0.53 ms | 0.58 / 0.85 ms |
| 1,024 | Three.js r187 | 0.58 / 0.79 ms | 0.66 / 0.80 ms |

**Software**, the same Chrome drawing with SwiftShader on the same machine:

| Props | Engine | CPU submission p50 / p95 | Frame time p50 / p95 |
| --- | --- | --- | --- |
| 144 | Riffglass | 0.23 / 0.38 ms | 118 / 125 ms |
| 144 | Three.js r187 | 0.41 / 0.63 ms | 129 / 139 ms |
| 1,024 | Riffglass | 0.39 / 0.59 ms | 178 / 188 ms |
| 1,024 | Three.js r187 | 0.60 / 0.93 ms | 216 / 228 ms |

On the T4 a Riffglass frame took about 3% less time at the median with 144 props and 13% less with 1,024. Both engines draw this scene in under a millisecond there, so it does not load the card, and most of a frame is script and driver time, where Riffglass submits less. On the software rasterizer, where shading dominates, a Riffglass frame took about 9% less time with 144 props and 18% less with 1,024. Each figure is one run. T4 medians moved by up to 10% between runs on different days, and software medians by more: on the day of this table a second run of the 1,024-prop software row read 189 ms for Riffglass and 290 ms for Three.js. The 144-prop T4 row is inside that variation: eight later runs at 640 × 360, over three commits, read 0.33 to 0.38 ms for Riffglass and 0.30 to 0.37 ms for Three.js, with Three.js ahead in most, so neither engine leads there.

The 144-prop yard is much smaller than its 60 m floor, so Riffglass draws a second, finer shadow map around what the camera looks at (see [scenes](../scenes.md)), and the Three.js shadow camera is fitted to that finer map. Since then a third, wider map surrounds the second, so Riffglass draws shadow depths three times in that row and Three.js once. With the third map switched off, two runs on the same day read 0.40 and 0.38 ms against 0.42 and 0.41 ms with it: about 0.02 ms a frame on the T4. The software 144-prop row was measured before the third map and not rerun. The 1,024-prop yard fills the floor and gets one map in both.

An earlier version of the stage shader was 18 to 32% slower than Three.js in software. Two changes closed that: the shadow lookup now uses the hardware depth-comparison sampler instead of nine fetched texels compared in branches, and switches that hold for a whole frame (lit, projection, tone curve, lamp count, shadows, fog) are compiled into the shader as constants, one linked program per combination met.

A later pass took the T4 figures further. The even share of nine shadow texels is now read in four blended lookups instead of nine, a surface's color is made linear at each corner instead of each pixel, and a frame with no images on any mesh compiles the image switches away. Unthrottled on the T4, a 144-prop frame went from 0.385 ms, behind Three.js at 0.340 ms in that run, to 0.313 ms. Software figures in this table are lower for both engines than in the earlier report; they were taken on a quieter machine, and only the ratio between the engines should be read from them. A third pass found that, in software, a lamp cost 20 ms a frame for a shadow lookup no lamp in the scene asked for; a frame without a shadow-casting spot now leaves that lookup out, which took the 144-prop software frame from 115 ms to 95 ms with the same picture. The table above was taken after the finer shadow map was added, on a slower day for the software rasterizer: both engines read higher than the 95 ms and 109 ms of that pass.

**Heavier: 4,096 props at 3840×2160 on the T4** (`--gpu --view lit --instances 4096 --size 3840x2160`), where drawing is a larger share of the frame:

| Engine | CPU submission p50 / p95 | Frame time p50 / p95 |
| --- | --- | --- |
| Riffglass | 1.06 / 1.27 ms | 2.38 / 2.49 ms |
| Three.js r187 | 1.17 / 1.49 ms | 3.00 / 3.13 ms |

A Riffglass frame took about 20% less time. The mean RGB difference was 1.4 of 255. This yard is wider than the 60 m floor, so the outer props stand over the background, and the shadow map covers 90 m at the same 2048 pixels. The camera takes 37 steps round the circle instead of 150 so the fixture stays loadable; 16,384 props did not load in the harness and are not measured. Even here both engines stay far under a 16.7 ms frame, so this is still not a scene the T4 struggles with.

These are one card, one driver and one scene family. No integrated or mobile graphics has been measured. The reports also hold timer-query samples; on this driver they arrive in steps of about 2, 5 and 16 ms for both engines and are not used. Draw calls and triangles are reported as each engine counts them and are not comparable: Three.js includes its shadow pass.

[T4, 144 props](lit-scene-t4.json) · [T4, 1,024 props](lit-scene-1024-t4.json) · [Software, 144 props](lit-scene-software.json) · [Software, 1,024 props](lit-scene-1024-software.json) · [T4, 4,096 props at 4K](lit-scene-4096-4k-t4.json) · [Frame](lit-scene-t4.png)

**Levels of detail: dense props, with and without `withDetail`** (`--gpu --view lit --instances 4096 --size 3840x2160`, then `--dense` or `--detail`). The props are a 2,208-triangle ball, a 512-triangle turned post and a 128-triangle cone. With `--detail` each has two lighter copies from `simplify`, shown from 30 m (4 mm tolerance) and from 80 m (12 mm). The benchmark applies the same distance rule as `withDetail` when it builds the fixture, and both engines are handed the chosen meshes, so this measures what the levels save, not one engine against the other.

| Props drawn | Triangles in view | Riffglass frame p50 / p95 | Three.js r187 frame p50 / p95 |
| --- | --- | --- | --- |
| Full meshes | 3.89 million | 5.81 / 5.94 ms | 6.22 / 6.56 ms |
| Levels of detail | 0.38 to 0.40 million | 2.21 / 2.37 ms | 2.53 / 2.66 ms |

The levels cut a Riffglass frame by 62% (2.6 times as many frames) for a tenth of the triangles; Three.js gains as much from the same meshes. One run each. Drawn at the first camera position by the film renderer (`--difference`), the picture with levels differs from the full one by 1.4 of 255 on average; 5.6% of pixels differ by more than 8, on prop edges and the metal highlights. [A crop of both](lit-scene-detail.png), full meshes above. From this camera most props are beyond 30 m, so a closer camera would save less.

[T4, dense](lit-scene-dense-4k-t4.json) · [T4, levels of detail](lit-scene-detail-4k-t4.json)

## Slanted-surface texture filtering

`npm run benchmark:slant -- --chrome <path> --gpu` draws one 60 m floor running to the horizon with all five images on it (color, normal, surface, glow, shade; 512 pixels each, `smoothTextures()`), lit by a sun and a sky without shadows. It draws the floor with the shipped shader (up to 8 reads per image per pixel), with the cap set to 1 (the shader before slanted filtering) and with the cap set to 64 as a control. Median milliseconds per frame over 50 batches of 50 frames on an NVIDIA Tesla T4 through ANGLE Vulkan, 5th to 95th percentile in brackets:

| Size | 1 read | 8 reads (shipped) | 64 reads |
|---|---|---|---|
| 3840×2160 | 0.78 (0.76–0.81) | 0.90 (0.87–0.93) | 1.24 (1.21–1.28) |
| 1920×1080 | 0.23 (0.21–0.28) | 0.26 (0.25–0.35) | 0.38 (0.36–0.43) |

Slanted filtering adds about 0.12 ms to a 4K frame of this scene, 15%. This is one scene on one graphics card, one run per size; the floor covers about half the picture, and most of it is not stretched enough to use all 8 reads. No integrated or mobile graphics were timed.

[T4, 4K](slant-filtering-4k-t4.json) · [T4, 1080p](slant-filtering-1080p-t4.json)

## Spots that cast shadows

`npm run benchmark:spot-shadow -- --chrome <path> --gpu --size 3840x2160` draws a 12 m floor with 36 crates, metal drums and balls under a sun, a sky and four spots, with the ACES tone curve, in the stage WebGL renderer. The same scene is drawn with no shadows, with one, two and four of the spots casting, with the sun casting, and with the sun and one spot casting; the six take turns. Median milliseconds per frame over 50 batches of 50 frames (5th–95th percentile), each batch closed by reading a pixel back, on an NVIDIA Tesla T4 through Vulkan:

| Size | No shadows | One spot | Two spots | Four spots | Sun | Sun and one spot |
|---|---|---|---|---|---|---|
| 3840×2160 | 0.82 (0.80–0.89) | 1.34 (1.31–1.41) | 1.76 (1.73–1.80) | 2.55 (2.51–2.61) | 1.02 (0.99–1.08) | 1.54 (1.50–1.59) |

Each shadow-casting spot adds about 0.4 to 0.5 ms to a 4K frame of this scene, so four cost about 1.7 ms; sun shadows add about 0.2 ms. This is one scene on one graphics card, one run; no integrated or mobile graphics were timed, and Three.js was not timed on this scene.

A spot added about 0.3 ms, and four about 1.2 ms, before its shadows allowed for the join between two faces (see [scenes](../scenes.md)): a pixel with any cell in front of it now reads up to 49 cells of the shadow grid where it read 4 blended ones. The earlier run is kept.

[T4, 4K](spot-shadow-joins-4k-t4.json) · [T4, 4K, before joins were allowed for](spot-shadow-4k-t4.json)

### A sky image

The same benchmark also draws the scene, with no shadows, with a 512-pixel sky image for its sky light (`withSkyImage`) and with that image shown behind the scene. Median milliseconds per frame, 5th to 95th percentile in brackets, from a later run of the whole benchmark on the same card:

| Size | Plain sky | Sky image | Sky image, shown |
|---|---|---|---|
| 3840×2160 | 0.86 (0.82–0.90) | 0.93 (0.89–0.98) | 1.16 (1.12–1.22) |

Lighting from a sky image adds about 0.07 ms to a 4K frame of this scene, and showing it about 0.23 ms more; the floor and props cover roughly half the picture, and only the uncovered half is filled. One scene, one card, one run; Three.js was not timed on this scene.

[T4, 4K](sky-image-4k-t4.json)

### A lamp that casts shadows

The same benchmark also draws the scene, with no other shadows, with one more lamp that shines all round, first without and then with shadows (`withLamp(..., shadows = 1)`). Median milliseconds per frame, 5th to 95th percentile in brackets, from the same run as the spots above:

| Size | Lamp, no shadows | Lamp, shadows | No lamp, no shadows | One spot, shadows |
|---|---|---|---|---|
| 3840×2160 | 0.94 (0.91–0.99) | 1.87 (1.84–2.01) | 0.82 (0.80–0.89) | 1.34 (1.31–1.41) |

A lamp's shadows add about 0.9 ms to a 4K frame of this scene, under twice what one spot's add (0.52 ms). The lamp draws the scene's depths six times, once down each axis. One scene, one card, one run; Three.js was not timed on this scene. Before joins were allowed for, the lamp's shadows added about 0.8 ms.

[T4, 4K](spot-shadow-joins-4k-t4.json) · [T4, 4K, before joins were allowed for](lamp-shadow-4k-t4.json)

### See-through parts

Each object with a see-through part is drawn alone, in order of distance, so many of them cost frame time. The lit yard above was drawn with its cones given `.opacity(0.5)`, a third of the props. Median milliseconds per frame on the T4, two runs each:

| Props, size | No see-through parts | A third see-through |
|---|---|---|
| 144, 640×360 | 0.37, 0.38 | 0.52, 0.55 |
| 4,096, 3840×2160 | 2.53, 2.54 | 4.44, 4.47 |

That is about 1.4 microseconds for each see-through object in the larger scene, including the shade it casts under the sun. The yard was changed by hand for these runs, so no result file is kept, and Three.js was not timed: its side of this benchmark draws every prop solid.

## Static GLB export

```sh
npm run benchmark:assets -- --output /tmp/riffglass-glb.json
```

The exporter test runs on Node without a browser. It prepares one shared set of indexed positions, normals, material groups, and bounds for each of four assets. The Three.js baseline builds a single indexed `BufferGeometry` with material groups and uses the stock `GLTFExporter`. A minimal Node adapter supplies the browser’s `FileReader` operation. The largest fixture merges 24 copies of the high-detail rover. [Three.js GLTFExporter](https://threejs.org/docs/pages/GLTFExporter.html)

After 64 warmup exports per engine per asset, two 64-sample runs per engine measure encoding to GLB bytes in memory. They exclude procedural generation, input buffer setup, disk I/O, validation and reimport. Both outputs are validated by Khronos and independently reloaded with `GLTFLoader`. The comparison hashes every indexed position and normal in triangle order per material and compares decoded material values. The geometry check preserves winding and catches changes hidden by file-size and triangle-count comparisons. This profile covers solid-material static geometry. [Three.js GLTFLoader](https://threejs.org/docs/pages/GLTFLoader.html) · [Raw export samples and geometry hashes](glb-export.json)

### Vertex paint on Pip

<img src="pip-painted.png" width="272" alt="Pip with a red parka, amber goggles and turquoise scarf, rendered from the vertex-painted GLB">

Run `npm run benchmark:paint -- --pictures build/paint` with Chromium installed. Set `RIFFGLASS_CHROME` or pass `--chrome` for a particular executable. The [script](../../benchmarks/pip-paint.mjs) builds [Pip](../examples/rimepost/hare.rg) three ways. `Pip.vertexColors()` moves the paint into normalized linear RGB. `Pip.vertexColors().quantized()` also uses [compact geometry](../formats.md#compact-glb-files). The files in the output folder are the same GLBs passed to both importers.

| [Five views](pip-paint.json) | Material colors | Vertex colors | Vertex colors + compact geometry |
| --- | ---: | ---: | ---: |
| Three.js WebGL draw calls per frame | 53 | 5 | 5 |
| Riffglass material ranges on import | 3 | 2 | 2 |
| Distinct position rows | 12,156 | 12,156 | 12,156 |
| Triangles | 21,320 | 21,320 | 21,320 |
| GLB bytes | 441,272 | 519,608 | 373,912 |
| Gzip bytes at level 9 | 215,530 | 213,745 | 172,452 |

Chromium 159 with SwiftShader, Three.js r187, 384 × 384, no antialiasing. Each GLB passed Khronos validation with zero warnings or errors. `WebGLRenderer.info.render.calls` counts the draws after one warm-up per model for the environment map. Riffglass batches compatible materials into ranges. The table gives range counts from the imported geometry, separate from actual Three.js submissions. Each export shares one position accessor across primitives.

The two loaders use the file’s PBR factors, the same camera, a directional light and a uniform sky. Three.js uses a constant equirectangular light map so glossy materials see the sky. The script compares every pixel. Switching from material to vertex colors changed mean absolute RGB by at most 0.00038 out of 255 within either renderer. Adding compact storage kept that difference from the original under 0.024. The largest motion of any vertex in Three.js was 0.0244 mm. The largest change in normal direction was 0.350°. The largest mean difference across renderers was 0.01131 out of 255. These are image, size and batching results. They do not measure frame time.

[Blender 4.3.2](pip-blender.json) read the same vertex and triangle counts for all three models. Both painted files had 63,960 color entries. The Blender check measures distance to the closest original vertex because the importer can change vertex order. After the Chromium run, reproduce it with

```sh
blender --factory-startup --background --python-exit-code 1 \
  --python benchmarks/pip-blender.py -- build/paint
```

### Named bridge GLB export

```sh
npm run benchmark:assets -- --bridges --output /tmp/riffglass-named-glb.json
```

This fixture uses the same in-memory benchmark with the Creek and Canal variants. Both encoders preserve the `riffglassPart` key on each material. Khronos validation reports zero errors and warnings, and independent reimport confirms matching keys, colors, metallic and roughness values, and indexed positions and normals. The report includes 128 timed encodes per engine and variant on Apple M1 Max with Node 24.15.0 and Three.js r187. [Raw timings and material hashes](named-glb-export.json)

| Variant | Triangles | Riffglass p50 / p95 | Three.js p50 / p95 | Riffglass / Three.js bytes |
| --- | ---: | ---: | ---: | ---: |
| Creek Crossing | 180 | 0.018 / 0.032 ms | 0.111 / 0.177 ms | 12,516 / 12,548 |
| Canal Crossing | 276 | 0.017 / 0.021 ms | 0.119 / 0.141 ms | 17,736 / 17,768 |

## Static box raycasts

```sh
npm run benchmark:collision -- --output /tmp/riffglass-collision.json
```

The harness reads Docking Bay’s evaluated closed collision world and tests it at its authored size and in a layout with 46 copies. Each profile checks 512 seeded finite segments with the same millimeter inputs, layer masks, sensor selection, and lexical tie order. Every segment begins above the geometry. Before timing, the harness verifies hit/miss, collider ID, and normals exactly, and compares contact position and distance within 0.0000001 m. The largest measured difference was about 1.4 × 10⁻¹⁴ m. [Docking Bay collider source](../../templates/stage/main.rg) · [Riffglass collision semantics](../collision.md)

The flat Three.js adapter uses the stock `Ray.intersectBox` on each eligible `Box3`. The second Three.js adapter first rejects boxes outside the segment’s bounding box. Riffglass applies the same bounding-box rejection and uses its spatial index for the 506-box layout. Each adapter warms up for 12 batches, then runs 30 timed batches with a rotating starting order. Times cover all 512 queries per batch. Fixture setup, index construction, correctness checks, and disk I/O finish before measurement. [Three.js Ray API](https://threejs.org/docs/pages/Ray.html) · [Harness and raw results](collision-raycasts.json)

| Layout | Riffglass p50 / p95 | Three.js flat p50 / p95 | Three.js with bounds filter p50 / p95 |
| --- | ---: | ---: | ---: |
| Docking Bay · 11 boxes | 0.197 / 0.310 ms | 0.385 / 0.638 ms | 0.364 / 0.961 ms |
| Docking Bay ×46 · 506 boxes | 0.639 / 0.861 ms | 3.803 / 6.867 ms | 1.995 / 2.826 ms |

On an Intel Xeon Platinum 8259CL with Node 24.23.0 and Three.js r187, Riffglass finished the 11-box batches in about half the time of either Three.js adapter at the median and the 506-box batches in about a third of the bounds-filtered one. Three more runs gave Riffglass medians of 0.170 to 0.176 ms and 0.622 to 0.637 ms. This profile measures warm finite ray queries against static axis-aligned boxes. [Benchmark implementation](../../benchmarks/collision.mjs)

Before the ray query was rewritten to keep its segment and nearest hit in plain numbers, the same host measured Riffglass at 0.731 ms for 11 boxes, behind Three.js, and 1.711 ms for 506. The contacts are unchanged: the report's hash of all hits is the same before and after.

## Opening a packaged game

```sh
npm run benchmark:startup -- --chrome /path/to/chrome --gpu --output /tmp/riffglass-startup.json
```

The harness builds the Docking Bay template with `riffglass build` and opens the resulting page from disk in a fresh browser context. Beside it, it opens a single-file Three.js page, minified with esbuild, that draws a floor and 11 lit boxes with a sun shadow. A page counts as shown at the first animation frame after its first WebGL draw call. Two warm-up rounds are discarded and 30 are timed, alternating which page goes first. [Harness](../../benchmarks/startup.mjs) · [Raw results](startup.json)

| Page | Shown p50 / p95 | Size | Gzip |
| --- | ---: | ---: | ---: |
| Riffglass Docking Bay | 99.6 / 121.5 ms | 563,433 bytes | 126,002 bytes |
| Riffglass Docking Bay, sun and shadows | 102.8 / 129.6 ms | 565,281 bytes | 126,131 bytes |
| Three.js r187 scene | 110.5 / 126.9 ms | 539,334 bytes | 135,242 bytes |

The template draws without lights, so the second row is the same game with `.lit(...).withShadows()` added to its scene: its first frame links the lit and shadow shaders, as the Three.js page's does. At the median it is shown 8 ms before the Three.js page; at the 95th percentile it is 3 ms behind, within what runs move.

Measured on an Intel Xeon Platinum 8259CL with a Tesla T4 through ANGLE Vulkan. The two pages do not draw the same picture, so this compares what a creator ships, not a matched frame: the Riffglass page also carries its menu, HUD, sounds, saves and touch controls, and the Three.js page carries a shadow pass Docking Bay does not use.

Before three changes the same Riffglass page was shown at a median of 147 ms, behind Three.js. A stage page now carries its sky reflection table instead of working it out, links the shadow and bloom shaders only when a frame needs them, and does not load the browser's language names for a game in one language. Earlier the page weighed 695,211 bytes (214,545 gzip): tones and tunes now travel as their notes, and the page makes the samples on first play.

## Tidemark route on two renderers

```sh
npm run verify:tidemark -- --pictures --out build/tidemark-gl
npm run verify:tidemark -- --webgpu --pictures --out build/tidemark-gpu
node benchmarks/tidemark-compare.mjs build/tidemark-gl build/tidemark-gpu
```

The [test](../../benchmarks/tidemark-play.mjs) drives the same [exported game](../examples/tidemark/README.md) from disk with the network disabled. The title screen uses the default resolution. Before playing, the test selects 640 × 360. It checks the renderer at the title and after every input, downloads the recorded commands through the session menu, then captures and replays them using the CLI implementation. It hashes both channels of each Web Audio buffer and compares them against the take.

On Linux with Chrome 159 and SwiftShader at a7de3b8, both jobs ran all 486 ticks and 25 commands and reached Gold, 12.98 s. The [build, replay and eight sound hashes](tidemark-renderers.json) are identical. Both routes use the same 2,264,531-byte HTML. The browser clock is controlled. This checks correctness, with no inference about frame cadence or input latency.

The [comparison](../../benchmarks/tidemark-compare.mjs) covers all 1280 × 720 pixels of the presented window, including the interface. The title and results screen differ by 0.073 and 0.067 RGB code values on average. At ticks 42, 91, 117 and 390 the errors were 0.440, 0.466, 0.501 and 0.386. The largest p95 per-pixel channel difference was 3. Run both commands with the same browser, font set and checkout. By default the comparison requires identical state and audio, and a mean RGB difference of at most one on each capture.

## A five-minute play session

```sh
npm run benchmark:session -- --chrome /path/to/chrome --gpu --output /tmp/riffglass-session.json
```

The harness builds the four template games with `riffglass build`, opens each page from disk in Chrome, starts it and plays it for five minutes with scripted keys, while the page records the time between its animation frames. The rally car is held on the throttle, steered both ways, and sent round again each time a race ends; the other two games are walked round with the action key between. The release target is 60 frames a second with 95% of frames within 20 ms.

| Game | Canvas | Frames | Frames a second | Frame p50 / p95 / p99 / worst | Frames over 20 ms | Game's own work p95 / worst | Races restarted |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| DockingBay | 840 × 472 | 18,036 | 60 | 16.7 / 16.7 / 16.8 / 16.8 ms | 0 | 0.3 / 3.8 ms | — |
| Switchyard | 352 × 288 | 18,038 | 60 | 16.7 / 16.7 / 16.8 / 16.8 ms | 0 | 0.8 / 3.0 ms | — |
| TimeTrial2D | 640 × 360 | 18,031 | 59.98 | 16.7 / 16.7 / 16.8 / 50.1 ms | 5 | 0.3 / 4.5 ms | 28 |
| TimeTrial3D | 640 × 360 | 18,033 | 60 | 16.7 / 16.7 / 16.8 / 16.8 ms | 0 | 0.3 / 10.7 ms | 28 |

Raw data: [game-session-t4.json](game-session-t4.json). Measured in headless Chrome 156 on an Intel Xeon Platinum 8259CL with a Tesla T4 through ANGLE Vulkan, in a 1920 × 1080 window. One run.

What this does and does not show. Chrome draws at 60 frames a second here, so 16.7 ms is the ceiling and the figure to read is how much room is left: the game's own work in a frame (its step, its draw calls and its HUD, timed inside the page) stays under 11 ms at worst and under 1 ms for 95% of frames. That timer does not include the graphics card finishing the frame. The canvases are the sizes the templates ship with, not full screen. The keys are scripted, the games are the small templates, and nothing here was measured on a laptop, a phone, or macOS or Windows.

## Film frame delivery

```sh
npm run benchmark -- --film --output /tmp/checkpoint-360p.json
npm run benchmark -- --film --size 1920x1080 --output /tmp/checkpoint-1080p.json
npm run benchmark -- --film --size 1920x1080 --dual-context --output /tmp/checkpoint-dual-context.json
```

Compile the authored checkpoint shot and sample it from an actual baked take at 30 fps. Both adapters use the same WebGL path from the game comparison, with drawing-buffer preservation and Chrome’s lossless PNG encoder. Warm each adapter with eight frames. Then capture 90 frames in eight-frame batches. Each adapter runs once in sequence and once in shuffled order. Wall time covers submission through all PNG bytes becoming available in each batch. It excludes browser setup, frame hashing, disk I/O, WAV mixing and H.264/AAC encoding.

The matched two-context run splits four-frame groups across independent Chrome pages for each renderer. Its pass time also includes capture-context initialization, warmup, hashing and orchestration. [Two-context results](checkpoint-film-dual-context.json)

The four passes returned matching SHA-256 values for all 90 frame IDs at each resolution. The separate CLI check starts with a gap in the PNG sequence, reuses checksummed frames, and decodes the resulting H.264/AAC file with ffprobe. [360p samples](checkpoint-film.json) · [1080p samples](checkpoint-film-1080p.json)

### Verified re-delivery

```sh
npm run benchmark:delivery -- --output /tmp/riffglass-delivery-cache.json
```

Three paired runs use a fresh project and 1080p checkpoint sequence. The cold run includes browser startup, frame delivery, disk writes, WAV mixing, and FFmpeg encoding. The warm run verifies all frames and published outputs from the same plan and recorded renderer profile. It skips browser and encoder startup. Both paths yield the same MP4 digest. FFprobe checks 90 video frames, exact three-second audio and video durations, 48 kHz stereo, and the matrix, transfer, primaries, pixel format, and range of the BT.709 output. The renderer uses two matched Chrome contexts to overlap capture at 720p and above. [Current timings and movie hashes](delivery-cache-bt709.json)

The earlier single-context and parallel runs used the same host and 1080p workload before explicit BT.709 transfer conversion. [Earlier parallel results](delivery-cache.json) · [Single-context results](delivery-cache-single.json)

## Delivering the 30-second trailer at 1080p and 4K

The Rover Rally trailer (900 frames, 30 seconds with sound) was delivered from a fresh project with `riffglass capture TimeTrial3D --input drive.json` and then `riffglass render Trailer --preset 1080p` or `--preset 4k`, with and without `--renderer webgl`. Each file was then decoded from start to end by FFmpeg, which read 900 frames and reported no error.

| Size | Renderer | Time | Peak memory | File |
| --- | --- | ---: | ---: | ---: |
| 1920×1080 | software | 34 s | 1.5 GiB | 5 MB |
| 3840×2160 | software | 106 s | 2.4 GiB | 10 MB |
| 1920×1080 | WebGL | 148 s | 1.3 GiB | 14 MB |
| 3840×2160 | WebGL | 559 s | 3.0 GiB | 46 MB |

`npm run benchmark:memory -- --check` delivers the 1080p software film again and exits 1 when the command and the processes it starts together hold more memory than the [budget](../../benchmarks/memory-budget.json) for the machine's CPU thread count. CI runs it on Linux on every push. The renderer draws on every thread, so memory grows with the count: 821 MiB on 2 threads, 1,247 MiB on 4 and 1,529 to 1,597 MiB on 8, on the machine below with the others masked off. Each budget is about a quarter above those. It samples ten times a second, so it can miss a peak shorter than that. With `--preset 4k` it delivers the 3840×2160 software film against its own budget, which CI also runs: 2,134 to 2,201 MiB on 2 threads, 2,800 to 2,864 MiB on 4 and 3,397 to 3,590 MiB on 8, over two to four runs each. GitHub's 4-thread runners measured more than the masked machine did, up to 1,311 MiB at 1080p over four runs and 3,076 MiB at 4K over two, so the 4-thread budgets are a quarter above those. With `--renderer webgl` it delivers the 1080p film through Chrome, named by `RIFFGLASS_CHROME`, and counts the browser's processes too: 1,946 MiB on 2 threads (one run), 2,172 to 2,195 MiB on 4 and 2,559 to 2,594 MiB on 8 with the T4 below, and 2,357 MiB on a GitHub 4-thread runner with no GPU (one run). The figure adds each process's resident memory, so memory Chrome's processes share is counted more than once. Budgets are a quarter above the largest figure for each count, and CI runs this one as well. The same WebGL run is held to a [time](../../benchmarks/delivery-time-budget.json): the seconds from starting `riffglass render` to the finished MP4, drawing and encoding together. Here that took 97 to 148 s on 8 threads with the T4 (four runs), 156 s on 4 and 292 s on 2 (one run each); GitHub's 4-thread runners, drawing in software, took 117, 154 and 192 s. Each budget is one and a half times the slowest figure for its count, so delivery must get about half again as slow to fail, and a machine much slower than these fails with nothing wrong. The software films are held to times set the same way. At 1080p: 26 to 34 s on 8 threads (three runs), 40 s on 4 and 78 s on 2 (one run each), and 25 to 36 s over twelve runs on GitHub's 4-thread runners. At 4K: 84 to 106 s on 8 threads (two runs), 142 s on 4 and 282 s on 2 (one run each), and 94 to 129 s over ten runs on GitHub's. [Harness](../../benchmarks/delivery-memory.mjs) · [Raw result at 1080p](delivery-memory.json) · [at 4K](delivery-memory-4k.json) · [at 1080p in WebGL](delivery-memory-webgl.json)

What this does and does not show:

- One run each, on one Linux machine with 8 CPU threads and a Tesla T4. A browser test shared the machine for part of the 4K WebGL run, so that figure is high.
- The two renderers do not draw this film alike: the WebGL film has the lit sky, haze and textured ground; the software film draws flat bands. The times are not a like-for-like comparison of the same picture.
- No one watched either film from start to end at full size; frames were sampled by eye.
- Not run on macOS or Windows.

[Report](trailer-delivery-t4.json)

## Studio edit feedback

```sh
npm run benchmark:studio-controls -- --chrome /path/to/chrome --output /tmp/studio-controls.json
```

Open Signal Broadcast at frame 120 in a fresh Stage Workshop. The harness alternates the orthographic height between 3.8 m and 6.4 m, warms up with six proposals, and records 32 more. Timing begins at the inspector form's submit event and ends when the browser has decoded the 480 × 270 preview. It includes the localhost request, checking the draft source, rendering the candidate frame, and decoding the PNG. The browser and project are already open.

Median latency was **27.6 ms**, p95 was **32.4 ms**, and the slowest proposal took **40.3 ms** on Apple M1 Max in Chrome 158. Each height reproduced its own image hash and the source file stayed byte-identical. This measures one compatible camera adjustment through Studio. [Raw samples and image hashes](studio-controls.json) · [Benchmark implementation](../../benchmarks/studio-controls.mjs)

## Authoring: one lit scene written by hand in both

`npm run benchmark:authoring -- --chrome /path/to/chrome --output docs/benchmarks/authoring.json --image docs/benchmarks/authoring.png`

The lit-scene fixture's four objects (a floor, a crate with a lid, a turned metal post, a glowing cone) under its sun, sky, lamp and ACES curve, written twice by hand: [as Riffglass source](../../benchmarks/authoring/scene.rg) and [as a Three.js r187 page](../../benchmarks/authoring/scene.three.html). The harness draws both at 640×360, Riffglass with the film renderer and Three.js in Chrome, and refuses a mean RGB difference above 4 of 255, so the sizes below are known to describe one picture.

| | Riffglass | Three.js r187 |
| --- | ---: | ---: |
| Lines that are not blank | 14 | 42 |
| Characters, without indentation | 1,062 | 2,240 |
| Words (names, numbers and signs) | 376 | 684 |

The mean difference between the two pictures was 0.38 of 255, and 1.1% of pixels differ by more than 8.

What this does and does not show:

- Both sources were written by the author of Riffglass. The Three.js page is ordinary Three.js, but an experienced Three.js author might write it shorter, and no person was timed writing either.
- The Three.js page is a still picture in a browser. The Riffglass source is a one-second film that `riffglass render` delivers as PNG or MP4; neither is a game.
- The Three.js shadow camera is fitted to the props by hand (16 m across). Riffglass does that fitting itself: the floor is 60 m wide, so it adds a finer shadow map around what the camera looks at. Before it did, the crate and post had a clear shadow only in the Three.js half of [the picture](authoring.png) (Riffglass above, Three.js below).

[Report](authoring.json) · [Picture](authoring.png)


## Matched terrain

```sh
RIFFGLASS_CHROME=/path/to/chromium node benchmarks/terrain-difference.mjs build/terrain
```

The [fixture](../../benchmarks/three-terrain.mjs) loads the pinned Three.js r187 package locally. It recreates the height generation and baked color of `webgl_geometry_terrain` with noise depth 50 and a fixed grain seed. The [comparison](../../benchmarks/terrain-difference.mjs) imports that 256 × 256 height image and the 1024 × 1024 paint through Riffglass ingest. It needs FFmpeg and ffprobe. Riffglass builds a mesh from the heights, checks every corner against the source grid, and renders three views through both pipelines. All 65,536 grid points appear in 130,050 triangles. The maximum coordinate error against the grid formula was below 10⁻⁶ m.

![First view of the valley with Three.js on the left and Riffglass WebGL on the right](terrain-matched.png)

Mean absolute error across all RGB channels at 1280 × 720, including edges, in code values from 0 to 255. The control column uses the Riffglass default of linear-light haze. Three.js applies fog to this canvas in sRGB, so both matched versions choose `withHaze("#efd1b5", 0.0025, "srgb")`.

| Camera eye in meters | WebGL linear control vs Three.js | WebGL sRGB vs Three.js | Software sRGB vs Three.js |
| --- | ---: | ---: | ---: |
| 100, 480, −800 | 12.997 | 0.011 | 0.050 |
| 10, 515, −755 | 9.183 | 0.013 | 0.040 |
| −80, 565, −710 | 5.653 | 0.007 | 0.015 |

[Raw report](terrain-difference.json) includes per-frame PNG hashes, the 95th percentile of the largest channel error per pixel and the fraction above eight. Both WebGL paths used Chromium 156 and SwiftShader on Linux. The largest fraction above eight was 0.00033% in matched WebGL and 0.104% in software. This measures geometry, texture filtering, projection and haze with shared paint. It excludes lighting, procedural paint generation, animation and speed. The standalone [terrain example](../examples/terrain.rg) uses its own terrain and lighting.

## Clear coat and environment lighting

```sh
RIFFGLASS_CHROME=/path/to/chrome RIFFGLASS_PICTURE_REPORT=/tmp/picture-errors.json RIFFGLASS_SKY_REPORT=/tmp/sky-errors.json node --test test/three-picture.test.mjs
```

The [25-view report](r187-picture-errors.json) compares the software renderer with Three.js r187 on Chromium 159, Linux, SwiftShader. Each comparison uses all 40,000 pixels of a 200 × 200 picture. Mean error is the absolute difference per sRGB channel on a 0–255 scale. Other statistics use the largest channel difference per pixel. The two clear coat cases include that full histogram and use Three.js `MeshPhysicalMaterial`.

| Fixture | Mean error | p95 | Pixels over 8 | Worst |
| --- | ---: | ---: | ---: | ---: |
| Coated metal, sun, point and spot lights | 0.079 | 0 | 0.195% | 220 |
| Coated glowing paint, ACES | 0.048 | 0 | 0.0875% | 223 |
| Matte paint, photographed sky | 1.871 | 9 | 5.050% | 169 |
| Metal with roughness 0.3, photographed sky | 1.732 | 18 | 6.268% | 177 |
| Metal with roughness 0.75, photographed sky | 2.552 | 21 | 10.758% | 177 |

All 25 fixtures meet the mean error budget of four. The largest mean was 2.775 on a close-up of metal at 0.3 roughness under stripes. The [previous report](https://github.com/vaishakh3/riffglass/blob/b096db44d173f226e4c04f7bde8f622ebc6c5946/docs/benchmarks/r187-picture-errors.json) had one miss. Replacing the fitted Gaussian with a projected GGX filter and accounting for the shift in reflected direction brought rough metal under the photographed sky from 6.225 to 2.552. In the same scene, matte paint moved from 1.058 to 1.871.

The [roughness sweep](r187-sky-errors.json) renders two of those environments at nine values from 0.1 through 1, including five overlapping views from the main report. [Analytic checks](../../test/environment.test.mjs) separately cover a uniform field, a one-pixel source at the longitude seam, a linear sky with a closed-form irradiance and a full half-vector sum.

A zero p95 can hide large errors at individual silhouettes. The GLB test separately loads a coated, textured sphere with Three.js GLTFLoader and Riffglass, including a check that the extension survives. These are limited picture tests, with no timing or artistic preference measurement.

## Aperture reconstruction

```sh
node benchmarks/lens-quality.mjs build/lens
```

![Left to right, 32 raw views, 32 reconstructed views and 2,048 raw reference views](lens-quality.png)

The [software fixture](../../benchmarks/lens-quality.mjs) puts a red bar on the 3 m focal plane and three smaller details 9 m away. All views use the same 40° camera and a deliberately wide 0.9 m hexagonal opening. The reference bypasses the 128-view source limit inside the benchmark. Its sample pattern and optical model come from the same renderer, so the test measures convergence to a finite reference. It cannot establish physical accuracy or superiority over another renderer.

At 32 samples, mean absolute RGB error dropped from 1.312 to 0.278 on the 0–255 scale. The 95th percentile of the largest channel error per pixel fell from 11 to 2. Worst channel error over the left 65 columns, which contain the focused bar, stayed at 2. The [full report](lens-quality.json) includes errors for 8–128 views, linear-light RMSE and RGBA hashes. It includes the entire 220 × 120 image, including dark background. Reconstruction incurs extra depth and filter work.

## Motion blur on a spinning record

[Slip](../examples/runout/README.md#change-the-shutter-during-a-shot) turns once every 54 frames. Follow the fine rules across the sun and the type along the rim. A short exposure leaves them sharp. With the shutter open for a full frame, too few samples can leave several separate edges.

![Two positions of an orange record label. Each row shows 8 samples, 32 samples and a 256-sample reference from left to right.](shutter-quality.png)

The columns use **8**, **32** and **256** samples per frame. The top row shows frame 108 at 360°. The bottom shows frame 115 at 355.53°. Both rows are center crops at original resolution.

| Samples | Linear RGB RMSE | Mean absolute RGB error (0–255) | Pixels over 8 | Worst channel error |
| ---: | ---: | ---: | ---: | ---: |
| 4 | 0.004670 | 0.1485 | 8,976 | 82 |
| 8 | 0.002127 | 0.0713 | 1,344 | 44 |
| 16 | 0.001212 | 0.0381 | 82 | 19 |
| 32 | 0.000709 | 0.0200 | 12 | 18 |

The [measurements](shutter-quality.json) cover all 1,152,000 pixels across frames 54, 95, 108, 115 and 132. Each pixel with an absolute difference above 8 in any channel counts once. We convert the delivered sRGB bytes back to linear light for root mean square error. Moving from 8 to 32 samples reduced that error by **67%**, at four times the number of scene evaluations. Some individual pixels got worse. Frame 0, a separate 0° control, matched the reference byte for byte at every setting.

The reference samples the same renderer at 256 evenly spaced exposure midpoints. This tests convergence for this motion and lighting. It cannot reveal bias shared by all sample counts. The [benchmark](../../benchmarks/shutter-quality.mjs) alone bypasses the public 32-sample ceiling.

Run with [df7d4ba](https://github.com/vaishakh3/riffglass/tree/df7d4bab8b62cfe263cc292d3053db5e9fb1df1e) and copy the benchmark file into `benchmarks/`, or run the current version to test a new build. We used Chromium 159, Mesa llvmpipe, WebGL2 and 4× MSAA at 640 × 360. Set `RIFFGLASS_CHROME` to the executable.

```sh
RIFFGLASS_GPU=mesa LP_NUM_THREADS=3 node benchmarks/shutter-quality.mjs build/shutter
```

## A moving camera in Saffron Court

```sh
npm run benchmark:court -- --chrome /path/to/chrome --blocks 10 --out build/court
npm run benchmark:court -- --chrome /path/to/chrome --pictures --pre-grade --fixed-bias 0.02 --out build/court-initial
npm run benchmark:court -- --chrome /path/to/chrome --pictures --pre-grade --out build/court-bias
```

The [authored scene](../examples/court.rg) is an eight-second pass through 233 placements of six meshes, with 4,844 parts and 114,968 triangles before culling. Both adapters use the same positions, indices, normals, paint, vertical FOV, depth range, view samples, 2,048² sun map, hemisphere light, fog, ACES exposure, canvas settings and oriented-box visibility test. The Three.js r187 adapter uses native `MeshLambertMaterial`, instancing, precomputed matrices and a frozen shadow map, with all casters included. Riffglass uses its own shader and detects unchanged shadow projections at runtime. Each adapter can skip unchanged transform uploads. The [driver](../../benchmarks/court.mjs) compares color triangle and instance counts for every timed frame. Five additional pictures have a full-frame mean absolute RGB error gate of 4/255, with silhouettes included.

By default the [browser runner](../../benchmarks/court-page.mjs) uses Chromium with software WebGL. Use `--gpu` to request the host adapter and check the report for the device actually selected. Each of five blocks launches a new browser, warms both engines and measures Riffglass, Three.js, Three.js, Riffglass in order. Each run samples 48 evenly spaced indices including the first and last. Timings include culling, transforms, submission and state changes. Completed time adds a synchronous full RGBA8 readback. The measurement excludes compilation of the source, extraction of the camera path, initial construction, cold shader and shadow work, PNG encoding, browser composition and display. It measures renderer throughput on this level. It does not measure refresh cadence, input latency or gameplay.

The [statistics](../../benchmarks/paired-samples.mjs) take each percentile per run, use geometric means within and across paired blocks, and resample the paired blocks 10,000 times with a fixed seed for the 95% interval. A ratio below one favors Riffglass. The proposed timing target requires both median and p95 intervals to fall below 0.90. With five blocks the interval describes this small sample of repeats on one host. `--smoke` runs just six frames and omits intervals. `--pictures` writes the picture checks alone.

![The same courtyard camera in Three.js on the left and Riffglass on the right](court.png)

### Results on Chromium 159 with SwiftShader

Linux, AMD EPYC 7763 host, 640 × 360, four samples per pixel. The [initial comparison](court-initial.json) failed the picture gate at 4.787–6.402/255. The constant 2 cm shadow bias in Three.js left self-shadowing on the courtyard floor. Setting the normal bias to one world-space texel of the same map [reduced the range](court-bias.json) to 2.769–3.455. Matching the display-space smooth fog curve in Riffglass brought the five errors to 0.950–1.729. The final p95 maximum channel errors were 8, 11, 14, 14 and 15. Some edges, shadow filters and material responses still differ.

| Shader and paired runs | Median ms, Riffglass / Three.js | Median ratio (95% interval) | p95 ms, Riffglass / Three.js | p95 ratio (95% interval) |
| --- | ---: | ---: | ---: | ---: |
| [Original, 5 blocks](court-baseline.json), f298cd0 | 161.18 / 103.75 | 1.554 (1.512–1.605) | 207.75 / 142.81 | 1.455 (1.384–1.542) |
| [Opaque, faceted specialization, 5 blocks](court-matte.json), 358a9db | 93.19 / 103.81 | 0.898 (0.866–0.929) | 120.49 / 136.62 | 0.882 (0.848–0.927) |
| [Vertex lighting, 10 blocks](court.json), 35656f9 | 72.42 / 105.78 | 0.685 (0.670–0.699) | 92.75 / 136.05 | 0.682 (0.655–0.712) |

Only the last row clears both 0.90 targets. It moves the constant lighting of each flat face and the projection into a single sun shadow map to vertices. The visibility lookup, fog and display transform still run at each pixel. Riffglass uses the general shader when a surface needs smooth normals, local lamps, layered materials or related features. Median CPU submission took 0.368 vs 0.476 ms. Neither completed-frame result reaches 16.67 ms here. Repeat on hardware before drawing conclusions about desktop or mobile play.

### WebGPU courtyard

```sh
npm run benchmark:court -- --webgpu --pictures --out build/gpu-initial
npm run benchmark:court -- --webgpu --pictures --linear-fog --out build/gpu-fog
npm run benchmark:court -- --webgpu --linear-fog --match-clear --blocks 5 --frames 24 --out build/gpu-court
```

Both WebGPU implementations use Chromium 159.0.8154.6, SwiftShader, RGBA8, 4× MSAA, 640 × 360 and Three.js r187 on the same Linux host as above. The reference is Three.js `WebGPURenderer` with its native Lambert and shadow shaders. A frame includes each engine's own submission and the wait for `GPUQueue.onSubmittedWorkDone()`. Readback and encoding are excluded from both timings. The WebGL measurements above include a readback, so the two tables answer different questions.

Three.js applies fog in linear light before tone mapping on this WebGPU path. It also grades the background, where the authored Riffglass clear color is already a display value. The [original five views](court-webgpu-initial.json) missed the gate at 4.578–6.234. Switching the source to smooth linear fog [still missed](court-webgpu-fog.json) at 3.072–4.998. The final variant specifies the same intended clear color in both engines. It computes the corresponding input radiance for Three.js once by inverting the ACES curve on the known clear color. No rendered pixels are used to fit the transfer.

![Three.js and Riffglass WebGPU courtyard comparison](court-webgpu.png)

Each row uses five independent browser launches with 24 views per run in the same ABBA order, 240 timed frames per engine. All five pictures passed, including silhouettes. Mean absolute RGB error was 2.194–2.688. The p95 largest channel errors were 20, 23, 23, 22 and 23. About 9.7–13.5% of pixels still differed by more than eight levels in a channel.

| WebGPU shader | Median ms, Riffglass / Three.js | Median ratio (95% interval) | p95 ms, Riffglass / Three.js | p95 ratio (95% interval) |
| --- | ---: | ---: | ---: | ---: |
| [General](court-webgpu-baseline.json), 87330ac | 160.09 / 145.33 | 1.102 (1.057–1.148) | 194.20 / 184.72 | 1.051 (0.987–1.119) |
| [Vertex lighting](court-webgpu-optimized.json), 5b7d265 | 108.18 / 136.11 | 0.795 (0.754–0.837) | 142.06 / 172.27 | 0.825 (0.793–0.857) |

With the specialized shader, median submission was 0.423 vs 1.090 ms. Both completed-time intervals fall below 0.90. This result applies to instanced matte geometry, one static sunlight map and a moving camera. It leaves animated scenes, gameplay, hardware and large film deliveries unmeasured.

### Delivering Saffron Court with sound

```sh
npm run benchmark:court -- --chrome /path/to/chrome --film --out build/ordered
npm run benchmark:court -- --chrome /path/to/chrome --film --shuffled --out build/shuffled
node benchmarks/verify-court.mjs build/ordered build/shuffled
```

The [delivery runner](../../benchmarks/court-film.mjs) gives each engine the same 240 camera poses, the courtyard's original 48 kHz stereo score, the [external frame API](../javascript-api.md#supply-pictures-from-your-own-renderer) and the same FFmpeg process settings. Each order uses five fresh Chromium sessions, each with two deliveries per renderer in ABBA order. Every delivery starts with an empty project cache. The clock covers opening the project, compiling the edit, rendering all eight seconds at 30 fps, reading back the frames, producing and checking PNGs, mixing the score, encoding the MP4 and writing its manifest. Camera sampling for the shared fixture, starting the browser, loading geometry, warming shaders and the static sun map, and the independent post-run checks are outside the clock. These results measure warm delivery including encoding. Cold startup and performance at 1080p need separate measurements.

The runs used `7a36ff6` on the same Linux host as the WebGL comparison above with Chromium 159, SwiftShader, 640 × 360, 4× MSAA and FFmpeg 7.1.5. The table gives geometric means and paired 95% intervals. The last column measures the 95th percentile from requesting a picture through receiving its PNG bytes.

| Request order | Delivery seconds, Riffglass / Three.js | Ratio (95% interval) | Render and verify seconds | p95 per PNG, ms |
| --- | ---: | ---: | ---: | ---: |
| [Chronological](court-film-ordered.json) | 21.77 / 30.52 | 0.713 (0.697–0.728) | 18.30 / 26.91 | 101.55 / 152.10 |
| [Shuffled](court-film-shuffled.json) | 21.75 / 31.18 | 0.698 (0.665–0.732) | 18.12 / 27.48 | 98.75 / 152.81 |

Both orders cleared the 0.90 target on this workload. The same engine produced the same ordered frame digest and byte-identical MP4 across every delivery, including the out-of-order requests. The engines agreed on each frame's visible instance and triangle counts and produced identical PCM mixes. Riffglass delivered 3,239,038 bytes and Three.js 3,278,811 bytes. Each movie decoded to 240 BT.709 H.264 frames and reported a stereo AAC duration of 384,000 samples per channel. On the first pair in each order, mean absolute RGB differences over all pixels and frames averaged 1.466/255 for the source pictures and 3.194/255 for decoded video. The worst frames measured 1.792 at frame 134 and 3.590 at frame 165, respectively. Encoding magnified differences between the shaded pictures.

Use `node benchmarks/verify-court.mjs docs/benchmarks/court-film-ordered.json docs/benchmarks/court-film-shuffled.json` to [audit the two reports](../../benchmarks/verify-court.mjs) without a browser. Passing the two output directories also hashes the actual MP4 and WAV files. The verifier checks historical results and recalculates the intervals from raw samples. Run both commands again on a new adapter before making claims for that adapter.

## Seeking in a water shot

```sh
node benchmarks/water-seek.mjs build/water-seek.json
```

The [fixture](../../benchmarks/water-seek.mjs) moves a wake across a pool with a drop and a short splash. It requests 49 frames from zero to six seconds in order and in a fixed shuffle. Each run starts with a new cache. The solver updates all 96 × 72 grid cells once per step. In the forward-only cache, each backward seek restarts at zero. The bounded cache can restore pairs of height grids in either direction.

| Rule | Ordered steps | Shuffled, forward-only | Shuffled, checkpoints | Checkpoint memory |
| --- | ---: | ---: | ---: | ---: |
| Even | 289 | 5,280 | 673 | 1,990,656 bytes |
| Plain | 204 | 3,729 | 374 | 2,764,800 bytes |

The [report](water-seek.json) includes the exact order and a digest of the frame centers, points and normals, ordered by timestamp. Both digests also match the solver in 10611d7 on this Linux host. Checkpoints saved 87% and 90% of the numerical steps in the shuffled cases. These counts exclude mesh assembly, rendering and checkpoint copies. They do not predict wall time or compare a CPU solver to GPU compute.

## Ray traversal in Solstice

```sh
npm run benchmark:rays -- --blocks 6 --out build/rays
```

[The runner](../../benchmarks/ray-kernel.mjs) compares the optional WebAssembly traversal against the JavaScript fallback on two poses in [Solstice](../examples/solstice.rg). Both trace the same rays including glass, indirect illumination, dispersion when present, finite sun and photon caustics. Each fresh Node process warms both implementations before taking measurements in WebAssembly, JavaScript, JavaScript, WebAssembly order. Each timing includes both pictures and stops before denoising. CPU time counts process work including garbage collection. Elapsed time also includes contention from other programs.

The run fails if the SHA-256 of linear radiance, coverage or denoiser guides changes between samples. Inspect the raw rows and paired block ratios in `rays.json`. Use `--smoke` for a cheaper correctness run with one block and no confidence interval. This compares two versions of Riffglass's own renderer.

## A GLB camera and three punctual lights

The [fixture](../../test/fixtures/light-rig.mjs) places a directional light, point, spot and camera under transformed parents. The [picture test](../../test/three-picture.test.mjs) hands the file directly to Three.js r187's GLTFLoader and uses the loaded camera. Riffglass reads the model, view and rig separately. Both draw the full 200 × 200 image with no shadow maps. In Chromium 159 on Linux SwiftShader, mean absolute RGB difference was **0.087/255**. The 95th percentile of maximum channel difference was 1 and two pixels differed by more than 8. The test also removes the Riffglass lights and requires the error to rise above 30, guarding against an unlit comparison.

Run `RIFFGLASS_PICTURE_REPORT=1 RIFFGLASS_CHROME=/path/to/chrome node --test --test-name-pattern="punctual lights" test/three-picture.test.mjs`. [Offline and replay tests](../../test/lights.test.mjs) use the same file in a room the player visits after the first tick.

## Checking encoded movies

[Verification](../render-quality.md#check-the-finished-movie) ran on seven 1920 × 1080 WebGL exports with FFmpeg 7.1.5 on Linux. All 1,728 limited-range BT.709 video frames decoded in order. All audio was delivered as 48 kHz stereo. Each row links its full JSON report with the MP4 and ordered PNG hashes. The first three exports predate the manifest fields for the full PNG digest and alpha conversion. The comparison checked each cached frame's own SHA-256 and used the opaque conversion for these three opaque films. New manifests record both properties.

| Project and source revision | Frames and rate | Mean SSIM | Lowest SSIM (frame) | PSNR dB | Lowest PSNR dB (frame) | Decoded LUFS | Decoded dBTP |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [Meridian](verified-meridian.json), 15420f0 | 96 at 24 | 0.997366 | 0.996425 (95) | 50.73 | 48.11 (95) | −16.01 | −7.44 |
| [Saffron Court](verified-court.json), 7a36ff6 | 240 at 30 | 0.995187 | 0.994291 (107) | 45.74 | 44.59 (11) | −16.00 | −3.76 |
| [Strait](verified-strait.json), a349389 with 25d22aa renderer | 288 at 24 | 0.993774 | 0.989145 (27) | 47.30 | 44.50 (33) | −16.07 | −2.38 |
| [First Light](verified-first-light.json), eaeaf78 · Mesa | 384 at 24 | 0.994637 | 0.990555 (227) | 47.58 | 45.38 (8) | −16.06 | −4.48 |
| [Sidereal](verified-sidereal.json), eaeaf78 · Mesa | 192 at 24 | 0.995393 | 0.992508 (47) | 48.58 | 46.12 (91) | −16.04 | −0.97 |
| [Counterlight](verified-counterlight.json), eaeaf78 · Mesa | 192 at 24 | 0.995526 | 0.992585 (79) | 48.82 | 47.09 (137) | −16.03 | −5.42 |
| [Homewater](verified-homewater.json), eaeaf78 · Mesa | 336 at 24 | 0.991407 | 0.987141 (198) | 47.70 | 45.78 (71) | −16.07 | −4.18 |

Independent FFmpeg `ebur128=peak=true` readings agreed with each loudness and true peak measurement to within 0.1 LU and 0.1 dB. None of the seven decoded soundtracks clipped. These scores measure how closely the compressed pictures match the frames sent to FFmpeg. They tell us nothing about the accuracy of a reflection or the realism of the motion. The [verification tests](../../test/verify-film.test.mjs) include a transparent custom renderer at 30000/1001 fps, a partial delivery, a browser capture and damage to the source frames, PCM and MP4.

## A game and seven moving cameras under water

[Pelagic](../examples/pelagic/) records a keyboard swim. *Homewater* takes its cuts from that run. `npm run verify:homewater` uses a fresh temporary project. It tests one discarded camera path and all 336 frames of the edited film, without opening a browser.

- [Framing report](homewater-framing.json) at `e400941`. The first rail put a sponge and a fan across 114 of 114 samples of the guide in frame zero. Sixteen out of 42 frames in the opening lost over half the subject or put geometry closer than 25 cm. Moving the camera to the opposite flank cleared the opening. Across all seven shots, at least 77.4% of the guide's sampled on-screen silhouette remained visible. The closest sample was 0.367 m ahead. These [measurements](../render-quality.md#check-the-framing) use a grid of 2,405 rays per camera with a second query for the subject where needed.
- [Offline game comparison](pelagic-renderers.json) at `b19ea12`. On Chromium 159 with SwiftShader, WebGL2 and WebGPU reproduced the same 43 controls, ten sound hashes, three joins at ticks 60, 158 and 284, finish at tick 379, replay checkpoints and final take. The take stores 15,749 of 118,300 object placements explicitly. The remaining placements reuse their value from the preceding tick. In eight 1280 × 720 pictures the mean absolute RGB difference ranged from 0.050 to 0.392 code values. The browser clock was simulated, so this run only checks correctness.
- [Game tests](../../test/pelagic-game.test.mjs) steer using directional buttons every seven ticks. All six approach orders finish inside the 18-second top tier. This demonstrates reachability for those input sequences. It does not estimate player difficulty.

See [reproduction commands](../examples/pelagic/README.md#check-a-change). Capture again after changing source. The project identity in a take changes with the build.

## Rectangular studio lights

For an animated panel, [compare inspection frames](../inspection.md#a-one-frame-light-pulse) and [repeat the pulse test](../../benchmarks/panel-inspection/METHOD.md). Sampling interior light keys raised detection from 14 to 98 of 98 offsets on one stationary subject at 16 probes. All three controls stayed dark.

```sh
npm run benchmark:panels -- build/panels
```

The [driver](../../benchmarks/panels.mjs) checks a wall under a warm rectangle, a blue source crossing the surface horizon and a narrow strip. Each rig runs on six finishes, from diffuse paint to polished metal. The wall, camera, dimensions, light transforms, incident radiance and sRGB output agree. Three.js r187 uses `MeshStandardMaterial`, `RectAreaLight` and `RectAreaLightUniformsLib`. Riffglass uses its own [GGX fit](../../scripts/fit-area.mjs) and clips the spherical polygon at the horizon. Both apply a single sample per pixel and no display tone curve. Chromium 159 used SwiftShader on Linux.

The [raw report](panels.json) includes renderer profiles, comparison module hashes, the source parameters, every picture digest and the errors for each fixture. Rerunning writes all 72 PNGs. At 160 × 90, the full-frame mean absolute RGB difference between Riffglass WebGL2 and Three.js WebGL2 ranged from 0.128 to 3.969 on a 0–255 scale. Both Riffglass browser paths were within 0.003 of software on average in every picture.

### Fading through zero

On a static traced image, switching on a black panel changed **595 of 640 pixels** at four samples per pixel with direct light. The bright panel moved to a different pair of samples. A later panel could also change the spacing of random dimensions on a bounce. The tracer now reserves the original slot and stride for each source. With partial opacity it also samples the dark source's shadow rays so later visibility decisions use the same sequence.

[Reproduce](../../benchmarks/panel-stability/METHOD.md) · [Before](panel-stability/before.json) · [After](panel-stability/after.json)

| Black panel on, 32 × 20 pixels | Pixels changed before | Largest channel change out of 255 | Pixels changed now |
| --- | ---: | ---: | ---: |
| Direct, dark panel first | 595 | 77 | 0 |
| Direct, key first | 0 | 0 | 0 |
| One bounce, dark panel first | 589 | 84 | 0 |
| One bounce, key first | 97 | 6 | 0 |
| Metal | 612 | 94 | 0 |
| Denoised | 508 | 20 | 0 |
| 16 samples, second seed | 508 | 20 | 0 |

A white source at strength 10⁻¹¹ gave the same counts in each row. All seven fully lit images kept their exact hashes. The comparison holds for this fixed scene with stable panel order. Reordering the sources, changing the seed, moving the camera or changing visibility can still move the noise pattern.

### Checking both engines against the lighting equation

At pixel (5, 5) and every tenth pixel in both directions, a separate calculation integrates the projected Lambertian and height-correlated GGX terms over the emitter. It splits the rectangle at the horizon and around the normal projection and reflected eye direction. Increasing the Gauss–Legendre order from 10 to 20 changed the largest unrounded sRGB channel by less than 0.000001 and left every rounded byte unchanged.

| 2,592 probes across 18 images | Mean absolute RGB error | p95 worst channel | Pixels over 8 |
| --- | ---: | ---: | ---: |
| Riffglass WebGL2 | 0.310 | 2 | 0% |
| Riffglass WebGPU | 0.310 | 2 | 0% |
| Three.js r187 WebGL2 | 1.399 | 9 | 5.90% |

Riffglass had lower mean error on 17 finishes. Three.js was closer on the strip light with metalness 0.4 and roughness 0.45, at 0.296 against 0.368. These measurements cover direct illumination of an unoccluded plane. They leave shadow quality, complex geometry and throughput unmeasured. The [browser tests](../../test/panel-browser.test.mjs) separately check clear coat, four panels and changing a scene's lights between frames.

### Brushed surfaces under rectangular lights

Turn a metal plate's grain by 90°. The horizontal reflection should stretch vertically.

![A warm strip reflected by brushed metal. The first two columns follow the grain as it turns. The last looks the same both times.](brushed.png)

**Left to right** · numerical integration, Riffglass WebGL2, Three.js r187 WebGL2. Top and bottom use the same metal at 0° and 90°. Every pixel of the left column was integrated independently. The full-picture mean errors in the two rows were 2.695 and 1.863 for Riffglass and 18.036 and 9.237 for Three.js.

```sh
npm run benchmark:panels -- --brushed build/brushed
```

The [driver](../../benchmarks/panels.mjs) repeats the same three lights on six pairs of finishes with varying roughness, metalness and brushing strength. The reference integrates the anisotropic GGX distribution and height-correlated Smith visibility over the rectangle. The two widths are roughness squared and that value mixed toward 1 by strength squared. Raising the quadrature order from 18 to 36 changed the largest unrounded probe channel by less than 0.00071, with no differences after rounding.

| 5,184 probes across 36 images | Mean absolute RGB error | p95 worst channel | Pixels over 8 |
| --- | ---: | ---: | ---: |
| Riffglass WebGL2 | 1.254 | 8 | 4.71% |
| Riffglass WebGPU | 1.254 | 8 | 4.71% |
| Three.js r187 WebGL2 | 7.994 | 49 | 33.26% |

Riffglass was closer in all 36 images. Its two projected cosine profiles approximate the elliptical lobe and share a horizon. The largest mean error was 5.025 on the strip at roughness 0.24 and 60°. Both browser paths were within 0.003 mean RGB of software on every image.

Three.js used `MeshPhysicalMaterial`, computed tangents and `anisotropyRotation` in radians. Its `RectAreaLight` pictures stayed byte-identical across all 18 quarter turns. As a control, switching just the emitter to a `PointLight` at the same location changed all 18 pairs. This result is specific to the rectangular light path in this revision. The [raw report](brushed.json) includes the controls and both full-frame comparisons. This measures direct lighting accuracy on a plane. No shadows or timings enter the score.

## Varying terrain detail in Switchback

Run `npm run benchmark:terrain-detail -- --output switchback.json` with `RIFFGLASS_CHROME` set. [Source](../../benchmarks/terrain-detail.mjs) · [120 frames and 12 transitions](terrain-detail.json) · [Terrain guide](../fields.md#terrain-from-a-function)

[Switchback](../examples/switchback.rg) covers 48 × 64 metres with 16 tiles. The first 26 m use every cell. From 26 m to 45 m, tiles use stride two. At 45 m and beyond they use stride four. Each stride preserves the original perimeter vertices and normals. The camera measures distance to each tile's centre on the surface.

On Chromium 159, WebGL2, SwiftShader, 4× MSAA, 320 × 180, the camera selected **22,667 terrain triangles on average**, down 30.8% from 32,768 at full detail. The count includes off-camera tiles before culling and excludes the river plane. Mean absolute RGB error against an otherwise identical full-detail render was **0.186/255** across the five seconds. The largest single-frame mean was 0.486 at frame 93. The 95th percentile of each pixel's worst channel stayed at or below 3 in every frame.

To isolate the instant a tile changes, the test also draws the previous frame's meshes from the new camera with the same lights and shadows. Twelve frames had changes. The largest mean difference from a switch was 0.381 at frame 94. At most 1.08% of pixels changed by more than 8 in any channel. Abrupt changes can still show on ridgelines and at higher resolutions. These figures measure this scene's detail choices and image cost. They leave frame time, memory and streaming unmeasured.

## Picking moving objects

[Carillon screen queries](picking.md) compare the same 20 posed objects and 2,048 pointer rays with the Three.js core raycaster and two accelerated configurations. The report separates the first pick from warmed batches and includes both measurement series.

## Terrain rays in Chromium

`RIFFGLASS_CHROME=/path/to/chrome npm run benchmark:terrain-rays -- --output terrain-rays.json` · [Driver](../../benchmarks/terrain-rays.mjs) · [Workloads](../../benchmarks/terrain-rays-page.mjs) · [Raw samples, hashes and intervals](terrain-rays.json)

Both implementations query the same 257 × 193 height map, scaled to 256 × 192 × 30 metres. The Three.js r187 mesh has 98,304 triangles with double-precision positions and the same diagonal split. Its accelerator is `three-mesh-bvh` 0.10.1, built with the surface-area heuristic. We use `raycastFirst` with both sides enabled and a finite far distance. Riffglass has the more specialized representation. It walks the grid and skips 4 × 4 regions outside their elevation range. Each side returns the nearest distance or a miss. Endpoints, normalized rays and raycasters are prepared in advance.

| 2,048 queries per batch | Hits | Riffglass median / p95 (ms) | Three.js + BVH median / p95 (ms) | Median ratio [95% interval] | p95 ratio [95% interval] |
| --- | ---: | ---: | ---: | ---: | ---: |
| Vertical, 3 m | 2,048 | 0.566 / 0.823 | 5.718 / 6.996 | 0.099 [0.087, 0.112] | 0.118 [0.104, 0.139] |
| Camera, 3–15 m horizontal reach | 1,146 | 3.235 / 4.913 | 8.287 / 11.011 | 0.390 [0.352, 0.442] | 0.446 [0.326, 0.661] |
| Across the map from either side | 1,627 | 5.485 / 7.680 | 10.490 / 12.540 | 0.523 [0.479, 0.565] | 0.612 [0.457, 0.955] |

All 6,144 hit or miss decisions agreed. Maximum distance difference was under 2 × 10⁻¹³ m. Stock `Mesh.raycast` also checked the first 12 probes in each row. Both paths warmed up with 12 batches per workload. Each of five fresh Chromium 159 browsers ran four groups of 24 batches in ABBA order with seed 73919. Reported times are geometric means of per-group percentiles. Intervals resample the five paired browsers 10,000 times. All six intervals lie below 1. The crossing p95 interval extends above 0.90.

This CPU test ran on Linux x64, AMD EPYC 7763, with the benchmark assigned three logical CPUs and concurrent film renders assigned a separate CPU. It excludes setup, network, authored game steps, input and rendering. The first Riffglass crossing including the initial cache construction took 5.34–14.68 ms. Building the BVH took 214–299 ms after mesh creation. Static height fields cannot model overhangs, arbitrary geometry or multiple surfaces at one XZ position. Use the general mesh accelerator for those problems.

## Moving mirrors

Reproduce the [12 views](reflections.json) with a Chromium build that supports WebGL2 and WebGPU.

```sh
npm run benchmark:reflections -- build/reflections
```

The [driver](../../benchmarks/reflections.mjs) renders 320 × 180 pixels without antialiasing. Four colored boxes sit behind the observer. A green wall behind the mirror checks clipping. The rig shifts a pivot, turns an offset face on three axes, changes scale and rolls the camera. Each series ends back at the opening frame and checks identical image hashes. Each projection has five different poses and one repeat.

These are the largest errors against the unmodified Three.js r187 `Reflector` add-on using a neutral 50% linear overlay, a full-size reflection target and one sample. The two browser renderers used Chromium 159 with SwiftShader on Linux.

| Riffglass renderer | Mean RGB error / 255 | Red center distance | Pixels over 8 / 255 |
| --- | ---: | ---: | ---: |
| Software | 0.1133 | 0.0744 px | 0.4983% |
| WebGL2 | 0.0935 | 0.0744 px | 0.4861% |
| WebGPU | 0.0935 | 0.0744 px | 0.4861% |

The gate requires mean RGB error below 4/255 and a marker offset below one pixel on each picture. The driver writes 48 PNGs and the report, including input values, module digests and renderer profiles. This measures projection and clipping accuracy for sharp mirrors. It gives no timing or mobile performance evidence.

[Separate tests](../../test/reflection.test.mjs) check Gaussian widths through 16 px against direct two-dimensional convolution, conservation of linear light away from the frame boundary, partial coverage, foreground sharpness and seeking a recorded scene. The [example](../examples/mirror.rg) combines a moving disk, a metal rim and a ring viewed from both sides.

## Thin-film iridescence

Run `RIFFGLASS_CHROME=/path/to/chrome npm run benchmark:iridescence` for the [36 views](iridescence.json). The [script](../../benchmarks/iridescence.mjs) writes GLBs, comparison images and the raw report under `build/iridescence/`. Each of three substrates (dark paint, mixed metal and gold) has a bare control and five coatings from 118 to 693 nm. A front light and a glancing light test different regions of the same smooth sphere. All 18 GLBs passed the Khronos validator with zero errors and warnings.

The reference is stock Three.js r187 WebGLRenderer and GLTFLoader reading the exported GLBs. Riffglass renders the original source mesh. Each frame is 176 × 144, single sample, sRGB, no ambient or tone mapping. The test checks the coating factors, triangle count and background before comparing the whole frame, including edges. These are the largest errors over 36 frames on Chromium 159 with SwiftShader.

| Renderer against Three.js | Mean absolute RGB / 255 | p95 maximum channel / 255 | Pixels above 8 |
| --- | ---: | ---: | ---: |
| Software | 0.2291 | 1 | 0.616% |
| WebGL2 | 0.0060 | 0 | 0% |
| WebGPU | 0.0143 | 0 | 0.016% |

Values are rounded up. The largest browser-to-software mean error was 0.228/255. Every coated picture differed from its own bare control by at least 1.15/255, so the agreement includes a visible change in the material. These results measure color fidelity for a uniform film in direct light. They do not establish speed or performance on physical GPUs.

The raster approximation evaluates the film at the viewing angle, then recovers a normal-incidence color for sky and panel lookups. The path tracer evaluates the angle between the eye ray and the actual microfacet normal and accounts for the incoming and outgoing diffuse light. Separate tests check [reciprocity and partial coverage](../../test/iridescence.test.mjs) and [sampled power against solid-angle integration](../../test/path-sampling.test.mjs).

## Counterlight motion

Run `npm run benchmark:counterlight` with Playwright Chromium installed or set `RIFFGLASS_CHROME`. The [source](../../benchmarks/counterlight.mjs) validates all three [Counterlight](../examples/counterlight/) models with Khronos and opens the textured GLBs with Three.js r187 `GLTFLoader`. It checks triangle indices, joints and vertex counts, then compares `AnimationMixer` against the model-space skin matrices sampled from the film. The camera and the bird's placement in the shot are excluded.

The 300 ms loop sampled at 160 Hz includes all 13 authored keys and three intermediate samples per interval. The table shows the largest Euclidean position error over all 44,796 vertices at each of those 49 times. The [old exporter](counterlight-linear.json) at `539efe1` used a fixed 4° step. Its error at the authored keys alone was below 0.00109 mm. Between those keys, several Euler angles move together and their path departs from a short quaternion arc.

| Bird GLB | Bytes | Three.js r187 | Blender 4.3.2 bone motion |
| --- | ---: | ---: | ---: |
| Previous linear | 2,703,324 | 0.86920 mm | — |
| [Portable](counterlight-motion.json) · adaptive linear | 2,731,256 | 0.00254 mm | 0.00224 mm |
| Compact · mixed linear and cubic | 2,703,264 | 0.00137 mm | 26.02180 mm |

The [current run](counterlight-motion.json) used Chromium 159. Three.js checks the loaded geometry, quantization, skin and animation together. The static 9,091-vertex hibiscus stayed within 0.01155 mm. All three files passed Khronos validation without warnings or errors.

Run `npm run benchmark:counterlight -- --blender /path/to/blender` to include the [Blender check](../../benchmarks/counterlight-blender.py). It evaluates the imported bones at each sample and applies those transforms to the source positions and weights, isolating joint motion from mesh and material conversion. Blender 4.3.2 replaces cubic tangents with automatic handles. Use **portable** with this importer. Compact assumes the player follows the glTF tangents and uses spherical interpolation for linear rotations. These measurements cover one wingbeat. Error depends on the rig and motion.

## Linux WebGL drivers

On Linux, `RIFFGLASS_GPU=mesa` selects [llvmpipe for offline WebGL](../render-quality.md#choose-a-linux-webgl-driver). To evaluate that choice, run `LP_NUM_THREADS=3 npm run benchmark:linux-webgl` with `RIFFGLASS_CHROME` set. Use `-- --width 640` for a larger picture. The [script](../../benchmarks/linux-webgl.mjs) verifies the actual device and writes two sets of PNGs and a report to `build/linux-webgl/`.

The [recorded run](linux-webgl.json) used Riffglass `eaeaf78`, Chromium 159, 4× MSAA, 320 × 180 and three logical CPUs of an AMD EPYC 7763. Both sides use Riffglass. Each sequence includes the three [Counterlight](../examples/counterlight/) shots with a 116° shutter and four temporal samples. The first two shots also sample the lens.

| Frame | Shot | Mean absolute RGB error /255 | 95th percentile max channel error /255 | Pixels with a channel off by more than 8 |
| ---: | --- | ---: | ---: | ---: |
| 0 | Enamel | 0.488 | 4 | 2.05% |
| 60 | Nectar | 0.514 | 3 | 2.08% |
| 166 | Halo | 0.788 | 4 | 3.09% |

Time for all three frames was **7.93 s with Mesa** and **30.75 s with SwiftShader**. The geometric mean ratio was 0.258 with a paired 95% bootstrap interval of 0.241–0.284. Each of five blocks opened two fresh browsers, warmed each with a full sequence, then timed Mesa, SwiftShader, SwiftShader and Mesa. The measurement includes browser submission, lens and shutter resolves, readback, PNG encoding and transfer. It excludes browser launch, scene evaluation, decoding, hashing, disk writes, audio and video encoding.

Every decoded frame repeated byte for byte on its own driver, including during warmup. Differences in the table cover all pixels between drivers. A change of driver can alter highlights and silhouettes. Use one device throughout a delivery. Results apply to these three shots at the measured resolution.

## Animated surface directions

One GLB changes the normal of a matte patch. A second GLB leaves both the normal and every position fixed while turning the tangent through 90°. This changes the orientation of its normal map. Both files pass Khronos validation without warnings or errors. The [benchmark](../../benchmarks/animated-basis.mjs) checks the weight reported by each player at nine instants, including both endpoints. Each time is lit from four directions. A 48 × 48 orthographic view covers only the patch. Every pixel must agree within one code value.

The reference starts with the authored vectors, blends and normalizes the target direction, applies the red, green and blue components of the normal map and evaluates Lambert's cosine law. It then encodes the brightness in sRGB. The table shows mean absolute error in 8-bit code values, with the largest error in parentheses, over 36 samples per asset.

| Playback in [the recorded run](animated-basis.json) | Tilt normal | Turn tangent |
| --- | ---: | ---: |
| Riffglass software | 0 (0) | 0 (0) |
| Riffglass WebGL2 | 0 (0) | 0 (0) |
| Riffglass WebGPU | 0 (0) | 0 (0) |
| Three.js r187 · GLTFLoader and AnimationMixer | 0 (0) | 31.56 (83) |
| Three.js r187 · same loader plus application update | 0 (0) | 0 (0) |

Three.js uses `MeshLambertMaterial` with the imported color, normal map and scale to match Riffglass plain paint. The stock loader exposed position and normal morphs. It kept the original tangent fixed while advancing the weight. The final row reads the target `TANGENT` accessor explicitly, adds its weighted XYZ to the base tangent, normalizes and updates the vertex buffer each frame. With that extra step, Three.js reproduced the same values.

Run `npm run benchmark:animated-basis` with `RIFFGLASS_CHROME` set. The report and both models go to `build/animated-basis/`. The browser used Chromium 159 with SwiftShader, no MSAA. This measures GLB playback for two directional changes. It does not measure frame rate or overall image quality.
