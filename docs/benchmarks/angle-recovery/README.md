# Finding the other side of a detail

The radio’s rear port filled nearly a quarter of the frame by its projected rectangle. From the front, the body hid every ray to the port. The camera changed its start from 18° to −162° and kept the −36° sweep. In the least visible frame 378 of 515 probes reached the port, with the socket in front of the other 137.

| Saved | Proposed |
| --- | --- |
| ![Radio body concealing the rear port in all eight frames](front-of-port-before.png) | ![Camera moving around the dark socket and rear port](front-of-port-after.png) |

[Use the JavaScript API](../../javascript-api.md#reveal-a-hidden-detail) · [Predictions and decision rule](../../../benchmarks/angle-recovery/PROTOCOL.md) · [Complete first run](report.json.gz)

## What changed

The first run confirmed **four recoveries and three refusals**. A trial is one start angle including the saved angle. The minimum hit count and the lowest fraction can occur on different frames. Hits count first intersections on a 65 × 37 grid, transposed in portrait, against the exact named part.

| Detail | Start → proposal | Eligible / trials | Minimum hits | Median hits | Lowest fraction after |
| --- | --- | ---: | ---: | ---: | ---: |
| Dial from behind | 162° → −18° | 5 / 12 | 0 → 525 | 0 → 531 | 536/560 |
| Port from the front | 18° → −162° | 3 / 12 | 0 → 378 | 0 → 392 | 378/515 |
| Second copy of a key | 198° → 18° | 5 / 12 | 0 → 625 | 0 → 640.5 | 100% |
| Two studs with one key | −18° → −168° | 5 / 12 | 0 → 324 | 0 → 335.5 | 100% |
| Same studs, 30° limit | −18° unchanged | 0 / 3 | 0 | 0 | 0% |
| Enclosed token | −18° unchanged | 0 / 12 | 0 | 0 | 0% |
| Dial already clear | −18° unchanged | 0 / 1 | 525 | 531 | 536/560 |

Trials start at −30°, +30° relative to the saved view, then step outward to the caller’s limit. The first legal half turn is enough. Among eligible trials choose the highest minimum hits, then highest minimum fraction, highest median, smallest change, then the earliest trial. A refusal returns no edit. It leaves other possible angles, elevations and lenses unexplored.

| Saved | Proposed |
| --- | --- |
| ![Back panel instead of dial](back-of-dial-before.png) | ![Front dial with pointer across eight frames](back-of-dial-after.png) |
| ![Shell of a pair of keys](second-key-before.png) | ![Second gold key](second-key-after.png) |
| ![Yellow-green shield in front of both studs](twin-studs-before.png) | ![Thin bright rims barely distinguish the two studs against green](twin-studs-after.png) |

**Visibility has limits.** The two studs and shield share a paint color. The recovered angle reveals the faces, but the matching green makes the shapes hard to read except at their lit edges. The score cannot demonstrate legibility or artistic preference.

## Do the revealed edges stand out?

The recovered studs had no occlusion on the 65 × 37 grid. In the actual pictures, **2,211 of 4,280** neighboring pixel pairs across their outlines had almost the same color. The other three details had zero such pairs across 10,182 boundaries.

| Recovered detail | Resolution | Median ΔE_OK | Near-equal pairs | Frames with at least half near-equal |
| --- | ---: | ---: | ---: | ---: |
| Dial | 144 × 256 | 0.4031 | 0 / 4,192 | 0 / 8 |
| Rear port | 240 × 192 | 0.3089 | 0 / 3,132 | 0 / 8 |
| Second key | 144 × 192 | 0.3791 | 0 / 2,858 | 0 / 8 |
| Twin studs | 240 × 240 | 0 | 2,211 / 4,280 | 5 / 8 |

The median takes the middle of each frame’s distribution first, then the middle across eight frames. Pair counts pool all frames. The near-equal bin uses an unrounded OKLab distance below 0.02. All 32 saved frames had zero visible part pixels and null contrast summaries. All 32 recovered frames had measurable boundaries. The predeclared expectation for the studs was at least four such frames out of eight. We had already seen the pictures. This checks a symptom in familiar shots. Only a viewer can say whether the details are clear enough.

All eight inspection sheets and 64 frame PNGs matched the first study byte for byte. The independent framing checks, camera poses and source hashes matched too. To reproduce, use [afd0b76](https://github.com/vaishakh3/riffglass/commit/afd0b7696f0eda399dd422110b27c9af366e398e) and the [measurement procedure](../../../benchmarks/angle-recovery/CONTRAST.md). The original angle search is never repeated.

[Use the diagnostic](../../inspection.md#check-the-visible-edge) · [Frozen plan](contrast-plan.json) · [All 64 readings](contrast.json)

## Verification

The [independent checker](../../../benchmarks/angle-recovery/geometry.mjs) projected every face vertex and depth-tested triangles at the grid centers. It agreed with the ray counts, blockers, rectangles and flags for **64 trials × 8 frames**. Each fitted orbit kept its signed sweep, elevation, motion timing, lighting, actor pose, camera clearance and at least 12% inset. The camera refits its radius and lens for each arc.

The [runner](../../../benchmarks/angle-recovery/run.mjs) reopened each result separately. Each recovery changed one literal, matched both preview sheets and changed all eight detail pictures. All 28 surrounding pictures, all refused pictures and both model GLB layouts on every case matched byte for byte. The saved project directories retained their original hashes. These are frame starts on four purpose-built opaque props. No continuous-motion, GPU, inference or general editing claim follows.

Reproduce with the engine in a fresh checkout of [41c9a05](https://github.com/vaishakh3/riffglass/commit/41c9a0507a828b0bbc68dd93af20dc8cba61ec3b) with Node 24.22.3 and locked dependencies. Use a new directory outside the checkout. Its `media` directory includes every saved and proposed PNG. The compressed report contains all measured values and image hashes.

```sh
run=$(mktemp -d)
gzip -dc docs/benchmarks/angle-recovery/report.json.gz > "$run/published.json"
git clone --quiet --no-checkout . "$run/engine"
(cd "$run/engine" && git checkout --quiet 41c9a0507a828b0bbc68dd93af20dc8cba61ec3b &&
  npm ci --ignore-scripts && node benchmarks/angle-recovery/run.mjs "$run/first")
cmp "$run/published.json" "$run/first/report.json"
```

The uncompressed SHA-256 is `1af6ff53a1b2ef1100cd4b09b4b586a12fb3942d2999e494e0033fa5d03a96f7`. All [frozen fixtures](../../../benchmarks/angle-recovery/INPUTS.sha256), the geometry implementation and the inspection routines retained their original hashes. The API and control preview entry points changed to expose the search. Both sets of hashes appear in the report.
