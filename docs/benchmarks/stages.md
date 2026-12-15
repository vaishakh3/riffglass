# Browser games and animated assets

[Courtyard](../examples/court.rg) · [Mantas](../examples/pelagic/) · [Moon moths](../examples/vesper/) · [Full benchmark index](README.md)

Three.js r187 and [Riffglass `106071b`](https://github.com/vaishakh3/riffglass/tree/106071b42a199e4fede1635a4fdf02f4b984ba18) rendered the same camera move, a school of 72 skinned mantas and 72 moths with animated shape weights. Each comparison passed five picture checks in each of six fresh Chromium processes. Both Riffglass renderers used [shared vertices and narrower indices](README.md#vertex-and-index-memory).

![Three.js on the left and Riffglass on the right, each showing the same 72 moon moths at different points in their wingbeats](stage-moth-gpu.png)

A [later CPU study](rigid-poses/) measured the cost of preparing 72 moths before drawing. Reusing the pose order cut median packing time by 32–33% and estimated allocations by 37–38%. The complete preparation step was 23% faster for synchronized starts. Its staggered result was inconclusive. Those changes came after the browser run below.

## Completed frames

Each pair is **Riffglass / Three.js in milliseconds**. A ratio below 1 favors Riffglass. Parentheses show the 95% paired bootstrap interval. Follow a row to the full timing samples, module hashes, browser configuration and picture statistics.

| Workload | Median ms | Median ratio | p95 ms | p95 ratio |
| --- | ---: | ---: | ---: | ---: |
| [Courtyard · WebGL2](stage-court-gl.json) | 140.64 / 210.09 | 0.669 (0.639–0.700) | 216.30 / 270.38 | 0.800 (0.667–0.936) |
| [Courtyard · WebGPU](stage-court-gpu.json) | 322.13 / 389.01 | 0.828 (0.791–0.868) | 488.53 / 540.22 | 0.904 (0.832–0.990) |
| [72 mantas · WebGL2](stage-school-gl.json) | 189.25 / 211.84 | 0.893 (0.860–0.925) | 272.58 / 314.20 | 0.868 (0.793–0.933) |
| [72 mantas · WebGPU](stage-school-gpu.json) | 261.00 / 325.02 | 0.803 (0.767–0.843) | 411.38 / 520.34 | 0.791 (0.701–0.872) |
| [72 moths · WebGL2](stage-moth-gl.json) | 189.12 / 234.28 | 0.807 (0.788–0.835) | 307.10 / 339.63 | 0.904 (0.825–1.013) |
| [72 moths · WebGPU](stage-moth-gpu.json) | 243.15 / 297.69 | 0.817 (0.789–0.849) | 336.18 / 413.53 | 0.813 (0.773–0.852) |

The [target](../release/plan.md#scorecard) is 0.90 or lower at both the median and p95. All six median estimates met it. WebGPU mantas and moths cleared it even at the upper ends of both intervals. WebGL2 Courtyard and mantas met it on point estimates. WebGPU Courtyard and WebGL2 moths narrowly missed it at p95. Only the WebGL2 moth p95 interval includes a tie.

[The previous build and timings](https://github.com/vaishakh3/riffglass/blob/a85b603f133bf48b1696bc29888947605c6a23a3/docs/benchmarks/stages.md) used the same scenes. The five picture pairs for every row reproduced their earlier hashes. The new tests also had higher median frame times for both engines. Compare paired ratios within each run. Changes in load and host scheduling preclude attributing the difference between runs to a single optimization.

## CPU submission

This includes advancing the animation, preparing poses and issuing the draw. A faster submission can still leave the GPU with more work.

| Workload | Median ms | Median ratio | p95 ms | p95 ratio |
| --- | ---: | ---: | ---: | ---: |
| [Courtyard · WebGL2](stage-court-gl.json) | 0.435 / 0.535 | 0.813 (0.763–0.871) | 1.094 / 1.404 | 0.779 (0.588–1.021) |
| [Courtyard · WebGPU](stage-court-gpu.json) | 0.664 / 1.754 | 0.379 (0.350–0.411) | 2.830 / 6.206 | 0.456 (0.308–0.702) |
| [72 mantas · WebGL2](stage-school-gl.json) | 0.650 / 1.443 | 0.450 (0.407–0.497) | 1.891 / 5.295 | 0.357 (0.302–0.429) |
| [72 mantas · WebGPU](stage-school-gpu.json) | 0.954 / 2.767 | 0.345 (0.321–0.369) | 3.981 / 15.296 | 0.260 (0.143–0.486) |
| [72 moths · WebGL2](stage-moth-gl.json) | 0.601 / 0.334 | 1.803 (1.709–1.935) | 1.868 / 0.854 | 2.187 (1.370–3.648) |
| [72 moths · WebGPU](stage-moth-gpu.json) | 0.760 / 1.143 | 0.664 (0.606–0.711) | 2.777 / 4.293 | 0.647 (0.506–0.915) |

Three.js submitted the moths faster on WebGL2 at both the median and p95. Riffglass submitted them faster on WebGPU at both percentiles. Three.js uses the GLB loader’s cubic interpolant. Riffglass samples four keyed curves, groups identical poses, computes conservative bounds and packs the weights. Both keep the target offsets resident after the first draw. See [CPU sampling](#sampling-shapes-and-skeletons) for the cost of preparing the same characters without a browser.

The asset sizes differ too. With gzip the default Riffglass program and texture use **479,132 bytes** for the manta and **651,946 bytes** for the moth. The corresponding GLBs use **402,756** and **608,921** bytes. These counts exclude both engines. [Packaged game startup](README.md#opening-a-packaged-game) is a separate workload.

## Picture quality

Open a workload for frame zero with **Three.js on the left and Riffglass on the right**. Error is in 8-bit channel values. The mean includes every pixel, even at silhouettes. The p95 column takes the largest channel error per pixel. The next column counts pixels with any channel differing by more than eight. Both use the worst of five frames. Foreground is the largest mean on the union of both silhouettes. Position is the largest sampled vertex discrepancy.

| Picture pair | Mean RGB range | p95 | Over 8 | Foreground | Position |
| --- | ---: | ---: | ---: | ---: | ---: |
| [Courtyard · WebGL2](stage-court-gl.png) | 0.826–1.619 | 13 | 8.590% | — | — |
| [Courtyard · WebGPU](stage-court-gpu.png) | 1.411–2.064 | 16 | 11.323% | — | — |
| [72 mantas · WebGL2](stage-school-gl.png) | 0.486–0.488 | 5 | 0.227% | 3.995 | 2.915 µm |
| [72 mantas · WebGPU](stage-school-gpu.png) | 0.490–0.496 | 5 | 0.242% | 4.044 | 2.915 µm |
| [72 moths · WebGL2](stage-moth-gl.png) | 0.228–0.231 | 3 | 0.024% | 1.651 | 0.331 µm |
| [72 moths · WebGPU](stage-moth-gpu.png) | 0.237–0.238 | 3 | 0.022% | 1.712 | 0.331 µm |

The pass limit was 4/255 mean RGB per frame. For animated assets we also required visible changes in each engine and less than 1 mm of geometric error. The foreground result for the WebGPU school shows why the full-frame mean alone is insufficient.

All six launches per row produced the same five pairs of image hashes. The school and flock checks hash decoded RGBA pixels. The court checks hash the PNG files. Each report carries the first five pairs, a digest of each browser's five pairs and the measured maxima. The [verification test](../../test/stage-measurements.test.mjs) recomputes the digests, time summaries and confidence intervals.

## Sampling shapes and skeletons

The [CPU benchmark](../../benchmarks/pose-sampling.mjs) measures the part before drawing. It compares Riffglass [0736453](https://github.com/vaishakh3/riffglass/tree/07364538b5cdcbd7297c7d4c76f45b68d46899de) with [69346ea](https://github.com/vaishakh3/riffglass/tree/69346ea6c97df68be82f70940772cfdee170870d). Both sample 72 actors and fill the actual GPU buffers through three 144-tick windows at 60 Hz. The harness rejects differences in palette data or double-precision culling bounds. Timings exclude those checks, model construction, GPU uploads and rendering.

| Workload | Median ms, new / old | Ratio (95% interval) | p95 ms, new / old | Ratio (95% interval) |
| --- | ---: | ---: | ---: | ---: |
| [Moths · even](pose-moth-even.json) | 0.220 / 0.829 | 0.266 (0.236–0.301) | 0.365 / 1.878 | 0.194 (0.147–0.254) |
| [Moths · staggered](pose-moth-stagger.json) | 0.290 / 1.081 | 0.269 (0.241–0.291) | 0.434 / 2.326 | 0.187 (0.112–0.302) |
| [Mantas · even](pose-rig-even.json) | 0.357 / 0.419 | 0.852 (0.758–0.977) | 0.715 / 0.849 | 0.842 (0.686–1.019) |
| [Mantas · staggered](pose-rig-stagger.json) | 1.006 / 1.175 | 0.856 (0.783–0.918) | 2.133 / 2.090 | 1.020 (0.732–1.322) |

Even phases restart the clock after each 144-tick window. Staggered phases use irregular starts and a continuously advancing clock. Both moth schedules improved at the median and p95. The mantas improved at the median, with inconclusive p95 changes.

**Measurement correction.** Earlier CPU runs loaded both implementations in one V8 isolate. In a follow-up control, reversing initialization reversed an apparent speed difference between identical copies. The tables here and in the [skeleton tests](README.md#updating-a-complete-animated-scene) now give every run a fresh Node.js 24.22.3 process. Six blocks each run new, old, old, new. Each process reads the same serialized model, verifies 144 untimed frames, warms up for another 432 frames and times 432. We resample paired blocks 10,000 times. These changes concern the internal CPU tests. The browser tests above use a separate harness.

A [control with identical engines](pose-control.json) used the staggered moth workload and ten blocks. Its median ratio was 0.983 (95% interval 0.808–1.220). To repeat, use `--scene --morph --stagger --blocks 10` with both paths pointing at copies of `b317966`.

Morph channels now check a neighboring channel’s time interval before searching. A numeric hash selects candidate poses, then every weight must match at full precision. The WebGL2 renderer can skip joint calculations and specialize the number of weight groups when all visible batches support it. [An alternating scene](../../test/skin-stage.test.mjs) checks one, four and eight channels and their mixtures on both browser backends.

To repeat the CPU comparison, use the current benchmark with the two source trees archived side by side.

```sh
for rev in 0736453 69346ea; do
  mkdir -p build/$rev
  git archive "$rev" src | tar -x -C build/$rev
done
compare_poses() {
  node benchmarks/pose-sampling.mjs --scene --current build/0736453/src --reference build/69346ea/src "$@"
}
compare_poses --morph --output build/moth-even.json
compare_poses --morph --stagger --output build/moth-stagger.json
compare_poses --output build/rig-even.json
compare_poses --stagger --output build/rig-stagger.json
```

### Preparing animated objects in draw order

[f0dc329](https://github.com/vaishakh3/riffglass/tree/f0dc329065d9f2c06b53fc72f821c1b62d85df3b) skips the world transform map when a flat scene has no tracking request. Rigid morph targets now share the code for evaluating a mesh on demand. Their culling boxes already include every weighted displacement, so they can bypass the identity joint transform. The GPU preparation step assigns each pose to its original draw slot, including repeated objects and gaps for meshes that require software deformation.

We compared this change to [b317966](https://github.com/vaishakh3/riffglass/tree/b3179665802ea8b1f8ec54b8c7e72bdc35e43083) using ten paired blocks per row. All four schedules reproduced the palette and bounds hashes from the earlier tests. Rows report CPU time per frame before drawing.

| Workload | Median ms, new / old | Ratio (95% interval) | p95 ms, new / old | Ratio (95% interval) |
| --- | ---: | ---: | ---: | ---: |
| [Moths · even](pose-slots-moth-even.json) | 0.202 / 0.252 | 0.800 (0.737–0.870) | 0.381 / 0.435 | 0.877 (0.662–1.178) |
| [Moths · staggered](pose-slots-moth-stagger.json) | 0.166 / 0.217 | 0.762 (0.625–0.928) | 0.293 / 0.409 | 0.717 (0.563–0.888) |
| [Mantas · even](pose-slots-rig-even.json) | 0.371 / 0.371 | 0.999 (0.932–1.092) | 0.605 / 0.870 | 0.695 (0.517–0.928) |
| [Mantas · staggered](pose-slots-rig-stagger.json) | 1.030 / 1.034 | 0.996 (0.883–1.144) | 2.185 / 2.443 | 0.895 (0.764–1.078) |

Median moth cost fell by 20% with even starts and 24% with irregular starts. The p95 improvement is clear only for staggered moths and evenly spaced mantas. Neither manta median changed conclusively. The browser comparison at the top of this page uses its own pinned revision.

Repeat the four commands above with `f0dc329` and `b317966` in place of `0736453` and `69346ea`, and add `--blocks 10` to the shared command.

### Preparing joint data for a draw

[106071b](https://github.com/vaishakh3/riffglass/tree/106071b42a199e4fede1635a4fdf02f4b984ba18) gives animated objects a lazy mesh from the outset. A GPU draw can now skip creating a mesh property and then replacing it with a getter. The renderer finds the first and last changed entries of each joint record before writing it. It also computes the extremes of each transformed bounding box directly.

We compared against [df7d4ba](https://github.com/vaishakh3/riffglass/tree/df7d4bab8b62cfe263cc292d3053db5e9fb1df1e) in ten paired blocks per row. Both implementations produced the original joint, shape and bounds hashes for all four schedules. Each run checked 144 frames, warmed up for 432 and measured 432 in a fresh Node process. We repeated the entire set with the film work on a separate CPU after finding overlap with a reference render in an exploratory run.

| Workload | Median ms, new / old | Ratio (95% interval) | p95 ms, new / old | Ratio (95% interval) |
| --- | ---: | ---: | ---: | ---: |
| [Moths · even](pose-pack-moth-even.json) | 0.149 / 0.182 | 0.820 (0.624–1.036) | 0.272 / 0.357 | 0.761 (0.473–1.141) |
| [Moths · staggered](pose-pack-moth-stagger.json) | 0.181 / 0.177 | 1.026 (0.817–1.280) | 0.309 / 0.328 | 0.943 (0.734–1.143) |
| [Mantas · even](pose-pack-rig-even.json) | 0.237 / 0.304 | 0.781 (0.725–0.838) | 0.496 / 0.702 | 0.708 (0.601–0.857) |
| [Mantas · staggered](pose-pack-rig-stagger.json) | 0.723 / 0.964 | 0.750 (0.683–0.829) | 1.791 / 2.064 | 0.868 (0.692–1.074) |

Median preparation time fell by 22% and 25% for the two manta schedules. The p95 change is clear only with even starts. Neither moth schedule shows a conclusive difference. These timings end before drawing. For the impact of rasterization and browser overhead, see [completed frames](#completed-frames).

To repeat, use `106071b` and `df7d4ba` in the four commands above in place of `0736453` and `69346ea`. Include `--blocks 10` in the shared command.

## Conditions

- Linux on an AMD EPYC 7763 host, Node.js 24.22.3, Chromium 159.0.8154.6, SwiftShader software rendering, 640 × 360, 4× MSAA. The browser and driver shared three logical CPUs. Other film work ran on a separate CPU. Shared memory bandwidth and host scheduling still affect timings.
- WebGL2 completion includes a full RGBA8 pixel readback. WebGPU completion waits for `GPUQueue.onSubmittedWorkDone()` and excludes readback. Compare within each row. These timings do not predict display cadence, input latency or performance on physical GPUs.
- WebGPU uses linear-light antialiasing. Riffglass packs the opaque resolve into RGB10A2 using a square-root transfer. The final canvas in both engines is RGBA8. The [precision tests](../../test/webgpu.test.mjs) exercise dark ramps and edges.
- The courtyard has 233 objects and 4,844 placements. Both engines cull the same placements, draw equal triangle counts and reuse static shadows. On WebGL2 both use smooth display-space fog. WebGPU uses smooth linear fog and matches the intended display clear color by inverting Three.js's tone curve once. [The original comparison](README.md#webgpu-courtyard) records the mismatched settings too.
- Each character test has 72 phases and one instanced geometry draw per engine. The manta has 17 joints and 1,452 triangles. Three.js uses `AnimationMixer` with a shared joint texture on WebGL2 and a storage buffer on WebGPU. The moth has four shape targets and 1,576 triangles. Three.js uses `InstancedMesh.setMorphAt`. The test enlarges the 14 cm asset to 5.6 m to fit the camera. We compare 34,848 manta corners or 37,824 moth corners per checked view.
- Each browser warms both engines, then runs Riffglass, Three.js, Three.js, Riffglass. Each run has 30 measured frames. That gives 360 measured frames per engine per row. We take the median and nearest-rank p95 within each run, combine like statistics with geometric means and resample the six paired browser blocks 10,000 times. The independent sample count is six.

## Reproduce

Use [`106071b`](https://github.com/vaishakh3/riffglass/tree/106071b42a199e4fede1635a4fdf02f4b984ba18) for all six comparisons. Check out that revision in a fresh directory. Set `RIFFGLASS_CHROME` to the Chromium executable. All commands run from the repository root.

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
