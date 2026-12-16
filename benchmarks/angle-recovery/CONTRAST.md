# When a visible part shares its neighbor’s color

The [original camera test](../../docs/benchmarks/angle-recovery/) found four
angles that exposed previously hidden details. The published pictures already
show a concern. The two studs and their backing share the same green paint.
Here we test a new edge measurement on those known views. This is a
prospective measurement of a known example, with no unseen control group.

## Prediction and scope

Before collecting any contrast data, predict that **at least four of the
eight recovered twin-stud frames** will have at least half their measured
edge pairs below ΔE_OK 0.02. Apply that same count to the other three
recoveries and publish each result. Use exact integer counts for both
comparisons. A missed prediction leaves a verified measurement valid.

Use every recovery from the first run at `41c9a0507a828b0bbc68dd93af20dc8cba61ec3b`.
Keep the saved and proposed versions of each. The three refusals had no
recovered view to pair with a saved one. Never search, rank, recolor or
change any shot in this follow-up.

| Case | Exact part of product | Tile | Saved start | Proposal |
| --- | --- | --- | ---: | ---: |
| Back of dial | dial | 144 × 256 | 162° | −18° |
| Front of port | port | 240 × 192 | 18° | −162° |
| Second key | copy2/key | 144 × 192 | 198° | 18° |
| Twin studs | pair/stud | 240 × 240 | −18° | −168° |

## Freeze and run

Use a clean checkout of the contrast runner revision with Node 24.22.3
and locked dependencies. Keep the new run directory outside the checkout.
Record the printed plan digest before starting the measurement.

```sh
node --test test/part-contrast.test.mjs test/angle-contrast.test.mjs
out=$(mktemp -d)/contrast
node benchmarks/angle-recovery/contrast.mjs freeze "$(git rev-parse HEAD)" "$out"
node benchmarks/angle-recovery/contrast.mjs measure "$out"
```

The freeze checks the SHA-256 of the [decompressed original report](../../docs/benchmarks/angle-recovery/report.json.gz)
against `1af6ff53a1b2ef1100cd4b09b4b586a12fb3942d2999e494e0033fa5d03a96f7`.
Recreate the original source with the frozen cases module. Splice only the
recorded angle literal at its recorded offset to reconstruct the proposal.
Require both source hashes, the saved project snapshot and both published
sheet hashes to match. Freeze the resulting eight project snapshots,
runtime information, source tree digest, package files, protocol, runner
and tests in `plan.json`. Recompute and compare that file before inspection.

Keep the first execution, including exceptions, interruptions and
disagreements. Each side gets a separate ordinary project under `run/`.
Verify the files before and after inspection. A new `run/` is required
and each completed side is written immediately. The compact
`run/report.json` includes every sample, errors and the plan digest.
Retain the printed report digest with the run.

## Checks on 64 frame starts

For each side use Film frames 2–9 inclusive, the detail shot at 8 fps.
Inspect all eight frames together in layout quality, with subject product,
the named part and margin 0.12. Independently call the framing API on
detail with 0.05 m clearance. Require the complete archived framing result
to match at its original JSON precision, including grid, flags, bounds,
blockers and counts. Compare the inspection flags and subject to those
records. Require matching SHA-256 for every standalone frame PNG and
every sheet, and compare each decoded tile with its frame, excluding labels.

Expect all 32 saved frames to have zero visible grid hits and zero visible
mask pixels. An empty mask correctly yields zero pairs and null differences.
Expect all 32 proposed frames to have visible hits, visible pixels and
measurable edges. The grid samples rays sparsely and the mask samples tile
pixels, so counts need only agree on presence. Check both outcomes per frame.
Require inset masks, opaque edges and eight records per side. Flag any
mismatch, unsupported result, invalid measurement or missing record. Keep
the actual measurements and continue independent checks.

## Reading the numbers

Use [partContrast](../../src/part-contrast.mjs) on the displayed 8-bit sRGB
tile and its visible mask. Count every shared horizontal or vertical side
between target and other pixels once. A side against an occluder counts.
An edge beyond the image contributes nothing. Report pairs with a
non-opaque endpoint separately and exclude them from color statistics.

For each tile report nearest-rank p10 and p90 and the median for Euclidean
OKLab distance, absolute lightness change, absolute chroma change and
distance in the a,b plane, which includes hue differences. Lightness runs
from 0 to 1. Count pairs below 0.02 before rounding to six decimals.
The cutoff borrows the scale of [CSS Color 4 gamut mapping](https://www.w3.org/TR/css-color-4/).
It carries no readability or artistic quality judgment.

Summarize each side separately. Give each measured frame equal weight when
taking the median of its reported medians and the median of its near-equal
fraction. Average the two central values for even counts. Also divide the
sum of near-equal pair counts by the sum of measured pairs, which gives
longer boundaries more weight. Report null for empty denominators and
leave the prediction unscored without eight verified measured frames. Rims, shading,
antialiasing and resolution can all shift these distributions. The frames
are correlated views of four fixed examples. They cannot establish how
well people recognize a detail or generalize to other shots.
