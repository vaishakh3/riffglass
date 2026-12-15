# Fixed inventory with Qwen2.5 Coder 7B

**Both model sizes delivered zero of 24 new simple requests per workflow.** Increasing model size left the same bottleneck in place. The reader could not produce a draft for any new request, so both workflows received identical inputs and generated identical answers for each seed. A retry never recovered a design. None of the 12 scheduled paint changes had a usable parent.

On the familiar designs, the 7B model accepted nine working drafts unchanged. It failed all nine trials where it had to place the same pieces itself. It delivered six distinct open films, one more than the 1.5B model. [Two independent AI reviewers](#what-the-open-films-show) found that each film missed at least two requested features.

[Development records](pilot.json) · [Held-out records](holdout.json) · [Paired tables and verification counts](summary.json) · [Prior 1.5B results](../fixed-15/) · [Zero-call reference](../fixed/)

The [frozen protocol](https://github.com/vaishakh3/riffglass/blob/96eb152ee1257913542ef200b6f427f44bb42815/docs/release/agent-proof/README.md#fixed-inventory-protocol) uses one reader to identify fixed groups, colors and height. Inventory chooses all placements. Review can return an empty array to accept the proposed scene. A failed read sends both workflows to the same proportions fallback. Edits require an accepted parent in that workflow and seed. Open passes measure technical delivery only.

The development examples shaped this method. Keep them separate from the [held-out contract](../holdout/). The original protocol was frozen before the held-out files were examined. The earlier 1.5B results were public by this run. We used the same frozen planner and checks. No external party blinded the experiment. The separate picture review below applies only to delivered open films. No model saw rendered frames during generation.

## Matched outcomes

Every fraction counts a scheduled trial, including any blocked edit. Final means delivery within two attempts. The first and final paired count columns read **both / 1.5B only / 7B only / neither**. No design or seed was replaced.

| Track | Workflow | 1.5B first → final | 7B first → final | Paired first | Paired final |
| --- | --- | --- | --- | --- | --- |
| Development | Inventory | 0/9 → 0/9 | 0/9 → 0/9 | 0 / 0 / 0 / 9 | 0 / 0 / 0 / 9 |
| Development | Review | 9/9 → 9/9 | 9/9 → 9/9 | 9 / 0 / 0 / 0 | 9 / 0 / 0 / 0 |
| Primary | Inventory | 0/12 → 0/12 | 0/12 → 0/12 | 0 / 0 / 0 / 12 | 0 / 0 / 0 / 12 |
| Primary | Review | 0/12 → 0/12 | 0/12 → 0/12 | 0 / 0 / 0 / 12 | 0 / 0 / 0 / 12 |
| Alternate | Inventory | 0/12 → 0/12 | 0/12 → 0/12 | 0 / 0 / 0 / 12 | 0 / 0 / 0 / 12 |
| Alternate | Review | 0/12 → 0/12 | 0/12 → 0/12 | 0 / 0 / 0 / 12 | 0 / 0 / 0 / 12 |
| Edits | Inventory | 0/6 → 0/6 | 0/6 → 0/6 | 0 / 0 / 0 / 6 | 0 / 0 / 0 / 6 |
| Edits | Review | 0/6 → 0/6 | 0/6 → 0/6 | 0 / 0 / 0 / 6 | 0 / 0 / 0 / 6 |
| Open · delivery | Inventory | 5/6 → 5/6 | 6/6 → 6/6 | 5 / 0 / 1 / 0 | 5 / 0 / 1 / 0 |
| Open · delivery | Review | 5/6 → 5/6 | 6/6 → 6/6 | 5 / 0 / 1 / 0 | 5 / 0 / 1 / 0 |

### What changed between workflows

Within 7B, the paired count columns read **both / inventory only / review only / neither**. Equality uses comparable answers only. The last column includes the matching retries. Prompts omit the common system instruction.

| Track | Paired first | Paired final | Same first prompt | Same first grammar | Same prompts, grammars and answers |
| --- | --- | --- | --- | --- | --- |
| Development | 0 / 0 / 9 / 0 | 0 / 0 / 9 / 0 | 0/9 | 0/9 | 0/9 |
| Primary | 0 / 0 / 0 / 12 | 0 / 0 / 0 / 12 | 12/12 | 12/12 | 24/24 |
| Alternate | 0 / 0 / 0 / 12 | 0 / 0 / 0 / 12 | 12/12 | 12/12 | 24/24 |
| Edits | 0 / 0 / 0 / 6 | 0 / 0 / 0 / 6 | — | — | — |
| Open · delivery | 6 / 0 / 0 / 0 | 6 / 0 / 0 / 0 | 6/6 | 6/6 | 6/6 |

A matching fallback input cannot distinguish the effect of seeing a proposal. Even when proposals are shown, prompt length and grammar differ. An unchanged acceptance measures the quality of the host draft. In the separate zero-call run, the host delivered all three development products, failed to draft any new brief and blocked both revisions.

Counts below include retries. A full layout can reproduce the original plan without using the shortcut. “Other” includes single-color edits and attempts without a lowered plan.

| Track | Workflow | Turns | Accepted draft | Same layout | Changed layout | Fallback | Other | Repeated retry |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Development | Inventory | 18 | 0 | 0 | 18 | 0 | 0 | 7/9 |
| Development | Review | 9 | 9 | 0 | 0 | 0 | 0 | — |
| Primary | Inventory | 24 | 0 | 0 | 0 | 24 | 0 | 2/12 |
| Primary | Review | 24 | 0 | 0 | 0 | 24 | 0 | 2/12 |
| Alternate | Inventory | 24 | 0 | 0 | 0 | 24 | 0 | 4/12 |
| Alternate | Review | 24 | 0 | 0 | 0 | 24 | 0 | 4/12 |
| Edits | Inventory | 0 | 0 | 0 | 0 | 0 | 0 | — |
| Edits | Review | 0 | 0 | 0 | 0 | 0 | 0 | — |
| Open · delivery | Inventory | 6 | 0 | 0 | 0 | 6 | 0 | — |
| Open · delivery | Review | 6 | 0 | 0 | 0 | 6 | 0 | — |

The [machine tables](summary.json) retain every task and seed pairing, operation and delivery counts, first and final checker stages, final error frequencies, fallback reasons, and per-seed comparisons with the three no-model drafts. A dash means no comparable cases. Unknown costs and incomplete meters stay separate.

### Wording sensitivity

Each row has four held-out designs at seeds 17, 43 and 83. Read **both / primary only / alternate only / neither**. These are paired descriptions of the same products.

| Model | Workflow | First | Final |
| --- | --- | --- | --- |
| 1.5B | Inventory | 0 / 0 / 0 / 12 | 0 / 0 / 0 / 12 |
| 1.5B | Review | 0 / 0 / 0 / 12 | 0 / 0 / 0 / 12 |
| 7B | Inventory | 0 / 0 / 0 / 12 | 0 / 0 / 0 / 12 |
| 7B | Review | 0 / 0 / 0 / 12 | 0 / 0 / 0 / 12 |

### A numerical cross-check on the development cases

The [retrospective audit](../tolerance/) compares recorded geometry with stricter margins for floating-point effects. It leaves every official result above intact and applies only to the three familiar designs. The final column counts recorded deliveries that also meet those margins. An audit error or missing geometry is never a pass.

| Model | Workflow | Final measurements | Audit errors | Recorded deliveries | Also meeting margins |
| --- | --- | --- | --- | --- | --- |
| 1.5B | Inventory | 9/9 | 0 | 0 | 0 |
| 1.5B | Review | 9/9 | 0 | 9 | 9 |
| 7B | Inventory | 9/9 | 0 | 0 | 0 |
| 7B | Review | 9/9 | 0 | 9 | 9 |

## What the geometry looks like

The first three contact sheets use the registered, lossless samples of each last attempt. Rows show inventory at seeds 17, 43 and 83, then review at the same seeds. An empty cell means no saved frame. Inspection here is unblinded.

**Development** requests the harbor float, workbench and wayfinding sign at frame zero.

![Final development attempts in seed and workflow order](pilot.png)

**Primary** requests the candy pickup, scanner, rhythm pad and satellite at frame zero.

![Final primary wording attempts](primary.png)

**Alternate** keeps the same design and seed order with each request reworded.

![Final alternate wording attempts](alternate.png)

## Paint revisions

The end-to-end denominator includes parents that never passed. Conditional delivery counts attempted edits only. The asset check includes requested coloring and geometry constraints. Drift fractions show differences over measured signature pairs. A finish comparison requires matching geometry. Failed or unavailable measurements are never treated as proof of preservation.

| Workflow | Blocked | Attempted | Asset match | Geometry drift | Finish drift | Shot drift | Conditional delivery | End to end |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Inventory | 6 | 0 | — | — | — | — | — | 0/6 |
| Review | 6 | 0 | — | — | — | — | — | 0/6 |

Work is shown as **calls / input tokens / output tokens**. Parent creation already appears under primary work. Do not add it again.

| Workflow | Parent creation | Edits alone | Including parents |
| --- | --- | --- | --- |
| Inventory | 12 / 9,051 / 751 | 0 / 0 / 0 | 12 / 9,051 / 751 |
| Review | 12 / 9,051 / 751 | 0 / 0 / 0 | 12 / 9,051 / 751 |

## What the open films show

The open track measures files, scene, motion and height. Delivery counts above do not score resemblance or appeal.

Two fresh multimodal agents using the same base model, with separate empty contexts. Two shuffled alias sets. Original brief, unmodified film, frames 0, 4, …, 44 in a 4 by 3 sheet. No model, method, source, seed or other review shown. The same base model limits interpretation of agreement. Byte-identical films share a review only within the same brief. The judgments leave the technical results unchanged.

Questions follow the [registered order](../holdout/#open-probes-and-review).

- **x1 · Fruit stall** Stall recognizable from two sides? Striped shade? Fruit and vendor space both visible?
- **x2 · Clockwork companion** Readable face? Winding key visible? Asymmetric silhouette?

The sheet shows frames 0, 12 and 24 from the first member of each row. The fruit stands look like solid brown blocks or posts. The clockwork companions have asymmetric outlines, but neither viewer could see a face or a key.

![Registered samples from delivered open films](open.png)

| Brief | Deliveries | Film | Reviewer A | Reviewer B |
| --- | --- | --- | --- | --- |
| x1 | Inventory 17, Review 17 | [MP4](media/holdout-x1-inventory-17-1.mp4) | No / No / No | No / No / No |
| x1 | Review 43, Inventory 43 | [MP4](media/holdout-x1-review-43-1.mp4) | No / No / No | No / No / No |
| x1 | Inventory 83, Review 83 | [MP4](media/holdout-x1-inventory-83-1.mp4) | No / No / No | No / No / No |
| x2 | Review 17, Inventory 17 | [MP4](media/holdout-x2-review-17-1.mp4) | No / No / Yes | No / No / Yes |
| x2 | Inventory 43, Review 43 | [MP4](media/holdout-x2-inventory-43-1.mp4) | No / No / Yes | No / No / Yes |
| x2 | Review 83, Inventory 83 | [MP4](media/holdout-x2-review-83-1.mp4) | No / No / Yes | No / No / Yes |

The [individual reviews](review.json) include each alias, brief and movie digest, comments on appeal, slot memberships and all 18 paired decisions. The two reviewers agreed on each one. Missing deliveries received no ratings. See the [earlier reviews](../fixed-15/#brief-adherence) separately.

## Delivered files

Each row links the files shared by the listed successful slots. “Both” means Inventory and Review at that seed. Each recorded movie was decoded as 48 H.264 frames at 320 × 180 and 24 fps plus 96,000 stereo samples per channel. Every delivered GLB was revalidated.

| Track | Task | Workflow and seed | Source | GLB | Film | Triangles | Warnings |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Development | buoy | Review 17, 43, 83 | [1,418 B](media/pilot-buoy-review-17-1.rg) | [GLB](media/pilot-buoy-review-17-1.glb) | [MP4](media/pilot-buoy-review-17-1.mp4) | 732 | 0 |
| Development | stool | Review 17, 43, 83 | [902 B](media/pilot-stool-review-17-1.rg) | [GLB](media/pilot-stool-review-17-1.glb) | [MP4](media/pilot-stool-review-17-1.mp4) | 36 | 0 |
| Development | signal | Review 17, 43, 83 | [1,084 B](media/pilot-signal-review-17-1.rg) | [GLB](media/pilot-signal-review-17-1.glb) | [MP4](media/pilot-signal-review-17-1.mp4) | 36 | 0 |
| Open · delivery | x1 | Both 17 | [998 B](media/holdout-x1-inventory-17-1.rg) | [GLB](media/holdout-x1-inventory-17-1.glb) | [MP4](media/holdout-x1-inventory-17-1.mp4) | 120 | 0 |
| Open · delivery | x1 | Both 43 | [998 B](media/holdout-x1-review-43-1.rg) | [GLB](media/holdout-x1-review-43-1.glb) | [MP4](media/holdout-x1-review-43-1.mp4) | 120 | 0 |
| Open · delivery | x1 | Both 83 | [998 B](media/holdout-x1-inventory-83-1.rg) | [GLB](media/holdout-x1-inventory-83-1.glb) | [MP4](media/holdout-x1-inventory-83-1.mp4) | 120 | 0 |
| Open · delivery | x2 | Both 17 | [1,002 B](media/holdout-x2-review-17-1.rg) | [GLB](media/holdout-x2-review-17-1.glb) | [MP4](media/holdout-x2-review-17-1.mp4) | 636 | 0 |
| Open · delivery | x2 | Both 43 | [1,002 B](media/holdout-x2-inventory-43-1.rg) | [GLB](media/holdout-x2-inventory-43-1.glb) | [MP4](media/holdout-x2-inventory-43-1.mp4) | 636 | 0 |
| Open · delivery | x2 | Both 83 | [1,002 B](media/holdout-x2-review-83-1.rg) | [GLB](media/holdout-x2-review-83-1.glb) | [MP4](media/holdout-x2-review-83-1.mp4) | 636 | 0 |

## Failure and repair

A repeated retry means exactly the same output text. Empty or incomplete generations do not qualify as matching answers. An interrupted turn remains in the schedule. An unavailable counter is unknown. The raw reports preserve individual diagnostics and the exact corrected answer for each retry.

| Track | Workflow | Retried | Recovered by retry | No lowered plan | Budget stops | Interrupted | Other stage failures |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Development | Inventory | 9 | 0 | 0 | 0 | 0 | 0 |
| Development | Review | 0 | 0 | 0 | 0 | 0 | 0 |
| Primary | Inventory | 12 | 0 | 0 | 0 | 0 | 0 |
| Primary | Review | 12 | 0 | 0 | 0 | 0 | 0 |
| Alternate | Inventory | 12 | 0 | 0 | 0 | 0 | 0 |
| Alternate | Review | 12 | 0 | 0 | 0 | 0 | 0 |
| Edits | Inventory | 0 | 0 | 0 | 0 | 0 | 0 |
| Edits | Review | 0 | 0 | 0 | 0 | 0 | 0 |
| Open · delivery | Inventory | 0 | 0 | 0 | 0 | 0 | 0 |
| Open · delivery | Review | 0 | 0 | 0 | 0 | 0 | 0 |

A failed geometry or motion check can return ordinary diagnostics without a stage failure. The summary retains final error frequencies by track and raw reports include all attempt-level errors.

## Cost and scope

First attempts and retries below each show **calls / input tokens / output tokens**. Median scene and trial times are in seconds among measured trials. Full trials count cumulative elapsed time only once.

| Track | Workflow | First | Retries | Median trial tokens | Median scene | Median trial |
| --- | --- | --- | --- | --- | --- | --- |
| Development | Inventory | 9 / 5,121 / 174 | 9 / 5,534 / 167 | 1,226 | 79.512 | 177.165 |
| Development | Review | 9 / 5,496 / 18 | 0 / 0 / 0 | 611 | 85.052 | 89.141 |
| Primary | Inventory | 12 / 8,637 / 667 | 12 / 9,739 / 936 | 1,646 | 112.257 | 242.174 |
| Primary | Review | 12 / 8,637 / 667 | 12 / 9,739 / 936 | 1,646 | 106.983 | 248.585 |
| Alternate | Inventory | 12 / 8,685 / 670 | 12 / 9,671 / 814 | 1,641.5 | 116.319 | 249.065 |
| Alternate | Review | 12 / 8,685 / 670 | 12 / 9,671 / 814 | 1,641.5 | 114.042 | 245.577 |
| Edits | Inventory | 0 / 0 / 0 | 0 / 0 / 0 | unknown | unknown | unknown |
| Edits | Review | 0 / 0 / 0 | 0 / 0 / 0 | unknown | unknown | unknown |
| Open · delivery | Inventory | 6 / 3,978 / 401 | 0 / 0 / 0 | 730.5 | 127.629 | 133.474 |
| Open · delivery | Review | 6 / 3,978 / 401 | 0 / 0 / 0 | 730.5 | 129.779 | 135.389 |

Whole-run resource totals cover all tracks in each suite. Time columns are seconds. Checker CPU is the Node worker. Shared-host scheduling and CPU load vary. These measurements support no isolated speed claim.

| Suite | Model | Workflow | Total calls / in / out | Inference | Inference CPU | Checker CPU | Partial meters |
| --- | --- | --- | --- | --- | --- | --- | --- |
| pilot | 1.5B | Inventory | 18 / 10,739 / 313 | 403.999 | 666.174 | 34.983 | 0 |
| pilot | 1.5B | Review | 9 / 5,496 / 18 | 187.012 | 319.106 | 43.434 | 0 |
| pilot | 7B | Inventory | 18 / 10,655 / 341 | 1531.254 | 2715.233 | 32.312 | 0 |
| pilot | 7B | Review | 9 / 5,496 / 18 | 735.615 | 1313.833 | 37.796 | 0 |
| holdout | 1.5B | Inventory | 55 / 42,168 / 4,121 | 1474.287 | 2741.848 | 117.581 | 0 |
| holdout | 1.5B | Review | 55 / 42,168 / 4,121 | 1515.023 | 2779.926 | 118.030 | 0 |
| holdout | 7B | Inventory | 54 / 40,710 / 3,488 | 6624.708 | 12011.967 | 136.461 | 0 |
| holdout | 7B | Review | 54 / 40,710 / 3,488 | 6652.605 | 11993.444 | 138.776 | 0 |

The 7B development run took 2372.480 s in one session. The held-out run took 13,592.499 s in a second session. Other work, including film rendering, shared the machine. No interrupted turn or human repair was recorded. The raw files preserve full timings, CPU details, corrections, interruptions and artifact hashes. No billing or cache counts are available.

Both sizes used Q4_K_M weights, node-llama-cpp 3.22.4, fresh contexts and two CPU threads. The shared host used AMD EPYC 7763 64-Core Processor. Order alternated within each run. Each attempt had 6,000 input tokens, 1,200 output tokens and 900 seconds at most. The [frozen checker](https://github.com/vaishakh3/riffglass/blob/96eb152ee1257913542ef200b6f427f44bb42815/benchmarks/authoring/run-study.mjs) used software rendering and at most one diagnostic retry, without human edits. The raw reports include all registered errors. These are descriptive counts from shared designs. There is no model-authoring comparison with Three.js or Blender here.

## Verify the evidence

The frozen planner and checker share [commit 96eb152ee125](https://github.com/vaishakh3/riffglass/commit/96eb152ee1257913542ef200b6f427f44bb42815) and tree 639dfa450071670340ecf0bfef657bd4d6c1a1ef. The [held-out file manifest](https://github.com/vaishakh3/riffglass/blob/96eb152ee1257913542ef200b6f427f44bb42815/docs/release/agent-proof/holdout/SHA256SUMS) was verified separately.

Offline verification against the original journals checked saved prompts and grammars, replayed lowering with the frozen code, regenerated recorded sources, checked sampled PNGs and revalidated delivered assets. The public archive retains the original reports, accepted files and selected sample pixels. Private generation logs and intermediate files are omitted.

| Suite | Attempts | Verified inputs | Lowered | Rejected | Lowering skipped | Sources | Sample hashes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| pilot | 27 | 27 | 27 | 0 | 0 | 27 | 135 |
| holdout | 108 | 108 | 108 | 0 | 0 | 108 | 540 |

Run from the repository root with Node 24 and the locked development dependencies. The optional media test requires FFmpeg and FFprobe. Add RIFFGLASS_EXACT_RGB_TEST=1 on the original decoder build to compare 12 RGB frame hashes per film. Conversion can vary across decoder builds.

~~~sh
d=docs/release/agent-proof/fixed-7
b=docs/release/agent-proof/fixed-15
node benchmarks/authoring/study-summary.mjs "$b/pilot.json" "$d/pilot.json"
node benchmarks/authoring/study-summary.mjs "$b/holdout.json" "$d/holdout.json"
RIFFGLASS_MEDIA_TEST=1 node --test test/fixed-seven.test.mjs
~~~
