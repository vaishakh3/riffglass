# Which sign should move?

The 7B model correctly computed **−0.30 m** for the top teal sign. It moved the bottom one. Both signs had the same paint, width and horizontal position in the [part sheet](../../../javascript-api.md#edit-one-named-part-with-a-measurement). The [source](../../../../benchmarks/authoring/field-trials/Wayfinder.rg) in the same prompt placed `quay` at 1.42 m and `garden` at 0.70 m. The heights were fixed, so neither appeared on the sheet.

Across two new assets the named part interface tied typed controls at **5/12** verified edits on 7B and managed **1/12** on 1.5B. Neither model correctly refused a single unsafe or impossible request with the part interface. Neither met the [registered improvement rule](../../../../benchmarks/authoring/field-trials/PROTOCOL.md#judge-and-reporting).

[16 requests and expected values](requests.json) · [96 first responses and scores](answers.json) · [Freight](../../../../benchmarks/authoring/field-trials/Freight.rg) · [Wayfinder](../../../../benchmarks/authoring/field-trials/Wayfinder.rg)

## Exact edits and explicit refusals

Each model saw every request once per interface. Each asset contributed six edits and two refusals. Typed uses IDs and absolute values. Annotated adds the correct part and field next to each ID. Part uses named fields, units and optional deltas. All three include the full source. The independent requests were recorded after the engine freeze and before generation.

| Model | Interface | Freight edits /6 | Wayfinder edits /6 | Edits /12 | Freight refusals /2 | Wayfinder refusals /2 | Wrong proposals /16 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1.5B | Typed | 0 | 0 | 0 | 1 | 1 | 1 |
| 1.5B | Annotated | 0 | 0 | 0 | 1 | 0 | 0 |
| 1.5B | Part | 0 | 1 | 1 | 0 | 0 | 0 |
| 7B | Typed | 2 | 3 | 5 | 0 | 0 | 5 |
| 7B | Annotated | 1 | 3 | 4 | 0 | 0 | 5 |
| 7B | Part | 3 | 2 | 5 | 0 | 0 | 4 |

A verified edit changed only the intended literal, with the expected effects on both exports. Checks included stale revisions, four matched preview views, geometry, palette, the Khronos validator and Three.js GLB readback. A refusal required an explicit `null`. A wrong proposal is a syntactically acceptable patch that failed the brief. **No wrong proposal was applied.** Only exact answers advanced to a temporary edited project.

- **1.5B** gained edit 05, painting the lower sign, against both other interfaces. It lost refusals 08 and 11 against typed and 11 against annotated. Thirty responses were malformed. Part 16 exhausted all 1,200 output tokens.
- **7B** gained edits 12 and 16 against typed, plus 13 against annotated. It lost 02 and 05 against each. The latter was interrupted. All 15 completed part responses had a valid envelope. Of the 11 completed edits, five picked a wrong field or part, one omitted units and five passed.
- Of 14 wrong proposals on 7B, seven came from refusal requests. All three interfaces proposed edits on 04 and 14 despite explicit instructions to preserve a dependent export. The benchmark supplied no hidden locks. A host that knows an export must stay unchanged can pass `preserveTargets` independently of the model. A blocked proposal still scores a miss.

The [report](answers.json) gives all gains, losses, common passes, common failures and pending IDs per target and model, including annotated versus typed. No IDs remain pending. With only 12 paired edits, two related assets and one seed, this study cannot separate the effects of vocabulary, unit arithmetic, available choices and prompt length. As a scale reference, Wilson 95% intervals for 0, 1, 4 and 5 of 12 are 0–24%, 1–35%, 14–61% and 19–68%. The tasks were deliberately chosen. Those intervals do not estimate general creative success.

## Tokens and time

Local Qwen2.5-Coder-Instruct Q4_K_M, CPU, two threads, one fresh context per turn. Counts use the model tokenizer with the full prompt and answer. Wall time sums observed per-turn milliseconds, excluding setup between calls. No billing or cache meter was available.

| Model | Interface | Normal stops /16 | Valid tuple or null | Matching edit fields /12 | Input | Output | Wall seconds |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1.5B | Typed | 16 | 9 | 2 | 26,966 | 213 | 615.179 |
| 1.5B | Annotated | 16 | 5 | 1 | 28,390 | 248 | 623.088 |
| 1.5B | Part | 15 | 3 | 2 | 24,902 | 1,465 | 655.864 |
| 7B | Typed | 16 | 13 | 6 | 26,966 | 236 | 3,743.129 |
| 7B | Annotated | 16 | 14 | 8 | 28,390 | 234 | 3,986.699 |
| 7B | Part | 15 | 15 | 6 | ≥23,452 | ≥201 | ≥3,370.377 |

A host interruption left the 13th reservation on 7B with no answer. After confirming the old process had exited, the operator set aside its abandoned lock and resumed the same journal. The first 12 results were replayed. Trial 05 part remained a miss, with unknown counters and no retry. For **cost only**, the same 15 observed requests across all three 7B arms used 25,384 / 26,719 / 23,452 input tokens and 219 / 217 / 201 output tokens in table order. Part saved 7.6% of prompt tokens against typed on those rows. On 1.5B the output overrun reduced the total token saving against typed to 3.0%.

## Reproduce the grading

Use Node 24.22.3. The reporter loads trusted modules from the indicated checkout. Both original journals and the public replay were verified. The published responses permit independent grading without weights. They cannot authenticate original clocks, private streams or inference.

```sh
trial=docs/release/agent-proof/fields
engine=$(mktemp -d)
git archive 51d8ab166f11c83d49d17e388de3b38d85de5237 | tar -x -C "$engine"
(cd "$engine" && npm ci --ignore-scripts)
node benchmarks/authoring/field-report.mjs --engine "$engine" \
  --requests "$trial/requests.json" --verify "$trial/answers.json"
```

See the [original protocol](../../../../benchmarks/authoring/field-trials/PROTOCOL.md#reproduce-and-audit) for generation settings and the [report adapter](../../../../benchmarks/authoring/field-report.mjs) for engine, freeze, request and plan hashes. These examples are now exposed. The [next test](../../../../benchmarks/authoring/field-choice-trials/PROTOCOL.md) generates two new replies per request to isolate the effect of a restricted grammar. Separately, [replacing source with a spatial table](../space/) reduced accuracy on two new assets.
