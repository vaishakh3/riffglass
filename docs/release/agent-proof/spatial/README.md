# What the spatial planner delivered

[Move one part in an existing model](placements.md) · Eight saves and eight refusals checked against the original source, film frames and editable GLBs.

**The two readers delivered the same four of eight new descriptions. The newer workflow lost both paint edits.** Each reader handled both descriptions of the lantern and the robot. Both refused the dispenser and the train before producing a plan.

[The repairs](#after-seeing-the-prompts) later passed all eight descriptions and both edits on the same material. Those are regression checks.

This is the original, [preregistered reference run](https://github.com/vaishakh3/riffglass/blob/9329e1bd2757d654f8b732af315bb2030584558f/docs/release/agent-proof/README.md#spatial-draft-protocol). It used zero model calls and one automatic attempt per prompt. A pass required an editable source file, a validated model and a verified two-second movie. The [transfer contract](../transfer/) and [ten requests](../../../../benchmarks/authoring/transfer/briefs.json) were frozen independently before the planner developer opened them. The two authors shared a checkout. This separation was procedural and the set is now public.

![Five samples from each distinct transfer movie. The lantern pendant shrinks in v2, the robot stays the same and only v1 delivers the blue pendant and coral feet.](frames/transfer.png)

The first and second rows both passed. At the same 65 cm model height, the pendant diameter fell from **17.7 cm to 7.2 cm**. It received 41 and 8 first hits respectively at frame 0 on the checker's 65 × 37 visibility grid. Every delivered transfer part registered a hit in at least one sampled view. These counts describe visibility, with no measure of legibility or appeal. The robot's eye disappears behind its body at frame 24, as expected during a turn.

## Paired outcomes

Each row shows first-pass deliveries over scheduled requests at seed 17. Every scheduled request was attempted and finished. Every group had zero blocked, unattempted, interrupted or repaired cases. Success within budget therefore equals first-pass success. The two descriptions per design are related observations.

| New transfer tasks | [v1 results](transfer-v1/results.json) | [v2 results](transfer-v2/results.json) |
| --- | ---: | ---: |
| Primary descriptions | 2/4 | 2/4 |
| Alternate descriptions | 2/4 | 2/4 |
| Designs passing both descriptions | 2/4 | 2/4 |
| Edits per scheduled request | 2/2 | 0/2 |
| Edits per accepted parent | 2/2 | 0/2 |

| Design | v1 descriptions | v2 descriptions | Primary deliveries |
| --- | --- | --- | --- |
| t1 · Hanging lantern | Both | Both | v1 [source](assets/v1-t1a.rg) · [GLB](assets/v1-t1a.glb) · [film](assets/v1-t1a.mp4) / v2 [source](assets/t1a.rg) · [GLB](assets/t1a.glb) · [film](assets/t1a.mp4) |
| t2 · Pocket robot | Both | Both | Shared [source](assets/t2a.rg) · [GLB](assets/t2a.glb) · [film](assets/t2a.mp4) |
| t3 · Dispenser | Neither | Neither | Both wordings refused |
| t4 · Toy train | Neither | Neither | Both wordings refused |

The four base refusals in each run report “List only the requested pieces. Alternatives and exclusions need a choice.” The [frozen reader](https://github.com/vaishakh3/riffglass/blob/9329e1bd2757d654f8b732af315bb2030584558f/src/brief.mjs#L67-L70) rejects words in “no gap or overlap” and “without overlap” even when they describe contact. This prevents testing whether the downstream layout would succeed.

### The edit regression

Both parents were eligible. The two robot parents were byte-identical across runs. The lantern parents differed in proportions. v1 matched a unique target and new literal swatch. v2 used [repaintModel](https://github.com/vaishakh3/riffglass/blob/9329e1bd2757d654f8b732af315bb2030584558f/src/repaint.mjs) with additional selector and preservation checks. The comparison covers the complete draft and edit path. It cannot isolate a reader effect.

| Request | v1 | v2 diagnostic |
| --- | --- | --- |
| t1e · Pendant only | [Blue pendant](assets/v1-t1e.mp4) | Use an existing group name, primitive, face or current swatch. |
| t2e · Both feet | [Coral feet](assets/v1-t2e.mp4) | Specify what must stay unchanged. |

The first diagnostic is consistent with “ice” in “ice blue” falling outside the selector vocabulary. The second is consistent with bare “finishes” where the rule expects “surface finishes” or “other finishes”. These explanations come from reading the frozen code. The records preserve the diagnostic, without a token offset. No prompts were rewritten.

## Earlier tasks · regression checks only

The planner developer had already seen these tasks. View the [eleven distinct earlier movies as sampled frames](frames/regression.png).

| v2 set | First pass | Detail |
| --- | ---: | --- |
| [Earlier holdout](holdout-v2/results.json) · primary | 4/4 | Candy, scanner, rhythm pad and satellite |
| Earlier holdout · alternate | 4/4 | Both descriptions passed for all four designs |
| Earlier holdout · edits | 1/2 | 1/2 eligible. The [front lens](assets/h2e.mp4) changes to blue while the back stays coral. The “drum buttons” selector failed on a group called `ivory_cylinder`. |
| Earlier holdout · open | 0/2 | Both requested a primitive and a hex swatch before drafting. No semantic assessment was possible. |
| [Pilot](pilot-v2/results.json) · simple | 3/3 | Harbor float, bench and sign |

All 13 failures here and on transfer occurred before source generation. All three accepted edits changed the specified color alone and kept geometry, finishes and shot signatures. The [delivery index](deliveries.json) maps each of the 22 original accepted records to its exact source, GLB and MP4, including alternate wordings. Identical files are shared with other records and the [earlier pilot](../fixed/).

## After seeing the prompts

[The fix](https://github.com/vaishakh3/riffglass/commit/d3091f55c15b15b1b9615dfcb71ac7a3652e1c7f) accepts explicit contact instructions like “no gap or overlap”, a two-word color label next to a hex swatch and a request to preserve finishes and other colors. During the recheck only `src/brief.mjs` and `src/repaint.mjs` changed among recorded inputs. We ran each suite from scratch at seed 17 with the same checker, budgets and renderer. All 25 requests received one attempt with zero model calls.

| Known inputs | Before | After | Elapsed after |
| --- | ---: | ---: | ---: |
| [Transfer](transfer-recheck/results.json) | 2/4 primary, 2/4 alternate, 0/2 edits | 4/4 primary, 4/4 alternate, 2/2 edits | 70.314 s |
| [Earlier holdout](holdout-recheck/results.json) | 8/8 parts lists, 1/2 edits, 0/2 open | Same | 79.241 s |
| [Development](pilot-recheck/results.json) | 3/3 | Same | 21.752 s |

![The smaller pendant turns blue and both robot feet turn coral. Two versions each of a dispenser and a train rotate below them.](frames/repairs.png)

The [pendant](assets/recheck-t1e.mp4) and [feet](assets/v1-t2e.mp4) each changed one control. Their geometry, finishes and shot signatures held. All 16 earlier v2 successes kept the same source, model and movie bytes. The robot edit also reproduced the older v1 movie. The [dispenser](assets/recheck-t3a.mp4) and [train](assets/recheck-t4a.mp4) meet the explicit primitive constraints. Their two wordings gave different proportions, and the tiny pendant is still hard to see. The recheck still refuses an unrecognized group name and two open design prompts. It provides no fresh estimate of generalization.

## Measured work

Elapsed milliseconds below are the saved attempt times. The last two columns add the corresponding primary attempt to the edit. Failures finished before any rendering. Timing includes verification on successful attempts.

| Edit | v1 edit | v2 edit | v1 with parent | v2 with parent |
| --- | ---: | ---: | ---: | ---: |
| t1e | 5,841 | 4 refused | 12,355 | 7,714 |
| t2e | 9,097 | 1 refused | 17,309 | 9,504 |
| h2e | — | 7,917 | — | 16,466 |
| h3e | — | 8 refused | — | 8,114 |

Reported session times were 45.882 s for v1 transfer, 32.639 s for v2 transfer, 75.762 s for v2 earlier holdout and 21.000 s for v2 pilot. v2 rendered two fewer transfer movies. Shared CPU load varied. A speed comparison would be misleading. Per-stage timings, exact source bytes and diagnostics remain in each results file. Model calls, model input tokens and model output tokens are all zero. Caching and provider prices do not apply.

## Provenance and independent readback

| Frozen input | Commit | Git tree |
| --- | --- | --- |
| Transfer tasks | [a06db48](https://github.com/vaishakh3/riffglass/commit/a06db4824500086258e413d0114b0050e996466b) | `1548ae629d3e728b356ca258135325d9d4a9b963` |
| Runner, engine and v2 | [9329e1b](https://github.com/vaishakh3/riffglass/commit/9329e1bd2757d654f8b732af315bb2030584558f) | `18d51a5c0165734819fa435f065aab1f7b8fff79` |
| Isolated v1 reader | [96eb152](https://github.com/vaishakh3/riffglass/blob/96eb152ee1257913542ef200b6f427f44bb42815/src/brief.mjs) | `639dfa450071670340ecf0bfef657bd4d6c1a1ef` |

The [v1 manifest](transfer-v1/manifest.json) names the common runner revision. An isolated copy of that snapshot substituted only `src/brief.mjs` from 96eb152, SHA-256 `f1866cfa3cad586a09c5902cfab54bc13ecb8013fb9b348aae8d5df4b7cfb228`. The control called `grounded.reference` through the runner, using that reader directly and never importing `src/api.mjs`. The [v2 manifest](transfer-v2/manifest.json) used `spatial.reference` and reader SHA-256 `0d6fb7b8c84e3639538e0ca9e851aea46b822e91d1ff3ff05cdd508ffb8e0f4a`. Its base path delegates to `grounded.reference`. The source snapshots and authoring directories were compared, and each declared file and package lock digest matched its Git blob.

Linux x64, AMD EPYC 7763, one CPU affinity, one software render worker. Other rendering and model work shared a four-core quota. Node 24.22.3, FFmpeg and FFprobe 7.1.5, Three.js 0.187.0 and glTF Validator 2.0.0-dev.3.10. Three.js imports the GLBs for validation. There is no competing authoring arm here.

- The frozen checker reported zero GLB errors or warnings and zero movie warnings. A separate [reader](verify.mjs) followed the GLB indices to compare actual part bounds, material colors and triangle counts with all accepted evaluations. It handles only this exported subset.
- The original PNG sequences and sidecars matched all 48 ordered hashes per delivery and the 110 original and 110 recheck sample PNGs. The compact [journal archive](journals.json.gz) retains those hash lists and 203 distinct UTF-8 records across the seven runs addressed by SHA-256. It omits redundant PNGs and WAVs. Replay checks the retained hashes and sample commitments. Recomputing an original lossless image from a lossy movie is outside this replay.
- A second decode of [all 21 unique movies including the five added by the recheck](decoded.json) found 48 H.264 frames at 320 × 180 and 24 fps, plus 96,000 silent stereo sample frames at 48 kHz in each two-second AAC presentation interval. The decoder trims trailing codec padding. The saved RGB hashes depend on decoder and conversion details. Frame counts, file hashes and stream properties are checked separately. The sheets show frames 0, 12, 24, 36 and 46 at native resolution before any browser scaling.

A pass measures constrained delivery for explicit primitive descriptions. It says little about open-ended art, temporal realism, production game assets or other tools. Four designs do not support generalization estimates. Independent aesthetic review remains open. Future work informed by these prompts should be labelled regression testing.

## Verify offline

Run from the repository root using Node 22 or newer. The portable check needs the repository files including [fixed pilot assets](../fixed/), the frozen checker files and this folder. It restores only allowlisted evidence in a temporary directory and deletes it afterward. It does not call a model, execute a retained plan, import the engine or re-render.

```sh
sha256sum -c docs/release/agent-proof/spatial/SHA256SUMS
node docs/release/agent-proof/spatial/verify.mjs
node --test test/spatial-reference.test.mjs
```

Add `--history` to check declared input digests against local Git objects from all three revisions. This needs those commits in local history. Add `--media` to probe, decode and print the actual stream evidence. These optional commands use FFmpeg and FFprobe 7. The last also uses the drawtext filter and DejaVu Sans. It creates a new directory so the published evidence stays intact.

```sh
node docs/release/agent-proof/spatial/verify.mjs --media --history
RIFFGLASS_MEDIA_TEST=1 node --test test/spatial-reference.test.mjs
node docs/release/agent-proof/spatial/frames.mjs "$(mktemp -d)/frames"
```

For maintainers with **original run folders**, [pack.mjs](pack.mjs) builds the manifest copies, deduplicated assets, delivery index and compact journal in a fresh folder. Paths are relative to this publication directory. Compare the inflated JSON when gzip libraries differ. The script rejects unknown journal names, suspect text and non-reference runs. Manually review outputs before publication.

```sh
node docs/release/agent-proof/spatial/pack.mjs "$(mktemp -d)/bundle" \
  transfer-v2="$RUNS/spatial-ref-transfer" transfer-v1="$RUNS/v1-spatial-ref-transfer" \
  holdout-v2="$RUNS/spatial-ref-holdout" pilot-v2="$RUNS/spatial-ref-pilot" \
  transfer-recheck="$RUNS/repaired-ref-transfer" holdout-recheck="$RUNS/repaired-ref-holdout" \
  pilot-recheck="$RUNS/repaired-ref-pilot"
```
