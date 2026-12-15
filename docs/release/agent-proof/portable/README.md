# One design, three toolchains

Riffglass, Three.js and Blender Python each built the same harbor float, bench and sign, then recolored one part of each. **All nine designs and all nine edits passed** the shared-viewer checks, twice. Each delivered a static GLB, an animated GLB and an actual two-second MP4. The independent Blender import check exposed a playback difference in the sparsely keyed Three.js exports. Sampling the same rotations at 24 Hz resolved it for all six clips.

This is a deterministic export control for the [pilot briefs](../../../../benchmarks/authoring/briefs.json). It measures what happens **after** the design is specified. All three tools received the same compact JSON and used their own primitives, materials and animation exporters. No AI model made the designs during the test. We cannot infer language preference, model reliability, inference cost or a winning native renderer from these results.

![The same three products and their color edits at frame 5, with Riffglass, Three.js and Blender exports side by side.](sheet.png)

The sheet shows source frame 5 of every first-block delivery. Each column uses a common static camera and lights in one Three.js WebGL2 viewer. The viewer plays the imported animation. It does not generate a replacement turn. No blind aesthetic review was conducted.

## Inspect the outputs

Each row links the rest mesh, animated mesh and encoded movie. The original [editable designs and exact edits](../../../../benchmarks/authoring/portable/fixtures.json) and the [Riffglass](../../../../benchmarks/authoring/portable/riffglass.mjs), [Three.js](../../../../benchmarks/authoring/portable/three.mjs) and [Blender](../../../../benchmarks/authoring/portable/blender.py) adapters regenerate them.

| Design | Riffglass | Three.js | Blender |
| --- | --- | --- | --- |
| Float | [Model](1-buoy-riffglass-initial/model.glb) · [Turn](1-buoy-riffglass-initial/turn.glb) · [Film](1-buoy-riffglass-initial/film.mp4) | [Model](1-buoy-three-initial/model.glb) · [Turn](1-buoy-three-initial/turn.glb) · [Film](1-buoy-three-initial/film.mp4) | [Model](1-buoy-blender-initial/model.glb) · [Turn](1-buoy-blender-initial/turn.glb) · [Film](1-buoy-blender-initial/film.mp4) |
| Float edit | [Model](1-buoy-riffglass-revised/model.glb) · [Turn](1-buoy-riffglass-revised/turn.glb) · [Film](1-buoy-riffglass-revised/film.mp4) | [Model](1-buoy-three-revised/model.glb) · [Turn](1-buoy-three-revised/turn.glb) · [Film](1-buoy-three-revised/film.mp4) | [Model](1-buoy-blender-revised/model.glb) · [Turn](1-buoy-blender-revised/turn.glb) · [Film](1-buoy-blender-revised/film.mp4) |
| Bench | [Model](1-stool-riffglass-initial/model.glb) · [Turn](1-stool-riffglass-initial/turn.glb) · [Film](1-stool-riffglass-initial/film.mp4) | [Model](1-stool-three-initial/model.glb) · [Turn](1-stool-three-initial/turn.glb) · [Film](1-stool-three-initial/film.mp4) | [Model](1-stool-blender-initial/model.glb) · [Turn](1-stool-blender-initial/turn.glb) · [Film](1-stool-blender-initial/film.mp4) |
| Bench edit | [Model](1-stool-riffglass-revised/model.glb) · [Turn](1-stool-riffglass-revised/turn.glb) · [Film](1-stool-riffglass-revised/film.mp4) | [Model](1-stool-three-revised/model.glb) · [Turn](1-stool-three-revised/turn.glb) · [Film](1-stool-three-revised/film.mp4) | [Model](1-stool-blender-revised/model.glb) · [Turn](1-stool-blender-revised/turn.glb) · [Film](1-stool-blender-revised/film.mp4) |
| Sign | [Model](1-signal-riffglass-initial/model.glb) · [Turn](1-signal-riffglass-initial/turn.glb) · [Film](1-signal-riffglass-initial/film.mp4) | [Model](1-signal-three-initial/model.glb) · [Turn](1-signal-three-initial/turn.glb) · [Film](1-signal-three-initial/film.mp4) | [Model](1-signal-blender-initial/model.glb) · [Turn](1-signal-blender-initial/turn.glb) · [Film](1-signal-blender-initial/film.mp4) |
| Sign edit | [Model](1-signal-riffglass-revised/model.glb) · [Turn](1-signal-riffglass-revised/turn.glb) · [Film](1-signal-riffglass-revised/film.mp4) | [Model](1-signal-three-revised/model.glb) · [Turn](1-signal-three-revised/turn.glb) · [Film](1-signal-three-revised/film.mp4) | [Model](1-signal-blender-revised/model.glb) · [Turn](1-signal-blender-revised/turn.glb) · [Film](1-signal-blender-revised/film.mp4) |

