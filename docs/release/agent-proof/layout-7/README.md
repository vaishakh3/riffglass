# Count-first layouts with Qwen2.5 Coder 7B

**The frozen checker passed 1 of 18 trials on the first attempt. That one pass depended on floating-point rounding.** None of the 17 retries produced another delivery. The accepted model and film are valid files, but the sign misses a requested design feature.

[Every prompt, answer and check](results.json) · [Visibility replay](visibility.json) · [Registered protocol](https://github.com/vaishakh3/riffglass/blob/3f5c7d5be7d80dfbb5dcaa6868589647272a83dd/docs/release/agent-proof/README.md#count-and-proportion-protocol)

## What passed

| [Wayfinding sign · six views](signal.png) | [Turntable · frames 0, 12, 24, 36 and 46](signal-turn.png) |
| --- | --- |
| ![An orange cube attached halfway up a silver post on a navy base](signal.png) | ![The cube disappears partly behind the post during the rotation](signal-turn.png) |

[Source](signal.rg) · [GLB](signal.glb) · [Two-second MP4](signal.mp4) · `signal`, proportions, seed 83, attempt 1

The brief asks for a board **high on the post**. The answer places an orange cube against the right face of the post, centered halfway up. The [checker](https://github.com/vaishakh3/riffglass/blob/3f5c7d5be7d80dfbb5dcaa6868589647272a83dd/benchmarks/authoring/judge.mjs#L96) requires the board center to be strictly higher. The measured values are `0.9000000000000001` m for the board and `0.9` m for the post. That single floating-point step passed.

[Reopening the GLB in Three.js](../../../../test/layout-seven.test.mjs) reverses the tiny difference. The indexed vertices give center heights of 0.899999976 m and 0.900000021 m respectively. The post touches the base and the cube touches the post. The three boxes form a connected prop, but the cube still sits at mid-height. This is an unblinded review. A future checker should require a meaningful height difference relative to the post length. We retain the original score.

The exported GLB has 36 triangles and zero validator errors or warnings. Decoding all 48 H.264 frames at 320 × 180 and 24 fps reproduced the reported mean SSIM of 0.998966 against the render. The 48 kHz stereo track is silent. The comparison covered 96,000 samples per channel.

## Results by size instruction

Qwen2.5-Coder-7B-Instruct (Q4_K_M) picked exact integer dimensions or named proportions, using the same three development briefs and seeds 17, 43 and 83. Each size instruction had nine trials. The two arms alternated which ran first for each brief and seed. The two prompts differ in length and choice of sizes. There was no live vision or human repair.

| First attempt → final | Compiled | Scene | Asset | Motion | Complete | Unchanged retries |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Dimensions | 9 → 9 | 9 → 9 | 0 → 0 | 8 → 8 | 0 → 0 | 3/9 |
| Proportions | 9 → 9 | 9 → 9 | 1 → 1 | 9 → 9 | 1 → 1 | 3/8 |

All 35 answers used three single pieces. None used `pair`. Of 34 failed attempts, 32 missed the asset requirements alone. Two missed both asset and motion requirements. The [inspection replay](https://github.com/vaishakh3/riffglass/blob/3f5c7d5be7d80dfbb5dcaa6868589647272a83dd/benchmarks/authoring/inspect-pilot.mjs) matched all 35 source hashes and all 175 sampled images. Front-view rays found all 27 final parts per instruction, as did the six model views together. In the film samples, rays missed one part with dimensions and two with proportions.

| Float · dimensions 17 | Float · proportions 43 | Bench · proportions 17 |
| --- | --- | --- |
| ![The same teal float at five distinct angles](float-static.png) | ![An ivory cylinder covers the red ball](float-hidden.png) | ![The two bench legs run together as a solid block](bench.png) |

All six final floats omitted the ivory tab. The first example looks stationary at the five sampled angles. In the second, the sphere and the ivory cylinder share a center. The final bench supports overlap by 10–16 cm across the six trials. Five final signs failed the order or offset checks.

## Work and timing

| Sizes | Calls | Input + output tokens | Median tokens per trial | Median elapsed per trial | Inference elapsed | Inference CPU |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Dimensions | 18 | 10,140 + 1,368 | 1,279 | 221.25 s | 2,151.04 s | 3,715.44 s |
| Proportions | 17 | 11,834 + 1,125 | 1,527 | 261.11 s | 2,344.70 s | 4,032.74 s |

Trial medians include retries and checks. The run took 4,619.62 s, including 28.13 s for startup and model loading. The [1.5B run](../layout-15.json) and this run used the same briefs, grammars, sampling limits and two CPU threads. They ran sequentially on a shared host. Dividing total process CPU seconds by elapsed inference seconds gives 0.69 CPUs on average for 1.5B and 1.72 for 7B. Load varied, so these times do not establish a model speed advantage. Repeated turns on three familiar objects cannot establish general success rates.

## Recheck without inference

The recorded revision `e106fe5` has the same tree (`66089226134e92d1cdda975c5af40efdf2631b6c`) as [3f5c7d5](https://github.com/vaishakh3/riffglass/blob/3f5c7d5be7d80dfbb5dcaa6868589647272a83dd/benchmarks/authoring/pilot.mjs). Use the [pilot setup](https://github.com/vaishakh3/riffglass/blob/3f5c7d5be7d80dfbb5dcaa6868589647272a83dd/docs/release/agent-proof/README.md#running-the-pilot-locally) and `--layout` for a new model run. For the saved results, run these commands from a checkout containing this report with dependencies installed and FFprobe on PATH.

```sh
d=docs/release/agent-proof/layout-7
node benchmarks/authoring/summarize.mjs "$d/results.json"
node benchmarks/authoring/inspect-pilot.mjs "$d/results.json"
RIFFGLASS_MEDIA_TEST=1 node --test test/layout-seven.test.mjs
```
