# Can a model assemble the parts?

The named layout cut the number of dimensions on [hand-written examples](README.md). **Neither local model produced a working assembly** on six new requests. The change missed its [predeclared improvement test](../../../../benchmarks/authoring/layout-trials/PROTOCOL.md#scoring) for both models.

[Eight requests and keys](requests.json) · [How the author prepared them](AUTHOR.md) · [All 32 answers and scores](answers.json) · [Model instructions](../../../../benchmarks/authoring/layout-trials/cards.mjs)

| Qwen2.5 Coder Instruct | API | Valid responses¹ | Built | Correct refusals | In / out tokens² | Inference |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 1.5B | Numeric plan | 0/8 | 0/6 | 0/2 | 4,966 / 1,061 | 175.2 s |
| 1.5B | Named layout | 0/8 | 0/6 | 0/2 | 4,926 / 971 | 161.6 s |
| 7B | Numeric plan | 8/8 | 0/6 | 2/2 | 4,966 / 80 | 477.0 s |
| 7B | Named layout | 5/8 | 0/6 | 1/2 | 4,926 / 733 | 638.4 s |

¹ An explicit decline is structurally valid. It fails a build request. A malformed answer always fails. No submitted assembly matched the required fields, so compilation, contacts, repaint, export and visual review of generated models were unreachable. The six independent reference plans passed those programmatic checks before inference.

² Each row combines all eight requests. The same English brief, system message, arithmetic rules and JSON grammar went to each API. Only the interface description differed. The grammar ensured JSON structure and supplied no field names. Every turn used a fresh context, one attempt and seed 17. [Runner and budgets](../../../../benchmarks/authoring/layout-trials/PROTOCOL.md#controlled-comparison) were identical for the two Q4_K_M profiles. All 32 calls completed. None was interrupted or unmetered. Elapsed session times were 350.1 and 1,152.5 seconds respectively, including setup and validation. Other work shared the Linux CPU. Timings describe these runs. Cache usage and monetary cost are unknown.

## What went wrong

The 1.5B model returned malformed objects on every request. In its first layout it returned only two of four groups, invented a support called `flat_box` and used `x` as a face. **All eleven non-decline layout answers across both profiles omitted `proportion`.** That field decides which dimensions the SDK should compute. An example and a grammar that supplies field names are worth testing separately. Neither would guarantee the right parts or relationships.

The 7B model declined ten of twelve build requests, including all six numeric plans. It correctly declined both versions of the circular lantern. It declined the numeric plan for the over-budget toy, but its layout answer missed the schema. This is one lost refusal and no new successes. These results describe two local profiles on structured English briefs with no feedback. They cannot establish general model capability or a comparison with another engine.

## Replay the published responses

Use Node 24.22.3. From a checkout with locked dependencies installed, unpack the trusted engine used for the trial into a separate directory. The reporting tool reads and executes modules from that directory.

```sh
trial=docs/release/agent-proof/layout
engine=$(mktemp -d)
git archive 6d6c24794f44b54cbd7cb2853e975e8d95216659 | tar -x -C "$engine"
(cd "$engine" && npm ci --ignore-scripts)
node benchmarks/authoring/layout-report.mjs --engine "$engine" \
  --requests "$trial/requests.json" --verify "$trial/answers.json"
```

The [report tool](../../../../benchmarks/authoring/trial-report.mjs) checks the frozen source, request bytes, prompts, reference plans, response scores and totals. Both original journals were also verified against this report. Replaying the published file alone cannot authenticate private streams, original clocks or meters. To rerun inference, follow the [original run instructions](../../../../benchmarks/authoring/layout-trials/PROTOCOL.md#run-and-verify) inside the frozen checkout with a separate output directory. These inputs are now public development material.