## Measurements

| Corrected matrix | Riffglass | Three.js | Blender |
| --- | ---: | ---: | ---: |
| Initial deliveries, first block | 3/3 | 3/3 | 3/3 |
| Recolor deliveries, first block | 3/3 | 3/3 | 3/3 |
| Repeat deliveries passing checks | 6/6 | 6/6 | 6/6 |
| Bit-identical paired GLB exports on repeat | 6/6 | 6/6 | 4/6 |
| Bit-identical source frames, MP4 and decoded frames on repeat | 6/6 | 6/6 | 6/6 |
| Total rest GLB bytes, three initial designs | 26,120 | 41,780 | 36,356 |
| Total animated GLB bytes, three initial designs | 33,452 | 43,380 | 40,544 |
| Median cold process and two exports, ms | 1,650 | 479.5 | 10,093.5 |
| Median shared viewer and readback, ms | 3,321.5 | 3,488 | 3,778 |
| Median shared encode, ms | 1,034 | 1,364 | 1,032 |
| Median complete delivery and verification, ms | 8,112.5 | 7,400.5 | 16,618 |

Each timing median uses the twelve cases per tool across both blocks, including edits. These are process costs on a busy four-CPU-quota Linux host, pinned to one logical CPU. Cold exports include engine startup, and Riffglass also writes project and build metadata. A single Chromium session stayed open. Median components do not add to the total. File size depends on exporter choices including UVs, material grouping, nodes, lights and cameras. This small control cannot establish throughput or general compression rankings.

- Each float contains 732 triangles. Each bench and sign contains 36. All 72 GLBs had zero Khronos validator errors or warnings. The inspector checked closed surfaces, every part's exact sRGB base color, material parameters, bounds, positions and 48 poses per animated GLB. The maximum vertex trajectory error in Three.js was 0.000580 mm.
- The least occupied frame still covered 3.85% of the image. Minimum edge clearance was 6.11%. All 36 films decoded to 48 pictures at 24 fps, 320 × 180, with two seconds of 48 kHz silent stereo plus 256 decoded AAC padding samples per channel. The lowest frame SSIM was 0.996664 against the encoder input grid. That measures compression fidelity.
- Both Blender buoy repeats changed GLB bytes. [The archive test](../../../../test/portable-authoring-evidence.test.mjs) sorts the sphere's 528 index triples in each file, then verifies every byte matches, including normals, UVs and animation. The differing repeats are preserved for the [original](2-buoy-blender-initial/) and [recolored](2-buoy-blender-revised/) buoy.

## A second viewer changes the answer

The [Blender 4.3.2 readback](blender.json) accepted all 18 rest models. At all 48 frame starts, the six Riffglass clips and six Blender clips stayed within the 0.1 mm trajectory tolerance. **All six Three.js clips exceeded it.** The worst frames were all frame 45. Maximum error by design was 10.55 mm on the float, 14.72 mm on the bench and 16.99 mm on the sign.

The Three.js adapter stored five quaternion keys 90° apart. Blender's errors match normalized linear component interpolation at three quarters of a segment, about 0.902° ahead of the expected spherical interpolation. This concerns that interpolation path and sample spacing. The [controlled follow-up](blender-24hz.json) resampled each original track using Three.js at 49 times including the 2-second endpoint. Geometry stayed unchanged and the extra data cost 884 bytes per clip. **All six then passed both importers** with Blender error at most 0.000641 mm. The original films and scores are unchanged. Keep frame-rate sampling when delivering similar motion to Blender 4.3.

