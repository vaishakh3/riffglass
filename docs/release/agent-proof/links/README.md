# Neither decoder produced an assembly

**Both models declined every request**, including all six designs they could have built. Each earned credit for both impossible requests. An unconditional decline achieves the same score. With zero successful assemblies, the cost of producing one is undefined. Keep the existing defaults.

| Qwen2.5-Coder-Instruct | Builds with JSON | Builds with links | Correct refusals with JSON | Correct refusals with links | Decisions changed |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1.5B | 0/6 | 0/6 | 2/2 | 2/2 | 0/8 |
| 7B | 0/6 | 0/6 | 2/2 | 2/2 | 0/8 |

## What the test isolated

The [previous trial](../layout-repair/) rarely produced a draft for the SDK to inspect. This time a reviewer supplied the parts list. Each model saw eight new instructions twice, once with a grammar that required the [full JSON layout](../../../javascript-api.md#arrange-parts-by-name) and once with one [attachment line per group](../../../javascript-api.md#link-a-reviewed-parts-list). Both allowed an explicit decline. The prompt, inventory and generation settings matched within each pair. Order alternated between pairs.

The grammars fixed all approved attributes, including sizes and colors. The model chose the root, supports, faces and row axes. The [protocol](../../../../benchmarks/authoring/link-trials/PROTOCOL.md) caps a complete JSON reply at 602 ASCII bytes and links at 154. No model reached the part of the reply where those formats differ.

For each model the two formats failed the same six supported cases and passed the same two refusal probes. Neither gained or lost a pass. All 16 calls completed with valid syntax, matching paired input counts and native grammar acceptance. No submission reached SDK review, contact checks, repaint or GLB verification. This leaves field accuracy unmeasured. There were no malformed or incomplete submissions and no SDK-accepted errors.

The registered efficiency test required at least four designs to succeed in both formats. It also required lower output tokens, total tokens and turn time per successful assembly both on those shared successes and across all eight requests. **The comparison is inconclusive for each model.** The next useful experiment is to test whether the model can identify which requests are feasible before it has to serialize any attachments. Count false refusals and accepted contradictions separately. Charge any extra call to the final result.

## Cost of all eight calls in each format

Times are milliseconds. Turn wall time includes grammar preparation and excludes model startup and offline judging. Inference CPU time can exceed elapsed time on two threads.

| Model | Format | Input | Output | Raw in | Raw out | Turn wall | Context | Inference | Inference CPU |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1.5B | JSON | 2,506 | 24 | 2,498 | 24 | 166,689 | 5,804 | 160,592 | 206,989 |
| 1.5B | Links | 2,506 | 24 | 2,498 | 24 | 156,172 | 3,656 | 152,273 | 190,889 |
| 7B | JSON | 2,506 | 24 | 2,498 | 24 | 488,922 | 10,244 | 478,320 | 770,777 |
| 7B | Links | 2,506 | 24 | 2,498 | 24 | 501,232 | 4,114 | 496,628 | 792,868 |

The binding counts the last input token under generation. The runner adds one to raw input on each of these calls and retains the generated-token count. Each row therefore costs 2,530 corrected tokens, or 1,265 per credited refusal when charging the six failed builds too. Every cost per successful assembly is `null` in the [redacted measurements](summary.json).

| Model | Startup | Sum of turn times | Session including startup and host work |
| --- | ---: | ---: | ---: |
| 1.5B | 10,003 | 322,861 | 338,058 |
| 7B | 23,905 | 990,154 | 1,031,012 |

Each model ran once with Q4_K_M weights, seed 17, two CPU threads, zero GPU layers, serial calls and fresh 8,192-token contexts. Other jobs shared the host. The elapsed times describe that run alone.

## Record of the run

All times are UTC on 16 December 2026.

- **15:52:56** — The operator froze [the implementation](https://github.com/vaishakh3/riffglass/tree/7c20d1b00d0fa10718615e67daf1cf9915b943de/benchmarks/authoring/link-trials), prompts, limits and tests. A separate authoring agent in a fresh context received only the [author contract](../../../../benchmarks/authoring/link-trials/AUTHORS.md) and the public sizing rules.
- **15:58:16** — The author sealed all eight requests. Before sealing, the author revised one root to meet the chain requirement, clarified centering in two places and corrected two local checks involving a synonym and the 88% row limit.
- **15:58:36–15:59:58** — A separate reviewer completed 554 checks and eight readings for meaning without invoking the engine. The operator prepared the SDK plan at 15:59:16 and audited the native grammars at 16:00:07. The sampler saw only the reviewed inventory and instruction for each request. The keys stayed with the reviewer.
- **18:40:53–18:46:33** — The operator collected and verified 16 calls on 1.5B, then repeated the schedule for 7B at **18:48:30–19:05:43**. Both journals were sealed before scoring.
- **19:06:21** — The reviewer scored both profiles. A separate check recomputed the paired counts, flags, token and time totals, per-success costs and ratios from the anonymous records.

The projection retains positional numbers, outcomes, meters and aggregate hashes. It omits names of cases and parts, requests, answers, private keys, per-answer hashes and host paths. These records allow an arithmetic check. A full grading replay requires the private material. The hashes alone cannot establish independence.

To check the public file from the repository root, run

```sh
sha256sum docs/release/agent-proof/links/summary.json
# d28a13d66d0b830dd67cb9db1804d2e0d800d4814a0315434402982a792f06a4
```

For the frozen study, use Node 24.22.3 and locked dependencies at the linked revision. This command uses no weights. The native audit used node-llama-cpp 3.22.4.

```sh
node benchmarks/authoring/link-trials/run.mjs --freeze \
  --revision 7c20d1b00d0fa10718615e67daf1cf9915b943de | sha256sum
# 37a09eed73e1438235733e85cb6cd647acedf6cda5b052ae0edf625313ccbe75
```
