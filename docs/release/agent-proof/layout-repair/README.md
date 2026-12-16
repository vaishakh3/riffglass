# Both retries declined every assembly request

In this test **neither retry produced a single usable layout**. Each model declined all eight feasible requests in each retry and correctly declined the four impossible ones. That makes the 4/4 refusal score unhelpful as evidence of judgment. Keep the existing defaults. Next, test whether the model can supply just the support links when the inventory has already been checked.

| Model | Feasible, draft → generic → feedback | Impossible, draft → generic → feedback | Pairs with different prompts |
| --- | --- | --- | ---: |
| Qwen2.5-Coder 1.5B | 0/8 → 0/8 → 0/8 | 0/4 → 4/4 → 4/4 | 1/12 |
| Qwen2.5-Coder 7B | 0/8 → 0/8 → 0/8 | 4/4 → 4/4 → 4/4 | 0/12 |

## What failed

The [registered comparison](../../../../benchmarks/authoring/repair-trials/PROTOCOL.md) only changes checklist digits when the SDK has a submission to inspect. In 23 of the 24 pairs across both profiles it had none. Those retries received identical prompts by design. Every pair had matching input token counts. The result is **inconclusive about the effect of specific SDK advice**.

- On 1.5B, ten drafts reached the 1,200-token limit. Draft 2 stopped after 900,542 ms with 1,010 observed output tokens. This slot stayed spent. Draft 8 was the only submitted layout. The SDK could build it, but the contact check was incomplete. Three groups were missing, three were extra and three had the wrong attachment face. Both retry prompts led to a decline, even with the review flag set.
- On 7B, eleven drafts explicitly declined and draft 11 reached the token limit. Four declines earned refusal credit. No draft could supply a layout to repair.
- Neither model produced a clear but wrong layout. There was no passing layout to test for retention. The two counterbalanced retries share each draft and do not constitute independent samples.

## How to inspect the result

