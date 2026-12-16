# Moving shadows in two games

**Keep the original WebGL renderer.** Updating a smaller area of the sun map preserved every tested pixel and reduced the work submitted. On a moving Zephyr view it raised median completed frame time by 13.7%. Both moving scenes also took at least twice as long to submit on the point estimates. This comparison covers two Riffglass revisions in software. For the separate Three.js comparison, see [matched scenes](../stages.md).

## What we tried

When a rigid caster moves under a fixed sun, only its previous and new footprints can change depth. The [candidate](candidate.patch.gz) clears their union and redraws every caster touching that rectangle. The usual pass handles broader changes. The test uses [Zephyr](../../examples/zephyr/README.md) and [Aphelion](../../examples/aphelion/README.md) gameplay poses. It excludes simulation and HUD drawing.

| Whole route | RGBA8 matches | Distinct pictures | Shadow draw calls | Shadow triangles |
| --- | ---: | ---: | ---: | ---: |
| [Zephyr](Zephyr-pixels.json.gz) | 224/224 | 224 | −22.7% | −26.1% |
| [Aphelion](Aphelion-pixels.json.gz) | 252/252 | 158 | −29.2% | −8.6% |

The initial pose is excluded. Each game used the same packed assets, transforms, lights and camera in both engines. The full-route comparison is untimed. Two attempts to prepare the Zephyr fixture omitted the workshop modules and then the lockfile. Both stopped before rendering any frames. The final archive included both. Smoke runs were separate from the scored sessions.

## Cost of a completed picture

At 640 × 360 on Chromium 159.0.8154.6 and ANGLE SwiftShader, 4× MSAA was active. Every timing ran through a full RGBA8 `readPixels`. Hashing was outside the timer. We measured 32 poses beginning at tick 50 in Zephyr and tick 36 in Aphelion, plus a second run holding each starting pose. Each mode used five new browser sessions, four runs per session and eight warm-up frames per run. All measured pixels matched across engines, including 32 distinct moving pictures in Zephyr and 28 in Aphelion. No measured submission rounded to zero.

| Workload | Median ms, original → patch | Median ratio [95% interval] | p95 ratio [95% interval] | Median submit ratio |
| --- | ---: | ---: | ---: | ---: |
| [Zephyr moving](Zephyr-motion.json.gz) | 1,310.9 → 1,490.7 | 1.137 [1.017, 1.275] | 1.047 [0.634, 1.402] | 2.843 |
| [Zephyr held](Zephyr-still.json.gz) | 1,398.4 → 1,401.0 | 1.002 [0.946, 1.051] | 0.906 [0.752, 1.091] | 0.978 |
| [Aphelion moving](Aphelion-motion.json.gz) | 7,420.0 → 7,134.1 | 0.961 [0.879, 1.030] | 1.091 [0.986, 1.214] | 2.108 |
| [Aphelion held](Aphelion-still.json.gz) | 5,299.9 → 5,081.6 | 0.959 [0.791, 1.162] | 0.862 [0.686, 1.059] | 0.925 |

Each ratio divides the patch by the original. Below 1 is faster. We took nearest-rank quantiles within each run, then geometric means across the pairs and sessions. [Paired resampling](../../../benchmarks/paired-samples.mjs) draws whole browser sessions 10,000 times. The intervals for most comparisons span 1. The five sessions provide limited precision.

The runs used Node 24.22.3 on a shared AMD EPYC 7763 host with a four-core CPU quota. The timed renderer was pinned to three logical CPUs. Other tasks shared the machine. Submission and readback can both include stalls in the software adapter. The median change in moving Zephyr submission was about 1.81 ms. That alone cannot explain the change through readback. Profile on a physical GPU before revisiting the optimization.

| Built HTML | Original bytes | Patch bytes | Original gzip −9 | Patch gzip −9 |
| --- | ---: | ---: | ---: | ---: |
| Zephyr | 2,112,352 | 2,115,378 | 1,074,636 | 1,075,672 |
| Aphelion | 3,798,900 | 3,801,926 | 2,277,472 | 2,278,504 |

## Recheck

The [summary](summary.json) records all six uncompressed hashes, renderer and helper identities, work counts, per-session ratios, submission and completion quantiles. Run these commands from the repository root to verify the data offline.

```sh
set -eu
in=docs/benchmarks/game-shadows
out=$(mktemp -d)
for file in "$in"/*.json.gz
do
  gzip -dc "$file" > "$out/$(basename "$file" .gz)"
done
node benchmarks/game-shadows-report.mjs "$out" "$out/checked.json"
cmp "$out/checked.json" "$in/summary.json"
```

To remeasure, use [e8c36fc](https://github.com/vaishakh3/riffglass/commit/e8c36fc8148f3f4c90a4bba0bae72540bf00e065) for both engines. In a separate checkout of that revision apply the archived patch with `gzip -dc "$PATCH" | git apply --whitespace=error`, keeping `OLD` pointed at an unpatched checkout. The patch SHA-256 before compression is `32ce6040738cbefd775e53e2d2f4a0a8f4d8b1562f9e140421eaac957cd3ce81`. Follow the [original protocol](../../../benchmarks/game-shadows.md). Its renderer hashes cover the JavaScript function source that the browser received.

For the HTML sizes, run `node docs/examples/zephyr/create.mjs Zephyr` then build the Zephyr and Aphelion games with `node bin/riffglass.mjs build` and their respective `--project` directories. Count the bytes of each file in `build/play` and its `gzip -9nc` output. The archived timing runs used only the renderer portion of the patch. The visibility test is included for inspection. The experiment does not cover every host state, including a caller scissor smaller than the shadow map.
