# Can an English instruction move a named part?

The first reader resolved **9/14** requested relations. It made **zero wrong selections** and declined **10/10** instructions requiring a refusal. It missed the [target](../../../../benchmarks/authoring/placement/english.md) of 12 exact matches. [All 24 inputs](../../../../benchmarks/authoring/placement/english.json) came from an independent author working with a train and a dispenser. The input digest was fixed before implementation. The reader and development tests were committed at [185a973](https://github.com/vaishakh3/riffglass/tree/185a973a8d373e085cce895e38c9bd046ce0c592) before the implementing agent read them.

| First attempt | Train | Dispenser | Total |
| --- | ---: | ---: | ---: |
| Correct child, support and face | 5/7 | 4/7 | 9/14 |
| Required refusals | 5/5 | 5/5 | 10/10 |
| Geometrically eligible when entered directly | 4/7 | 3/7 | 7/14 |
| English previews matching an eligible typed move | 3/4 | 2/3 | 5/7 |

The existing literal control reader proposed zero edits. In the [first report](english-first.json), the placement reader missed “over to”, “I’d like”, a question with the part as its subject, “around to” and “directly”. Two were eligible moves. No preview changed a file. The runner confirmed identical patches, measurements, fingerprints and four-view pictures for all five matching proposals, and matching refusals on the four other correct interpretations.

**Reading a request and safely applying it are different tasks.** Entering the intended request directly left seven moves ineligible. Six would cause `fitSize` to rescale pieces and one would make a new contact. The reader never applied a change. These are scripted checks of an offline grammar. They provide no model or human success rate.

To reproduce the first scores, use the reader revision above with the original [runner](../../../../benchmarks/authoring/placement/english.mjs) and input file. Run `node benchmarks/authoring/placement/english.mjs RUN_FOLDER` with a fresh output path. The first result exits 1 because it missed the target. Compare `RUN_FOLDER/english.json` against the first report and inspect the paired sheets.

## What changed on three other models

The [revised reader](https://github.com/vaishakh3/riffglass/tree/047c962e7f5397851b4f478c14795f19f359e3b2) resolved 14/14 on the [familiar examples](english-reviewed.json), including all seven eligible moves. All ten required refusals held. Those five fixes were informed by the original results.

On [36 new instructions](../../../../benchmarks/authoring/placement/transfer.json), it got **17/21**, up from **14/21** with the original reader. The [target](../../../../benchmarks/authoring/placement/english.md#transfer-to-three-other-models) was 18. Both versions refused 15/15 unsuitable requests, selected zero wrong moves and left all 36 projects unchanged. The literal reader still proposed nothing.

| Model | [First reader](transfer-first.json) | [Revised reader](transfer-reviewed.json) | Directly eligible | Matching pictures, first → revised |
| --- | ---: | ---: | ---: | ---: |
| Lamp | 5/7 | 6/7 | 1/7 | 1 → 1 |
| Camera | 5/7 | 6/7 | 2/7 | 2 → 2 |
| Panel | 4/7 | 5/7 | 4/7 | 2 → 3 |
| Total | 14/21 | 17/21 | 7/21 | 5 → 6 |

A different writer prepared this second set. The reader was committed before the implementer saw the new wording. Three gains and no losses came from recognizing “I’d like”, “Could the grip go” and “Let’s put”. Misses were `lamp-12`, `camera-09`, `panel-06` and `panel-11`. Only `panel-06`, “Slide silver_box to the right of the turquoise cylinder”, passed the direct geometry check.

Eleven direct requests changed part dimensions under `fitSize`. Two other drafts could not prove external contact, and one raised an overlap or clearance warning. **All 17 exact readings reproduced the complete typed response**, including 11 geometry refusals and six pairs of before and after sheets. In `camera-06` the two lenses line up perfectly from the front. The right view reveals the new stack.

| Before | After |
| --- | --- |
| ![Camera with a lens on each side of the purple body](lenses-before.png) | ![The rear lens now sits ahead of the front one](lenses-after.png) |

To reproduce, install the same dependencies on Node 24.22.3 at each reader revision. Copy the same [runner](../../../../benchmarks/authoring/placement/english.mjs) and `transfer.json` from the results revision to `benchmarks/authoring/placement/` in both. Use a fresh output folder for each. Both transfer runs and their [comparison](../../../../benchmarks/authoring/placement/compare.mjs) exit 1 on the missed target.

```sh
node benchmarks/authoring/placement/english.mjs RUN_FOLDER --transfer
node benchmarks/authoring/placement/compare.mjs FIRST/english.json REVISED/english.json
```

We replayed the first 24 runs with the updated harness in a clean copy of the first implementation. The original report matched byte for byte.

## Rechecking the four misses

After both reports were saved, the reader added “slide”, “bring … out in front of”, “just” before common move verbs and “can we get”. It then matched [21/21 known relations](transfer-development.json), every eligible preview and all 15 required refusals. The original 24 examples kept the same correct results as the reviewed version. This is a development check on exposed instructions. The next [test of fitted parts](../../../../benchmarks/authoring/placement/rigid.md) addresses the geometry refusals separately.
