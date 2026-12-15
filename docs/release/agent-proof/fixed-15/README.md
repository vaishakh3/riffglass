# Fixed inventory with Qwen2.5 Coder 1.5B

[Development](#development-results) · [Held-out results](#held-out-results) · [Verify](#verify-the-evidence)

## Development results

**Review passed 9/9 trials by accepting all nine existing drafts unchanged. Independent placement passed 0/9.** The same three familiar designs had already passed [without a model](../fixed/). This run shows what the host supplied. It gives no evidence that the model improved the drafts.

[Raw development results](pilot.json) · [Registered protocol](https://github.com/vaishakh3/riffglass/blob/96eb152ee1257913542ef200b6f427f44bb42815/docs/release/agent-proof/README.md#fixed-inventory-protocol) · [Frozen prompts and grammar](https://github.com/vaishakh3/riffglass/blob/96eb152ee1257913542ef200b6f427f44bb42815/benchmarks/authoring/grounded.mjs)

| Workflow | First pass | Final pass | Calls | Input tokens | Output tokens | Median tokens per trial |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Inventory | 0/9 | 0/9 | 18 | 10,739 | 313 | 1,232 |
| Review | 9/9 | 9/9 | 9 | 5,496 | 18 | 611 |

The [reader](https://github.com/vaishakh3/riffglass/blob/96eb152ee1257913542ef200b6f427f44bb42815/src/brief.mjs) fixed the shapes, counts, colors and overall height in both workflows. **Inventory** asked the model to choose sizes, attachment points and directions. **Review** also showed it a complete layout and allowed `[]` to accept it. The review prompt and grammar both changed. All three briefs parsed, so neither workflow used the fallback that asks the model for the full parts list and proportions.

### What changed

![The top three rows show misplaced pieces. The bottom row shows an assembled harbor float, bench and wayfinding sign.](pilot-views.png)

The columns show the float, bench and sign at frame 0. Rows show final inventory attempts for seeds 17, 43 and 83, then review at seed 17. The other two review seeds reproduced those same pictures.

- All 18 inventory answers changed every group’s size or placement relative to the unshown draft. All compiled and turned, but every part center stayed at height zero. The cylinders never stacked, both bench supports sat beside the seat, and the signpost lay level with the board. All nine retries repeated the original answer exactly.
- Every review answer was `[]`. None supplied a replacement layout, identical or changed. The resulting plans, source, GLBs, five sampled frames and render digests matched the three zero-call references. In unblinded inspection the float tab turns out of view, the bench legs overlap end-on and the signboard sits above the post.

### Review deliveries

| Prop | Identical to the reference | Actual 1.5B run |
| --- | --- | --- |
| Float | [Source](../fixed/buoy.rg) · [GLB](../fixed/buoy.glb) | [MP4](buoy.mp4) |
| Bench | [Source](../fixed/stool.rg) · [GLB](../fixed/stool.glb) | [MP4](stool.mp4) |
| Sign | [Source](../fixed/signal.rg) · [GLB](../fixed/signal.glb) | [MP4](signal.mp4) |

Each film has 48 frames at 320 × 180, 24 fps and a silent stereo track. Encoded MP4 bytes differ from the reference. All three seeds produced identical files for each prop within this run.

### Measurement and scope

| Workflow | Median first scene | Median trial | Total inference | Inference CPU | Checker CPU |
| --- | ---: | ---: | ---: | ---: | ---: |
| Inventory | 22.862 s | 49.060 s | 403.999 s | 666.174 s | 34.983 s |
| Review | 22.238 s | 25.662 s | 187.012 s | 319.106 s | 43.434 s |

The first prompts required 5,121 input tokens for inventory and 5,496 for review across nine trials each. Retrying inventory added 5,618 input and 153 output tokens. Trial totals include feedback and checking. The full run took 679.891 s on a shared Linux host with two model threads. Checker CPU covers the Node worker. CPU time can exceed elapsed time. Billing and cache counts were unavailable.

The run used Q4_K_M weights, node-llama-cpp 3.22.4, fresh contexts and alternating order. It used no live vision or human edits. The three products informed the design of the reader. Repeated seeds measure these same products, so keep this pilot separate from tests on new language and objects.

## Held-out results

**Neither workflow received a fixed inventory on any new brief.** The frozen reader could not extract a parts list, so both workflows switched to the same proportions prompt and grammar. Across all 30 attempted task and seed pairs, even the first prompts were identical. The model returned the same answer in both workflows on all 55 paired calls, including retries. The checks agreed. This run measures the fallback and cannot tell us whether seeing a draft helps on unfamiliar designs.

[Raw held-out results](holdout.json) · [Evaluation contract](../holdout/) · [Zero-call reference](../fixed/#why-the-new-briefs-stopped)

### Per workflow

Inventory and review have the same counts below. Each used seeds 17, 43 and 83. The raw report retains all 72 scheduled trials across both workflows.

| Track | Scheduled | Blocked | First pass | Final pass | Calls | Input tokens | Output tokens |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Simple · primary | 12 | 0 | 0 | 0 | 24 | 18,859 | 2,016 |
| Simple · alternate | 12 | 0 | 0 | 0 | 24 | 18,588 | 1,682 |
| Paint revisions | 6 | 6 | — | — | 0 | 0 | 0 |
| Open · technical delivery | 6 | 0 | 5 | 5 | 7 | 4,721 | 423 |

**Simple designs.** Candy pickup, scanner, rhythm pad and satellite each failed both phrasings at all three seeds. The reader requested clarification of a count in 12 trials and a color in the other 12. Both conditions triggered the fallback. All 48 attempts compiled, produced scenes and passed motion checks. None passed the asset checks. The final failures split into six wrong part counts, eleven wrong combinations of shapes and colors, and seven errors in proportions, contact or alignment. Sixteen retries repeated the same answer. The other eight changed it without succeeding.

**Paint revisions.** Creating the scanner and rhythm pad parents cost 12 calls, 9,395 input tokens and 1,012 output tokens, included in the primary row. All six edits were blocked. End-to-end delivery was 0/6. No additional calls ran, so edit accuracy and drift in shape, finish and shot are unmeasured.

### Open designs

Both open prompts asked the model to choose its own parts and colors. Five of six trials met the technical delivery contract in each workflow. Stall seed 17 repeated a two-box plan, below the minimum of three solids. The [blinded assessments](#brief-adherence) below are separate from this unblinded sheet.

![Two stall prompts and three clockwork companion prompts each produced groups of three boxes. The fourth row uses black boxes against a dark backdrop.](holdout/views.png)

Rows follow the table. Columns show frames 0, 12 and 24. Every delivered model consists of three boxes. The two workflows produced byte-identical source, GLB and MP4 files for each matching seed. Each file is linked once.

| Prompt | Seed | Source | Model | Film |
| --- | ---: | --- | --- | --- |
| Fruit stall | 43 | [Riffglass](holdout/x1-43.rg) | [GLB](holdout/x1-43.glb) | [MP4](holdout/x1-43.mp4) |
| Fruit stall | 83 | [Riffglass](holdout/x1-83.rg) | [GLB](holdout/x1-83.glb) | [MP4](holdout/x1-83.mp4) |
| Clockwork companion | 17 | [Riffglass](holdout/x2-17.rg) | [GLB](holdout/x2-17.glb) | [MP4](holdout/x2-17.mp4) |
| Clockwork companion | 43 | [Riffglass](holdout/x2-43.rg) | [GLB](holdout/x2-43.glb) | [MP4](holdout/x2-43.mp4) |
| Clockwork companion | 83 | [Riffglass](holdout/x2-83.rg) | [GLB](holdout/x2-83.glb) | [MP4](holdout/x2-83.mp4) |

Each GLB had 36 triangles and zero validator errors or warnings. Decoding confirmed 48 frames at 24 fps and 96,000 silent audio samples per channel in each film.

### Brief adherence

**Neither reviewer recognized a fruit stall or saw a face or a winding key.** Both saw an asymmetric silhouette on two companions. No movie satisfied all three questions. A valid turntable can still miss the idea completely.

For the [registered review](../holdout/#open-probes-and-review), two fresh multimodal agents received separate shuffles of the five distinct films, random identifiers and the original briefs. Each viewed 12 equally spaced angles per clip, with no method, model, seed, source or other review in context. Both used the same base model, so agreement offers less evidence than independent human review. No reviewer saw a sixth movie. The stall at seed 17 failed before delivery. The two methods produced identical files, so every rating applies to both.

| Movie | Reviewer A | Reviewer B | Questions in order |
| --- | --- | --- | --- |
| Stall 43 | No / No / No | No / No / No | Stall from two sides, striped shade, fruit and vendor space |
| Stall 83 | No / No / No | No / No / No | Same |
| Companion 17 | No / No / Yes | No / No / Yes | Face, winding key, asymmetric silhouette |
| Companion 43 | No / No / Yes | No / No / Yes | Same |
| Companion 83 | No / No / No | No / No / No | Same |

The [individual assessments](holdout/review.json) include each identifier, answer, comment and movie hash. The two reviewers agreed on all 15 decisions. For the dark companion, reviewer A described a protrusion as a knob. Reviewer B found the dark surfaces hard to read. The judgments concern visible features at this resolution. No automatic pass was changed.

### Held-out cost

| Workflow | Calls | Input + output tokens | Inference elapsed | Inference CPU | Checker CPU |
| --- | ---: | ---: | ---: | ---: | ---: |
| Inventory | 55 | 42,168 + 4,121 | 1,474.287 s | 2,741.848 s | 117.581 s |
| Review | 55 | 42,168 + 4,121 | 1,515.023 s | 2,779.926 s | 118.030 s |

The full run took 3,216.075 s on a shared host. Each workflow retried 25 times without gaining a delivery. Those retries cost 20,868 input tokens and 1,800 output tokens per workflow. No attempt was interrupted. The team kept prompts separate until the [planner freeze](https://github.com/vaishakh3/riffglass/commit/96eb152ee1257913542ef200b6f427f44bb42815) in a shared checkout. There was no external blinding. These results describe that revision. Later readers need fresh test language for any claim about generalization.

## Verify the evidence

The [frozen runner](https://github.com/vaishakh3/riffglass/blob/96eb152ee1257913542ef200b6f427f44bb42815/benchmarks/authoring/run-study.mjs) recorded each attempt. Verification against the original journals reproduced model inputs, grammars, plans and source for all 27 development and 110 held-out calls. It checked 135 development and 550 held-out sample hashes. Public reports omit intermediate files. To check the saved results, media and [reference](../fixed/pilot.json) from the repository root, run

```sh
d=docs/release/agent-proof/fixed-15
node benchmarks/authoring/study-summary.mjs "$d/pilot.json" "$d/holdout.json"
RIFFGLASS_MEDIA_TEST=1 node --test test/fixed-fifteen.test.mjs
```