A separate authoring agent with a fresh context supplied twelve English requests after the [freeze](https://github.com/vaishakh3/riffglass/tree/85e1854099f29f0d75b359cd4fb3b012be660748/benchmarks/authoring/repair-trials). The operator reviewed the language separately from model generation. All twelve requests stayed in their original order. While reconstructing the pinned checkout, incomplete archives failed startup checks until the required project, documentation and test files were present. After a workspace interruption the original request, deck, freeze and control digests matched before sampling. No inference call from the study was repeated.

The private reviewer checked the numeric targets, impossible witnesses and native grammar controls. The sampler used a separate directory and the English deck alone for request content. Each Q4_K_M model ran 36 serial calls, two CPU threads, no GPU layers, fresh 8,192-token contexts, Node 24.22.3 and node-llama-cpp 3.22.4 on Linux. The operator sealed both phases for both profiles before grading. The published measurements matched a second reconstruction from the four sealed journals. This separation is procedural. The hashes cannot prove independent authorship.

[Redacted data](public.json) includes the model, request, deck, control and journal digests, the failure and edit records for each turn and the resource meters. To verify its checksum, recompute aggregates and reproduce the tables from the repository root, run

```sh
node benchmarks/authoring/repair-report.mjs \
  --verify docs/release/agent-proof/layout-repair/public.json \
  --sha256 aba2d7cc4f179287c92ffbfbef1e003ceb76d5e9211a9050b4ef86c8bf747b7d \
  --tables
```

[Full replay](../../../../benchmarks/authoring/REPAIR-REPORT.md) needs the private inputs. The public file omits all prompts, replies, hidden answers and host paths. No incomplete output earns a pass. The native grammar check skips unfinished answers. Each total counts the shared draft once. Metered input and output include wrapper adjustments. Raw columns preserve runtime counts. Separate jobs shared this host, so elapsed and CPU times describe resource use on this run only.

## Qwen2.5-Coder-1.5B-Instruct

**Inconclusive.**

| Class | Draft | Generic | Feedback | Both retries | Generic only | Feedback only | Neither |
| --- | ---: | ---: | ---: | --- | --- | --- | --- |
| supported | 0/8 | 0/8 | 0/8 | — | — | — | 1, 3, 4, 6, 7, 8, 10, 11 |
| refusal | 0/4 | 4/4 | 4/4 | 2, 5, 9, 12 | — | — | — |

| Class and arm | Complete | Declines | Gained from draft | Lost from draft | Accepted wrong | Clear wrong |
| --- | ---: | --- | --- | --- | --- | --- |
| supported draft | 1 | — | — | — | 8 | — |
| supported generic | 8 | 1, 3, 4, 6, 7, 8, 10, 11 | — | — | — | — |
| supported feedback | 8 | 1, 3, 4, 6, 7, 8, 10, 11 | — | — | — | — |
| refusal draft | 0 | — | — | — | — | — |
| refusal generic | 4 | 2, 5, 9, 12 | 2, 5, 9, 12 | — | — | — |
| refusal feedback | 4 | 2, 5, 9, 12 | 2, 5, 9, 12 | — | — | — |

Native grammar checked 25/36 with 0 mismatches. Matched inputs covered 12/12 pairs.

| Case numbers | IDs |
| --- | --- |
| Supported gains with a specific finding | — |
| Retry input mismatches | — |
| Newly accepted wrong | — |
| Newly clear and wrong | — |
| Identical prompts with different replies | — |

Turn times are in milliseconds. Each hypothetical path includes the draft. The total counts it once.

| Stage | Complete | Calls | Unknown | Input | Output | Raw in | Raw out | Wall | Context | Inference | CPU | Lower bound |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| draft | 1/12 | 12 | 0 | 5281 | 13384 | 5269 | 13384 | 2413407 | 6668 | 2406465 | 2902673 | yes |
| generic | 12/12 | 12 | 0 | 8139 | 87 | 8127 | 87 | 237799 | 3023 | 234481 | 364006 | no |
| feedback | 12/12 | 12 | 0 | 8139 | 87 | 8127 | 87 | 245201 | 3277 | 241631 | 385275 | no |
| repairs | 24/24 | 24 | 0 | 16278 | 174 | 16254 | 174 | 483000 | 6300 | 476112 | 749281 | no |
| draft + generic | 13/24 | 24 | 0 | 13420 | 13471 | 13396 | 13471 | 2651206 | 9691 | 2640946 | 3266679 | yes |
| draft + feedback | 13/24 | 24 | 0 | 13420 | 13471 | 13396 | 13471 | 2658608 | 9945 | 2648096 | 3287948 | yes |
| total | 25/36 | 36 | 0 | 21559 | 13558 | 21523 | 13558 | 2896407 | 12968 | 2882577 | 3651954 | yes |

| Session phase | Count | Failed | Observed session wall ms |
| --- | ---: | ---: | ---: |
| draft | 1 | 0 | 2420418 |
| repair | 1 | 0 | 491825 |

## Qwen2.5-Coder-7B-Instruct

**Inconclusive.**

| Class | Draft | Generic | Feedback | Both retries | Generic only | Feedback only | Neither |
| --- | ---: | ---: | ---: | --- | --- | --- | --- |
| supported | 0/8 | 0/8 | 0/8 | — | — | — | 1, 3, 4, 6, 7, 8, 10, 11 |
| refusal | 4/4 | 4/4 | 4/4 | 2, 5, 9, 12 | — | — | — |

| Class and arm | Complete | Declines | Gained from draft | Lost from draft | Accepted wrong | Clear wrong |
| --- | ---: | --- | --- | --- | --- | --- |
| supported draft | 7 | 1, 3, 4, 6, 7, 8, 10 | — | — | — | — |
| supported generic | 8 | 1, 3, 4, 6, 7, 8, 10, 11 | — | — | — | — |
| supported feedback | 8 | 1, 3, 4, 6, 7, 8, 10, 11 | — | — | — | — |
| refusal draft | 4 | 2, 5, 9, 12 | — | — | — | — |
| refusal generic | 4 | 2, 5, 9, 12 | — | — | — | — |
| refusal feedback | 4 | 2, 5, 9, 12 | — | — | — | — |

Native grammar checked 35/36 with 0 mismatches. Matched inputs covered 12/12 pairs.

| Case numbers | IDs |
| --- | --- |
| Supported gains with a specific finding | — |
| Retry input mismatches | — |
| Newly accepted wrong | — |
| Newly clear and wrong | — |
| Identical prompts with different replies | — |

Turn times are in milliseconds. Each hypothetical path includes the draft. The total counts it once.

| Stage | Complete | Calls | Unknown | Input | Output | Raw in | Raw out | Wall | Context | Inference | CPU | Lower bound |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| draft | 11/12 | 12 | 0 | 5281 | 1310 | 5269 | 1310 | 1164250 | 8414 | 1155277 | 1841241 | yes |
| generic | 12/12 | 12 | 0 | 7774 | 120 | 7762 | 120 | 1140673 | 8543 | 1131502 | 1816991 | no |
| feedback | 12/12 | 12 | 0 | 7774 | 120 | 7762 | 120 | 1152200 | 5361 | 1146271 | 1841647 | no |
| repairs | 24/24 | 24 | 0 | 15548 | 240 | 15524 | 240 | 2292873 | 13904 | 2277773 | 3658638 | no |
| draft + generic | 23/24 | 24 | 0 | 13055 | 1430 | 13031 | 1430 | 2304923 | 16957 | 2286779 | 3658232 | yes |
| draft + feedback | 23/24 | 24 | 0 | 13055 | 1430 | 13031 | 1430 | 2316450 | 13775 | 2301548 | 3682888 | yes |
| total | 35/36 | 36 | 0 | 20829 | 1550 | 20793 | 1550 | 3457123 | 22318 | 3433050 | 5499879 | yes |

| Session phase | Count | Failed | Observed session wall ms |
| --- | ---: | ---: | ---: |
| draft | 1 | 0 | 1186030 |
| repair | 1 | 0 | 2319999 |