## Source and edit cost

Shared input lengths are identical across tools. Counts use `js-tiktoken` 1.0.21, `o200k_base`, UTF-8 and compact JSON.

| Design | Full input tokens | One-color patch tokens | Replacement input tokens | Generated Riffglass source tokens, original |
| --- | ---: | ---: | ---: | ---: |
| Float | 154 | 13 | 155 | 446 |
| Bench | 128 | 12 | 127 | 389 |
| Sign | 127 | 13 | 127 | 389 |
| Total | 409 | 38 | 409 | 1,224 |

The three explicit patches used 38 tokens instead of 409 for the revised design files. Each tool rebuilt from scratch. This says nothing about avoided model context, tool traffic or rendering time. The adapter lengths are 125 tokens for Riffglass, 415 for Three.js and 571 for Blender. Riffglass calls an existing **2,515-token** [plan compiler](../../../../src/model-plan.mjs) to emit editable source. The other adapters directly construct native objects. The shared host and checker measured 9,066 tokens, excluding libraries, tests and subsequent diagnostics. Individual hashes and byte counts are in [results.json](results.json).

## Audit trail and reproduction

The [protocol](../../../../benchmarks/authoring/portable/PROTOCOL.md) and inputs were frozen at `f592e3a`. The [first matrix](original.json) at `c68d3a0` retained all 36 observations including two failed Blender float edits. The original inspector hashed vertices in triangle traversal order and confused a face permutation with a geometry edit. [The corrected inspector](../../../../benchmarks/authoring/portable/inspect.mjs) hashes exact coordinates by triangle independently of visit order. Regression tests accept reordered triangles and reject a real 0.05 mm movement. No thresholds changed. [The full corrected rerun](results.json) used `2fb2c82`. The [second-viewer protocol](../../../../benchmarks/authoring/portable/BLENDER.md) was frozen separately at `cdf42ef` before Blender import.

Linux x64, AMD EPYC 7763, Node 24.22.3, Three.js 0.187.0, Playwright 1.65.1, Chromium 159.0.8154.6 with SwiftShader and 4× MSAA, Blender 4.3.2 and FFmpeg/ffprobe 7.1.5 with x264 and AAC. From a trusted checkout with dependencies installed, install the tokenizer separately. Use a free logical CPU number allowed by your host and a fresh output path.

```sh
prefix=$(mktemp -d)
npm install --prefix "$prefix" --ignore-scripts js-tiktoken@1.0.21
npx playwright install chromium
export LP_NUM_THREADS=1 OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1
cpu=4
bench=benchmarks/authoring/portable
proof=docs/release/agent-proof/portable
chrome=$(node --input-type=module -e "import { chromium } from 'playwright'; console.log(chromium.executablePath())")
taskset -c "$cpu" node --max-old-space-size=512 "$bench/run.mjs" \
  --out "$prefix/run" --tokenizer "$prefix" --chrome "$chrome"
taskset -c "$cpu" node "$bench/sheet.mjs" "$prefix/run" "$prefix/sheet.png"
taskset -c "$cpu" node "$bench/readback.mjs" "$proof" "$prefix/blender.json"
taskset -c "$cpu" node "$bench/readback.mjs" "$proof" "$prefix/baked.json" --bake
RIFFGLASS_PORTABLE_BLENDER=1 RIFFGLASS_PORTABLE_CHROME="$chrome" \
  taskset -c "$cpu" node --test --test-concurrency=1 test/portable-authoring*.test.mjs
```

The main runner returns nonzero for a repeat mismatch, even when all individual deliveries pass. The original Blender readback also returns nonzero for the six sparse clips. Both write their reports. Run commands individually to see each result. The readback commands use the checked-in first block. Point them at `"$prefix/run"` to inspect a local rerun. The follow-up report retains original hashes under `digests` and the resampled hash under `baked.sha256`.

The next comparison needs unseen designs, comparable reference materials, first attempts and repairs scored separately, and isolated execution for each tool. This harness runs fixed trusted adapters only. It does not accept arbitrary model-written programs.
