# Shorter prompts for a single edit

**No-go for both models.** The guided prompt saved 15.69% of corrected input tokens versus full source. It gained no verified edit on either model and lost three on 1.5B and one on 7B. Both models still proposed changes on requests they should have declined.

The [protocol](../../../../benchmarks/authoring/selection-trials/PROTOCOL.md#scoring-and-decisions) requires at least seven of eight guided edits, a gain with no losses, all four refusals correct, zero accepted wrongs and at least 5% fewer corrected input tokens plus a smaller combined token count. Both profiles passed the cost thresholds. All 72 calls completed with positive token counts, complete meters and native grammar acceptance.

## First-turn outcomes

Each Qwen2.5-Coder-Instruct profile saw the same eight supported edits and four required refusals once per arm. Each asset contributes four edits and two refusals. A field match requires the correct **part and field**. An accepted wrong is a proposal that the SDK allowed but the judge failed. An SDK block alone earns no refusal credit.

| Model | Arm | Field matches /8 | Verified edits /8 | Correct refusals /4 | Accepted wrongs /12 | Asset 1 edits, refusals | Asset 2 edits, refusals |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1.5B | Source | 3 | 3 | 0 | 5 | 2, 0 | 1, 0 |
| 1.5B | Excerpt | 2 | 1 | 0 | 7 | 1, 0 | 0, 0 |
| 1.5B | Guided | 1 | 0 | 1 | 6 | 0, 0 | 0, 1 |
| 7B | Source | 3 | 2 | 0 | 6 | 1, 0 | 1, 0 |
| 7B | Excerpt | 5 | 5 | 0 | 3 | 2, 0 | 3, 0 |
| 7B | Guided | 4 | 1 | 2 | 3 | 1, 1 | 0, 1 |

### Where the attempts failed

The first four columns after the arm partition failed edits by the [judge’s first reported failure](../../../../benchmarks/authoring/field-trials/protocol.mjs). A blocked edit here matched the correct field. The final column counts SDK lock declines across all 12 calls and can overlap other columns.

| Model | Arm | Wrong part or field | Wrong value | Blocked edit | Declined valid edit | Edits attempted on refusal cases | SDK lock declines |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1.5B | Source | 5 | 0 | 0 | 0 | 4 | 2 |
| 1.5B | Excerpt | 6 | 1 | 0 | 0 | 4 | 4 |
| 1.5B | Guided | 4 | 1 | 0 | 3 | 3 | 2 |
| 7B | Source | 5 | 0 | 1 | 0 | 4 | 3 |
| 7B | Excerpt | 3 | 0 | 0 | 0 | 4 | 3 |
| 7B | Guided | 2 | 0 | 3 | 2 | 2 | 0 |

The 7B excerpt passed five edits and missed all four refusals. Adding guidance lost four of those five edits. Two became SDK blocks after a field match, one became an explicit decline and one missed the field. None of the three guided 7B blocks after a field match had a lock flag. The redacted outcomes omit their exact causes.

The [case rules](../../../../benchmarks/authoring/space-trials/cases.mjs) require each asset to have one supported edit and one conflict with a preservation lock. Across arms, lock flags identify all four such requests. Guided 7B declined all four, including both supported edits. Both guided profiles attempted the two requests that required changing two controls. This pattern suggests a useful next test. It cannot establish what the models inferred.

### Paired changes

Counts are **gains / losses / both passed / both failed** for the first arm relative to the second. The last column lists ordinal IDs newly counted as accepted wrongs. [All ordinal scores and meters](summary.json) are available for inspection.

| Model | Comparison | Edits | Refusals | Newly accepted wrongs |
| --- | --- | --- | --- | --- |
| 1.5B | **Guided vs source** | 0 / 3 / 0 / 5 | 1 / 0 / 0 / 3 | 02, 11 |
| 1.5B | Excerpt vs source | 0 / 2 / 1 / 5 | 0 / 0 / 0 / 4 | 01, 02, 11 |
| 1.5B | Guided vs excerpt | 0 / 1 / 0 / 7 | 1 / 0 / 0 / 3 | None |
| 7B | **Guided vs source** | 0 / 1 / 1 / 6 | 2 / 0 / 0 / 2 | 11 |
| 7B | Excerpt vs source | 3 / 0 / 2 / 3 | 0 / 0 / 0 / 4 | None |
| 7B | Guided vs excerpt | 0 / 4 / 1 / 3 | 2 / 0 / 0 / 2 | 11 |

### Cost of all attempts

Each row includes 12 calls. Corrected input restores one token per call that emitted output. Inference CPU time can exceed elapsed time with two threads.

| Model | Arm | Raw input | Corrected input | Output | Corrected total | Wall ms | Context ms | Inference ms | Inference CPU ms |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1.5B | Source | 15,908 | 15,920 | 208 | 16,128 | 840,854 | 5,608 | 834,805 | 963,892 |
| 1.5B | Excerpt | 12,854 | 12,866 | 194 | 13,060 | 774,591 | 5,483 | 768,689 | 831,513 |
| 1.5B | Guided | 13,410 | 13,422 | 142 | 13,564 | 744,600 | 7,110 | 737,059 | 802,359 |
| 7B | Source | 15,908 | 15,920 | 165 | 16,085 | 4,093,295 | 29,291 | 4,063,137 | 5,386,573 |
| 7B | Excerpt | 12,854 | 12,866 | 168 | 13,034 | 3,085,894 | 14,188 | 3,070,835 | 4,160,604 |
| 7B | Guided | 13,410 | 13,422 | 119 | 13,541 | 3,384,625 | 22,748 | 3,360,733 | 4,479,456 |

## What to test next

Test one change at a time on newly sealed requests. First attach lock eligibility to **each** visible row, leaving valid alternatives visible. Separately test whether asking for the number of affected controls before choosing a row reduces partial edits. Track false declines on unlocked alternatives, attempts on multi-control requests and accepted wrongs. Keep the single-edit contract and report any additional calls or tokens.

These results cover two assets at one seed. The secondary excerpt result cannot replace the registered comparison. The guided prompt combined several reminders, so this pilot cannot attribute a difference to any single one or establish general accuracy, visual quality or end-to-end savings.

## Record of this run

The [public summary](summary.json) preserves all 72 decisions and meters. It omits the request text, source, solutions, model replies and local diagnostics. The private reviewer used the pinned assets and the complete sealed journals. The projection alone cannot replay the judgments.

Times below are UTC on 16 December 2026. The benchmark used Q4_K_M weights, one seed, CPU inference and two threads. Other jobs shared this machine. Use elapsed times to account for the experiment, not to rank hardware.

- **14:03:46** — Froze [the implementation](https://github.com/vaishakh3/riffglass/tree/9066ce88b2ecc22fa5fc045abf4e370f919ff30c/benchmarks/authoring/selection-trials), tests and author contracts before either assignment.
- **14:03–14:08** — A fresh model author saw only the frozen asset brief, public syntax and the operator's clarification. The operator initially gave the wrong argument form for `merge`. The first sealed models failed the compiler preflight at 14:07. The author corrected only the four missing brackets to use the array form. The replacement was sealed and passed preflight at 14:08:03. No requests or trials existed at that point.
- **14:08:17–14:10:04** — A separate fresh request author saw just the two accepted assets, request contract and field meanings. A separate reviewer and the operator checked all twelve requests with both images before creating the bundle at 14:13:49. The review used the supported 320 × 304 thumbnails after rejecting a larger size. Both authors worked without access to the sampler, previous studies or scores. These are recorded isolation practices, not a proof of model independence.
- **14:15:01–14:16:12** — Sealed the plan, schedule, deck and native grammar audit before collection. The sampler received the deck and frozen runner. Request solutions remained with the reviewer.
- **15:03:05–15:42:47** — Collected and verified 36 calls on 1.5B. **15:43:30–18:40:28** — Repeated the same schedule on 7B. Both original journals and their seals had independently verified local archives before scoring. These backups share temporary host storage. No slots were regenerated.
- **18:42:35** — Scored both reports together and retained the redacted projection. A separate check recomputed arm, per-asset and paired outcomes from all projected rows. This run is distinct from the interrupted field-choice study. None of its missing attempts were replaced.

### SHA-256 record

| Item | Digest |
| --- | --- |
| Freeze | `56afdc7bc6f989a12eba279790809b67b39c64d4571e1e33882b1714e1cd5f1a` |
| Initial asset submission | `cb3ec9e6b88753c2d8bf6bd7e7246a7a887f9463e32a43b6a965ad43fb01cfcb` |
| Corrected asset submission | `73f62cb6afbac8db849b8cf8621fda1e95117a432beb3bc96c9038e2669f5bef` |
| Successful compiler preflight | `aac7c2b2d4f5637f8f472be2e7ed35cc6f8d870320a9a732e89e1ae56195976d` |
| Request submission | `ae91d55d24db19dcc276cd0457b1b10852271e79211aa404d816e88d87f06d60` |
| Private bundle | `bba43da319bc275ebb655ffc352d681a88fabcb3a67b4348dc21c29107f84f8e` |
| Plan | `012361677c4455f9467eb101b2ec968c4eea6c8449b8632f1d81f25acbc1450a` |
| Schedule | `e849ba951bcd5d82bc1867718427a8bf3de19a2667c650f15de8c285d22179e3` |
| Deck | `ab17f06cb6fbc2ca5b615f2c9bac88078fbf5386c80748d7fbaee5433ffc9ace` |
| Grammar audit | `e93db7e657f4778b395c9a34419c7131e3eccf78175371d919830e7b3113e2ea` |
| Small report | `114f9a0d0210a6d5a2caea6d791e66a151c66276b244cffa55ed66314a66cf8b` |
| Large report | `29d7f22e30406c35103b895001b357ab8fd3f8a45f76a453a8cb2c716fb26548` |
| Redacted summary | `5d8b35aab83e854882a96efca863029111f4d5261a41e692801af4561715728c` |
