# Browser games and animated assets

[Courtyard](../examples/court.rg) · [Mantas](../examples/pelagic/) · [Moon moths](../examples/vesper/) · [Full benchmark index](README.md)

Three.js r187 and Riffglass rendered the same camera move, a school of 72 skinned mantas and 72 moths with animated shape weights. The [courtyard and manta runs](https://github.com/vaishakh3/riffglass/tree/a93faa7836812cf23adab3fee86bdf649ee931d3) used Riffglass `a93faa7`. The [moth runs](https://github.com/vaishakh3/riffglass/tree/c0f21827855f41fc0e17ceac5cab6c1bf3c59a28) used `c0f2182`. Each comparison passed five picture checks in each of six fresh Chromium processes.

![Three.js on the left and Riffglass on the right, each showing the same 72 moon moths at different points in their wingbeats](stage-moth-gpu.png)

## Completed frames

Each pair is **Riffglass / Three.js in milliseconds**. A ratio below 1 favors Riffglass. Parentheses show the 95% paired bootstrap interval. Follow a row to the full timing samples, module hashes, browser configuration and picture statistics.

| Workload | Median ms | Median ratio | p95 ms | p95 ratio |
| --- | ---: | ---: | ---: | ---: |
| [Courtyard · WebGL2](stage-court-gl.json) | 111.76 / 161.29 | 0.693 (0.679–0.713) | 196.90 / 267.09 | 0.737 (0.588–0.948) |
| [Courtyard · WebGPU](stage-court-gpu.json) | 226.52 / 278.00 | 0.815 (0.789–0.837) | 337.22 / 383.56 | 0.879 (0.802–0.965) |
| [72 mantas · WebGL2](stage-school-gl.json) | 175.52 / 171.94 | 1.021 (0.961–1.083) | 272.58 / 255.25 | 1.068 (0.977–1.190) |
| [72 mantas · WebGPU](stage-school-gpu.json) | 186.72 / 241.62 | 0.773 (0.739–0.810) | 315.47 / 337.59 | 0.934 (0.859–1.031) |
| [72 moths · WebGL2](stage-moth-gl.json) | 161.83 / 188.16 | 0.860 (0.834–0.886) | 241.98 / 257.65 | 0.939 (0.850–1.055) |
| [72 moths · WebGPU](stage-moth-gpu.json) | 193.72 / 238.01 | 0.814 (0.782–0.853) | 290.22 / 352.42 | 0.824 (0.718–0.920) |

The [target](../release/plan.md#scorecard) is 0.90 or lower at both the median and p95. Both courtyard rows and the WebGPU moths meet it on point estimates. Their p95 intervals all extend above 0.90. For WebGL2 moths and WebGPU mantas only the median clears the target. The WebGL2 manta intervals include a tie.

## CPU submission

This includes advancing the animation, preparing poses and issuing the draw. A faster submission can still leave the GPU with more work.

| Workload | Median ms | Median ratio | p95 ms | p95 ratio |
| --- | ---: | ---: | ---: | ---: |
| [Courtyard · WebGL2](stage-court-gl.json) | 0.412 / 0.506 | 0.814 (0.769–0.867) | 1.599 / 1.553 | 1.030 (0.610–2.111) |
| [Courtyard · WebGPU](stage-court-gpu.json) | 0.542 / 1.337 | 0.405 (0.390–0.423) | 2.508 / 4.657 | 0.539 (0.323–0.897) |
| [72 mantas · WebGL2](stage-school-gl.json) | 0.791 / 1.383 | 0.572 (0.547–0.601) | 1.932 / 2.890 | 0.669 (0.572–0.815) |
| [72 mantas · WebGPU](stage-school-gpu.json) | 0.974 / 2.048 | 0.475 (0.451–0.499) | 4.029 / 6.996 | 0.576 (0.430–0.748) |
| [72 moths · WebGL2](stage-moth-gl.json) | 0.485 / 0.287 | 1.689 (1.656–1.716) | 1.320 / 0.911 | 1.450 (0.576–3.348) |
| [72 moths · WebGPU](stage-moth-gpu.json) | 0.696 / 0.920 | 0.757 (0.719–0.792) | 2.873 / 2.168 | 1.325 (0.835–2.143) |

Three.js submitted the moths faster on WebGL2. Riffglass had a lower median on WebGPU. Both p95 submission intervals include a tie. Three.js uses the GLB loader’s cubic interpolant. Riffglass samples four keyed curves, groups identical poses, computes conservative bounds and packs the weights. Both keep the target offsets resident after the first draw. See [CPU sampling](#sampling-shapes-and-skeletons) for the cost of preparing the same characters without a browser.

The asset sizes differ too. With gzip the default Riffglass program and texture use **479,132 bytes** for the manta and **651,946 bytes** for the moth. The corresponding GLBs use **402,756** and **608,921** bytes. These counts exclude both engines. [Packaged game startup](README.md#opening-a-packaged-game) is a separate workload.

## Picture quality

Open a workload for frame zero with **Three.js on the left and Riffglass on the right**. Error is in 8-bit channel values. The mean includes every pixel, even at silhouettes. The p95 column takes the largest channel error per pixel. The next column counts pixels with any channel differing by more than eight. Both use the worst of five frames. Foreground is the largest mean on the union of both silhouettes. Position is the largest sampled vertex discrepancy.

| Picture pair | Mean RGB range | p95 | Over 8 | Foreground | Position |
| --- | ---: | ---: | ---: | ---: | ---: |
| [Courtyard · WebGL2](stage-court-gl.png) | 0.950–1.729 | 15 | 9.214% | — | — |
| [Courtyard · WebGPU](stage-court-gpu.png) | 1.509–2.143 | 19 | 11.855% | — | — |
| [72 mantas · WebGL2](stage-school-gl.png) | 0.486–0.488 | 5 | 0.227% | 3.995 | 2.915 µm |
| [72 mantas · WebGPU](stage-school-gpu.png) | 0.490–0.496 | 5 | 0.242% | 4.044 | 2.915 µm |
| [72 moths · WebGL2](stage-moth-gl.png) | 0.228–0.231 | 3 | 0.024% | 1.651 | 0.331 µm |
| [72 moths · WebGPU](stage-moth-gpu.png) | 0.237–0.238 | 3 | 0.022% | 1.712 | 0.331 µm |

The pass limit was 4/255 mean RGB per frame. For animated assets we also required visible changes in each engine and less than 1 mm of geometric error. The foreground result for the WebGPU school shows why the full-frame mean alone is insufficient.

All six launches per row produced the same five pairs of image hashes. The school and flock checks hash decoded RGBA pixels. The court checks hash the PNG files. Each report carries the first five pairs, a digest of each browser's five pairs and the measured maxima. The [verification test](../../test/stage-measurements.test.mjs) recomputes the digests, time summaries and confidence intervals.

## Sampling shapes and skeletons

The [CPU benchmark](../../benchmarks/pose-sampling.mjs) measures the part before drawing. It compares Riffglass [c0f2182](https://github.com/vaishakh3/riffglass/tree/c0f21827855f41fc0e17ceac5cab6c1bf3c59a28) with [b07150e](https://github.com/vaishakh3/riffglass/tree/b07150e26b76429af418e0b7af1cce6c3d1b8ece). Both sample 72 actors and fill the actual GPU buffers at 144 successive ticks of a 60 Hz clock. The harness rejects differences in palette data or double-precision culling bounds. Timings exclude those checks, model construction, GPU uploads and rendering.

| Workload | Median ms, new / old | Ratio (95% interval) | p95 ms, new / old | Ratio (95% interval) |
| --- | ---: | ---: | ---: | ---: |
| [Moths · even](pose-moth-even.json) | 0.299 / 0.704 | 0.425 (0.276–0.637) | 0.781 / 1.574 | 0.496 (0.373–0.669) |
| [Moths · staggered](pose-moth-stagger.json) | 0.302 / 0.921 | 0.328 (0.261–0.424) | 0.779 / 2.390 | 0.326 (0.185–0.534) |
| [Mantas · even](pose-rig-even.json) | 0.251 / 0.283 | 0.889 (0.739–1.052) | 0.489 / 0.477 | 1.025 (0.870–1.204) |
| [Mantas · staggered](pose-rig-stagger.json) | 0.714 / 0.909 | 0.785 (0.691–0.905) | 1.672 / 2.258 | 0.741 (0.483–1.043) |

The evenly spaced phases restart the clock on each run. The staggered phases start at irregular offsets and keep advancing the clock across runs. Each row uses six fresh Node.js 24.22.3 processes with two runs per version in ABBA order and 10,000 paired resamples. Only the staggered mantas show a clear change in median skeleton cost. Both moth schedules improved at the median and p95.

Morph channels now check a neighboring channel’s time interval before searching. A numeric hash selects candidate poses, then every weight must match at full precision. The WebGL2 renderer can skip joint calculations and specialize the number of weight groups when all visible batches support it. [An alternating scene](../../test/skin-stage.test.mjs) checks one, four and eight channels and their mixtures on both browser backends.

To repeat the CPU comparison, start in a checkout at `c0f2182` with the dependency install complete.

```sh
mkdir -p build/before
git archive b07150e src | tar -x -C build/before
node benchmarks/pose-sampling.mjs --scene --morph --reference build/before/src --output build/moth-even.json
node benchmarks/pose-sampling.mjs --scene --morph --stagger --reference build/before/src --output build/moth-stagger.json
node benchmarks/pose-sampling.mjs --scene --reference build/before/src --output build/rig-even.json
node benchmarks/pose-sampling.mjs --scene --stagger --reference build/before/src --output build/rig-stagger.json
```

## Conditions

- Linux on an AMD EPYC 7763 host, Node.js 24.22.3, Chromium 159.0.8154.6, SwiftShader software rendering, 640 × 360, 4× MSAA. The browser and driver shared three logical CPUs. Other film work ran on a separate CPU. Shared memory bandwidth and host scheduling still affect timings.
- WebGL2 completion includes a full RGBA8 pixel readback. WebGPU completion waits for `GPUQueue.onSubmittedWorkDone()` and excludes readback. Compare within each row. These timings do not predict display cadence, input latency or performance on physical GPUs.
- WebGPU uses linear-light antialiasing. Riffglass packs the opaque resolve into RGB10A2 using a square-root transfer. The final canvas in both engines is RGBA8. The [precision tests](../../test/webgpu.test.mjs) exercise dark ramps and edges.
- The courtyard has 233 objects and 4,844 placements. Both engines cull the same placements, draw equal triangle counts and reuse static shadows. On WebGL2 both use smooth display-space fog. WebGPU uses smooth linear fog and matches the intended display clear color by inverting Three.js's tone curve once. [The original comparison](README.md#webgpu-courtyard) records the mismatched settings too.
- Each character test has 72 phases and one instanced geometry draw per engine. The manta has 17 joints and 1,452 triangles. Three.js uses `AnimationMixer` with a shared joint texture on WebGL2 and a storage buffer on WebGPU. The moth has four shape targets and 1,576 triangles. Three.js uses `InstancedMesh.setMorphAt`. The test enlarges the 14 cm asset to 5.6 m to fit the camera. We compare 34,848 manta corners or 37,824 moth corners per checked view.
- Each browser warms both engines, then runs Riffglass, Three.js, Three.js, Riffglass. Each run has 30 measured frames. That gives 360 measured frames per engine per row. We take the median and nearest-rank p95 within each run, combine like statistics with geometric means and resample the six paired browser blocks 10,000 times. The independent sample count is six.

## Reproduce

Use `a93faa7` for the first four measurements and `c0f2182` for the two `--morph` commands. Check out the linked revision in a fresh directory. Set `RIFFGLASS_CHROME` to the Chromium executable. All commands run from the repository root.

```sh
npm ci --ignore-scripts
node benchmarks/court.mjs --size 640x360 --blocks 6 --frames 30 --out build/court-gl
node benchmarks/court.mjs --webgpu --linear-fog --match-clear --size 640x360 --blocks 6 --frames 30 --out build/court-gpu
node benchmarks/shoal.mjs --instanced --instances 72 --size 640x360 --frames 30 --blocks 6 --out build/school-gl
node benchmarks/shoal.mjs --webgpu --instanced --instances 72 --size 640x360 --frames 30 --blocks 6 --out build/school-gpu
node benchmarks/shoal.mjs --morph --instanced --instances 72 --size 640x360 --frames 30 --blocks 6 --out build/moth-gl
node benchmarks/shoal.mjs --morph --webgpu --instanced --instances 72 --size 640x360 --frames 30 --blocks 6 --out build/moth-gpu
```

The programs save `court.json` or `shoal.json` and a side-by-side PNG under each output directory. They stop before collecting timings if the pictures fail. Run `node --test test/stage-measurements.test.mjs` on current main to verify the archived reports without a browser.
