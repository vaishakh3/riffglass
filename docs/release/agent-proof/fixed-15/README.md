# Fixed inventory with Qwen2.5 Coder 1.5B

## Development results

**Review passed 9/9 trials by accepting all nine existing drafts unchanged. Independent placement passed 0/9.** The same three familiar designs had already passed [without a model](../fixed/). This run shows what the host supplied. It gives no evidence that the model improved the drafts.

[Raw development results](pilot.json) · [Registered protocol](https://github.com/vaishakh3/riffglass/blob/96eb152ee1257913542ef200b6f427f44bb42815/docs/release/agent-proof/README.md#fixed-inventory-protocol) · [Frozen prompts and grammar](https://github.com/vaishakh3/riffglass/blob/96eb152ee1257913542ef200b6f427f44bb42815/benchmarks/authoring/grounded.mjs)

| Workflow | First pass | Final pass | Calls | Input tokens | Output tokens | Median tokens per trial |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Inventory | 0/9 | 0/9 | 18 | 10,739 | 313 | 1,232 |
| Review | 9/9 | 9/9 | 9 | 5,496 | 18 | 611 |

The [reader](https://github.com/vaishakh3/riffglass/blob/96eb152ee1257913542ef200b6f427f44bb42815/src/brief.mjs) fixed the shapes, counts, colors and overall height in both workflows. **Inventory** asked the model to choose sizes, attachment points and directions. **Review** also showed it a complete layout and allowed `[]` to accept it. The review prompt and grammar both changed. All three briefs parsed, so neither workflow used the fallback that asks the model for the full parts list and proportions.

## What changed

![The top three rows show misplaced pieces. The bottom row shows an assembled harbor float, bench and wayfinding sign.](pilot-views.png)

The columns show the float, bench and sign at frame 0. Rows show final inventory attempts for seeds 17, 43 and 83, then review at seed 17. The other two review seeds reproduced those same pictures.

- All 18 inventory answers changed every group’s size or placement relative to the unshown draft. All compiled and turned, but every part center stayed at height zero. The cylinders never stacked, both bench supports sat beside the seat, and the signpost lay level with the board. All nine retries repeated the original answer exactly.
- Every review answer was `[]`. None supplied a replacement layout, identical or changed. The resulting plans, source, GLBs, five sampled frames and render digests matched the three zero-call references. In unblinded inspection the float tab turns out of view, the bench legs overlap end-on and the signboard sits above the post.

## Review deliveries

| Prop | Identical to the reference | Actual 1.5B run |
| --- | --- | --- |
| Float | [Source](../fixed/buoy.rg) · [GLB](../fixed/buoy.glb) | [MP4](buoy.mp4) |
| Bench | [Source](../fixed/stool.rg) · [GLB](../fixed/stool.glb) | [MP4](stool.mp4) |
| Sign | [Source](../fixed/signal.rg) · [GLB](../fixed/signal.glb) | [MP4](signal.mp4) |

Each film has 48 frames at 320 × 180, 24 fps and a silent stereo track. Encoded MP4 bytes differ from the reference. All three seeds produced identical files for each prop within this run.

## Measurement and scope

| Workflow | Median first scene | Median trial | Total inference | Inference CPU | Checker CPU |
| --- | ---: | ---: | ---: | ---: | ---: |
| Inventory | 22.862 s | 49.060 s | 403.999 s | 666.174 s | 34.983 s |
| Review | 22.238 s | 25.662 s | 187.012 s | 319.106 s | 43.434 s |

The first prompts required 5,121 input tokens for inventory and 5,496 for review across nine trials each. Retrying inventory added 5,618 input and 153 output tokens. Trial totals include feedback and checking. The full run took 679.891 s on a shared Linux host with two model threads. Checker CPU covers the Node worker. CPU time can exceed elapsed time. Billing and cache counts were unavailable.

The run used Q4_K_M weights, node-llama-cpp 3.22.4, fresh contexts and alternating order. It used no live vision or human edits. The three products informed the design of the reader. Repeated seeds measure these same products, so keep this pilot separate from tests on new language and objects.

## Verify the evidence

The [frozen runner](https://github.com/vaishakh3/riffglass/blob/96eb152ee1257913542ef200b6f427f44bb42815/benchmarks/authoring/run-study.mjs) recorded each attempt. Verification against the original journals reproduced all 27 model inputs, grammars, layouts and source files, and checked 135 sampled-frame hashes. The public report omits those intermediate files. To check the saved results, media and [reference](../fixed/pilot.json) from the repository root, run

```sh
node benchmarks/authoring/study-summary.mjs docs/release/agent-proof/fixed-15/pilot.json
RIFFGLASS_MEDIA_TEST=1 node --test test/fixed-fifteen.test.mjs
```
