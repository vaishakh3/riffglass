# Do the parts touch the requested face?

**Correct placements rose from 8/32 to 15/32.** The seven gains exceeded the target of six. The new reader kept every previous success, including eight of twelve required refusals. Both versions accepted four requests that needed clarification. Across both groups the frozen rule gives 16/44 and 23/44. After seeing these cases, the [development replay](recheck.md) reached 44/44.

[Protocol](../../../../benchmarks/authoring/face-trials/PROTOCOL.md) · [Independent prompts and expected layouts](rows.json) · [Original author notes](METHOD.md) · [Every plan, decision and contact](initial.json)

| First pass | Earlier reader | Revised reader |
| --- | ---: | ---: |
| Supported requests | 32 | 32 |
| Draft produced, compiled and evaluated | 24 | 22 |
| Parts identified and checked | 23 | 21 |
| Passed all layout checks | 8 | 15 |
| Refused a supported request | 8 | 10 |
| Required refusals | 12 | 12 |
| Deliberate refusal returned | 8 | 8 |
| Lost a previous success | | 0 |

## The seven gains

R01 puts four pins on a tall tower. Counting parts would give full credit to both plans. The earlier reader attached the innermost pin and set the others along X, with gaps of 0.333, 0.667 and 1 m. The new row follows Y. All four pins touch the left wall, with the end centers at ±0.36 m. R13, R20, R29, R33, R38 and R39 also gained. No measured contact query was incomplete.

Of the 17 remaining layout failures, ten were refusals, one never reached inspection and six had measurable errors. Across the inspected failures there were five wrong faces, two wrong row axes, two incorrect lateral placements, one crossing and one gap. Errors can overlap. “From back to front” sometimes identified two opposing surfaces instead of a single row direction.

## When to ask for clarification

R03 gives two exact counts. R25 requires an unavailable orientation. R28 puts each part strictly to the left of the other. R43 requires both zero clearance and a 2 cm gap. Each version produced a plan on all four. Even a scored refusal can be unhelpful. In R22 the reason mentions a missing color instead of incompatible directions.

An independent AI coding agent wrote the requests using only the supplied contract. We [committed the request digests, scorer and rules](https://github.com/vaishakh3/riffglass/commit/7c9850e5d39b4e53002c03ced623248dc93c0994) before opening them. Both readers ran once per case, alternating order. Scoring follows the frozen protocol. It checks signed face, axis, left or right position relative to the support, contact of each copy and separation of siblings. Its tolerances scale with geometry. It credits a deliberate `RG448` even if the wording misses the reason. The author's notes describe a stricter aspiration for explanations. The executable checks determine the numbers above.

These are synthetic prompts with box supports. The check does not score color accuracy, exact dimensions or artistic quality. Each reader used the same evaluator. Neither made model calls. Keep the [earlier development examples](../../../part-contacts.md#check-a-mounted-row) separate.

## Reproduce

From a checkout with Node 24.22.3 and locked dependencies, set these inputs and run the [protocol commands](../../../../benchmarks/authoring/face-trials/PROTOCOL.md#run).

```sh
D=docs/release/agent-proof/face-trials
(cd "$D" && sha256sum -c inputs.sha256)
CASES="$PWD/$D/rows.json"
CASES_SHA256=$(cut -d' ' -f1 "$D/inputs.sha256" | head -1)
sha256sum "$D/initial.json"
```

On Linux x64 the complete report SHA-256 was `6fbe4e81c4e0dedd6c7ca16c868566163db44baeaf219343d7daaed675c21b70`. The report includes Node version, operating system and architecture.
