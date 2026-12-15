# How much did floating-point precision matter?

One recorded delivery depended on a single floating-point step. In the [7B proportions run](../layout-7/README.md#what-passed), the wayfinding sign passed the frozen checker at seed 83. The post center was **0.9 m** high. The orange board center was **0.9000000000000001 m** high. The difference of 1.11 × 10⁻¹⁶ m satisfied a strict greater-than test.

![The orange board meets the side of the post halfway up](../layout-7/signal.png)

The [indexed GLB check](../../../../test/layout-seven.test.mjs) independently found that the sign of this tiny difference reversed after export. A viewer sees a board halfway up the post. The recorded result remains **1/9 deliveries** in that arm. **0/9** met the additional numerical margins described below. This retrospective audit changes no original answers, checks or scores.

## Final attempts by report and mode

Each row is a separate run and mode. The geometry column shows how many final attempts have usable measurements out of all scheduled cases in that row. The next columns show counts. A dash means there was no geometry to recheck. The fixed reference used the deterministic draft from the original words without model inference.

| Report | Mode | Geometry | Recorded asset passes | Asset passes with margins | Recorded deliveries | Deliveries meeting margins |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| [First pilot](../pilot-1.json) | Direct | 0/9 | 0 | — | 0 | — |
| First pilot | Plan | 9/9 | 1 | 1 | 0 | 0 |
| [Placement](../placement.json) | Absolute | 8/9 | 0 | 0 | 0 | 0 |
| Placement | Relative | 7/9 | 0 | 0 | 0 | 0 |
| [Layout 1.5B](../layout-15.json) | Dimensions | 9/9 | 0 | 0 | 0 | 0 |
| Layout 1.5B | Proportions | 9/9 | 0 | 0 | 0 | 0 |
| [Layout 7B](../layout-7/results.json) | Dimensions | 9/9 | 0 | 0 | 0 | 0 |
| Layout 7B | Proportions | 9/9 | 1 | 0 | 1 | 0 |
| [Fixed pilot](../fixed/pilot.json) | Reference | 3/3 | 3 | 3 | 3 | 3 |

The first pilot’s direct arm had six source failures and three compile failures on final attempts. Placement lacked geometry for one absolute generation that reached its budget and two relative source failures. All available strict asset decisions reproduced without error. The first pilot’s plan arm had a valid asset whose turntable lacked distinct images. Passing the geometry rules alone never promotes a delivery.

The [numeric report](margins.json) keeps all attempts, first attempts and final attempts separate. A single attempt can be both first and final. Three other comparisons in the 7B run were sensitive to rounding. The board was wider than the post by 1.11 × 10⁻¹⁶ m in both dimensions attempts for sign seed 17, and by 2.78 × 10⁻¹⁷ m in the first proportions attempt for sign seed 17. All three already failed the asset check.

## Recheck the measurements

The [offline checker](../../../../benchmarks/authoring/tolerance.mjs) reads the saved part centers, sizes, shape and color labels, triangle count and overall bounds. It verifies each axis of the bounds against the union of the reported part extents within 10⁻⁷ m. It assigns each requested role to the first unused matching shape and color, as in the [frozen judge](../../../../benchmarks/authoring/judge.mjs). It independently repeats the original size, count, height and placement comparisons on these values.

The second check keeps all original requirements and adds the following margins.

- A center described as higher, lower, left or right must differ by at least **1 mm**, allowing 10⁻⁷ m for arithmetic error. This rule also applies to the gap between the facing support edges and to the larger absolute X or Z offset of the float’s tab.
- A claim that one dimension exceeds another needs a difference **greater than 10⁻⁷ m**. The original overall height interval retains its 10⁻⁷ m slack.

These thresholds were chosen after observing the issue. They screen out numerical ties. A 1 mm shift can still fall far short of a brief asking for a board high on a post. This check trusts the recorded measurements and shape labels. It runs no model, compiles no answers and makes no new visual or delivery judgments.

From a checkout, use Node.js 22 or later. The default invocation reads the five reports above, with SHA-256 digests. For another completed pilot, pass its saved JSON explicitly.

```sh
node benchmarks/authoring/tolerance.mjs > /tmp/margins.json
node --test test/authoring-tolerance.test.mjs
node benchmarks/authoring/tolerance.mjs docs/release/agent-proof/fixed/pilot.json
```

The checker accepts `riffglass.pilot/1` and completed `riffglass.study/1` pilot schedules with the same brief contract. Missing measurements before evaluation appear under `unavailable` by stage. Malformed data, missing files and strict replay disagreements produce explicit errors and a nonzero exit. A small positive margin appears under `findings` even if another requirement already ruled out the asset.
