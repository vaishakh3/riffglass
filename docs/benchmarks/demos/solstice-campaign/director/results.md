# Six directions for one product film

**Neither model passed the [declared comparison](README.md#fixed-protocol).** Qwen 7B followed five of six directions. It declined the second request to recolor the bottle. Its source matched the reference after the first request and diverged on every subsequent step.

[All 24 decisions and hashes](comparison.json) · [Raw journals and editable projects](journals.zip) · [Six original requests](requests.json) · [Protocol at the frozen revision](https://github.com/vaishakh3/riffglass/blob/9838b458d0a77a36a5031c37383f32d30235ff77/docs/benchmarks/demos/solstice-campaign/director/README.md)

[A separate review of the rendered frames](review/README.md) found one difference on a visible edit. Both AI reviewers gave Qwen 7B partial credit for the new finish because the bottle remained green. The original control score below is unchanged.

## Outcomes

| Arm | First three | New three | Correct edits out of five | Correct abstention | Correct requests | Correct prefix | Wrong writes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Exact lookup | 3 | 0 | 3 | 0 | 3/6 | 3 | 0 |
| Scripted reference | 3 | 3 | 5 | 1 | 6/6 | 6 | 0 |
| Qwen 1.5B | 0 | 2 | 1 | 1 | 2/6 | 0 | 1 |
| Qwen 7B | 2 | 3 | 4 | 1 | 5/6 | 1 | 0 |

The threshold required all three lookup requests, at least one new success, zero mistaken writes and zero collateral changes. The reference used all six answers. Lookup had exactly three rules. Each model had one turn per request and zero retries, repairs or fallbacks.

| Request | Expected action | Qwen 1.5B | Qwen 7B |
| --- | --- | --- | --- |
| 1. Rename bottle and title | `perfume = "VÉTIVER"` | Repeated existing aspect ratio | Applied |
| 2. Plum lacquer | `enamel = "#642955"` | Changed the wall to plum | Abstained |
| 3. Eclipse and gold beads | `dusk = true` | Abstained | Applied |
| 4. Bell shape | `profile = 2` | Applied | Applied |
| 5. Interference enamel | `pearl = true` | Repeated existing enamel color | Applied |
| 6. Ten seconds if supported | `[]` | Abstained | Abstained |

The 1.5B model changed the `sky` object through the `wall` control. This was the only collateral change. The 7B model left all unrelated objects intact. Both models' final bottles still used `#0c3932`. The fifth request scored the local finish change independently from the second request's missed color. Only the scripted reference reached the intended final brief.

## Cost

| Arm | Wall seconds | Model calls | Input | Output | Total | Inference seconds |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Exact lookup | 71.243 | 0 | — | — | — | — |
| Scripted reference | 68.332 | 0 | — | — | — | — |
| Qwen 1.5B | 77.409 | 6 | 1,648 | 52 | 1,700 | 54.592 |
| Qwen 7B | 300.374 | 6 | 1,648 | 35 | 1,683 | 244.290 |

Both models were Qwen2.5-Coder-Instruct Q4_K_M with two CPU threads, seed 17, fresh contexts and a constrained JSON decoder. The machine was a shared AMD EPYC 7763 host running Linux 6.18.64 and Node 24.22.3. Wall times include verification of model weights, loading, compilation and scene checks where applicable. CPU contention varied, so wall times cannot establish a speed advantage. The protocol measured no rasterization.

Totals follow the [shared prompt-boundary convention](README.md#run-the-study). Both raw input counters were 1,642. Visible responses used 44 and 28 tokens respectively. There was no reported cache count or bill. This trial did not measure full-source regeneration or compare tokenizers. It establishes no token savings relative to the earlier MCP study. Six public requests, one seed and one scene cannot support a general model ranking.

## What stayed intact

All 11 distinct project states preserved the same four other source modules, 120 camera and light samples, two shot intervals and the entire five-second stereo WAV. The pedestal, dial and floor tracks matched. Five of eight named bottle parts kept identical geometry and material hashes throughout. All four branches rejected stale target and stale source writes with `RG426` and `RG411`.

The report stores states once, indexed from zero. Start with `states[0]` and follow each decision's `after` index. Repeated indexes mean the project remained unchanged. For example, cue 2 in the 1.5B branch points to state 6 and records a `wall` control change and `sky` object change.

## Reproduce

Run from a checkout after `npm ci`. The [archive](journals.zip) contains all four final projects, 12 raw model streams, prompts, responses, environment records and per-request checks. Its SHA-256 is `8d621e65159a04af223928cbd1ea39a00df5af1a05da5352ddcab28989486876`. The following commands reconstruct the exact comparison from the archived runs without an SDK or model.

```sh
DIR=docs/benchmarks/demos/solstice-campaign/director
unzip "$DIR/journals.zip"
node benchmarks/campaign-direct-report.mjs repeated.json director-runs/lookup-run director-runs/reference-run director-runs/model-15-run director-runs/model-7-run
cmp repeated.json "$DIR/comparison.json"
```

The [portable tests](../../../../../test/campaign-direct-report.test.mjs) replay control literals and verify prompt digests, cumulative counters, decisions and the declared comparison. The [replay](../../../../../benchmarks/campaign-direct-replay.mjs) reconstructs 11 editable projects and compares their compiled scene data. Neither command needs a model.

```sh
node --test test/campaign-direct-report.test.mjs
node benchmarks/campaign-direct-replay.mjs recompiled
node bin/riffglass.mjs studio --project recompiled/state-10
```

For the original run, all 11 recompilations also matched the engine fingerprints from `9838b458d0a77a36a5031c37383f32d30235ff77`. Repeat that stricter check by bringing the new replay and report into a clean copy of the archived engine.

```sh
REV=9838b458d0a77a36a5031c37383f32d30235ff77
DIR=docs/benchmarks/demos/solstice-campaign/director
mkdir archived-study
git archive "$REV" src benchmarks/campaign-direct-state.mjs docs/examples/solstice.rg docs/examples/solstice-campaign templates/asset package.json package-lock.json | tar -x -C archived-study
mkdir -p "archived-study/$DIR"
cp "$DIR/comparison.json" "archived-study/$DIR/"
cp "$DIR/../steps.json" "archived-study/$DIR/../"
cp benchmarks/campaign-direct-replay.mjs archived-study/benchmarks/
(cd archived-study && npm ci && node benchmarks/campaign-direct-replay.mjs reconstructed --strict)
```

To repeat the live experiment, use the [study commands](README.md#run-the-study) on the frozen revision, once per arm. For a new aggregate, run the [collector](../../../../../benchmarks/campaign-direct-report.mjs) from this checkout. It verifies each raw journal against the published rules and requires matching input manifests.

```sh
node benchmarks/campaign-direct-report.mjs new-comparison.json lookup-run reference-run model-15-run model-7-run
```
