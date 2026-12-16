# Reading an assembly from plain English

**The new reader missed its target on unseen descriptions.** It built three of six requested assemblies, exactly the same three as the previous revision. It preserved both refusals. A large gain on the familiar descriptions did not carry over.

[Rules fixed before scoring](../../../../benchmarks/authoring/layout-trials/READER.md) · [Second set](reader-requests.json) · [Author’s method](reader-author.md) · [All plans, diagnostics and checks](readers.json)

| Request set | Builds before | Builds after | Refusals before | Refusals after |
| --- | ---: | ---: | ---: | ---: |
| [Familiar](requests.json) | 1/6 | 6/6 | 2/2 | 2/2 |
| [Unseen](reader-requests.json) | 3/6 | 3/6 | 2/2 | 2/2 |

No model wrote these plans. Both readers ran once on the original English, using the same deterministic engine, geometry checks and export checks as the [earlier model trials](model-trials.md). A separate agent wrote the second set without access to these implementations or their results. The six controls for each set passed before scoring. The file digest was recorded before the updated reader was committed. The implementer had only the general request contract, the digest and the result of control validation before opening this set.

## What changed

On the first set the revised reader recovered three declined requests and two wrong heights. The input used phrases like “0.84 metres high overall” and introduced supports after their dependents. When I replayed the original 44 [face and row cases](../face-trials/recheck.md) the scores and measurements matched the published report. All eight [hand-authored layout results](README.md) also stayed identical.

On the new set, both readers built **Estuary, Clockwork Bird and Incense Stand**. They passed eight required contacts, seven required gaps, one isolated repaint per asset and twelve GLB checks covering both export modes before and after each edit. Counts in this paragraph describe one run. The same inputs and outputs appear twice in the report.

Three models compiled but lost names the author put in parentheses. The seed counter needed `teeth` and `counters`, the call station needed `keys` and the footlights needed `legs` and `flames`. The assigned IDs such as `up_box` and `cylinder` would break a later edit even if the object looked right. The strict check stopped at name matching.

The relay bank exceeded 24 physical pieces. The orchard gate required one lintel to sit on two posts despite the [single-support rule](../../../../benchmarks/authoring/layout-trials/PROTOCOL.md#request-contract). Both were refused. The orchard message asked for a known group, missing the actual constraint. A refusal counted under this test can still be a poor explanation. For the older toy case, both readers rejected the unsupported word “cube” before reaching the piece limit.

## Reproduce

Use the [scoring checkout](https://github.com/vaishakh3/riffglass/tree/6d8c05c312f63ca58c40e2283081ae6ae499b9c8) for the engine with the report script and published inputs copied in, or use the revision that added this report. Use Node 24.22.3 and locked dependencies. From the checkout root, run the following on a system with a POSIX shell.

```sh
proof=docs/release/agent-proof/layout
work=$(mktemp -d)
mkdir "$work/old" "$work/new"
git archive 334598712894356a7d42ae9d231c496623df4c82 src/brief.mjs src/diagnostic.mjs | tar -x -C "$work/old"
git archive f69f41204396aa24768192afedbf3750a690fcbb src/brief.mjs src/diagnostic.mjs | tar -x -C "$work/new"
node benchmarks/authoring/layout-trials/readers.mjs "$work/old" "$work/new" "$proof/reader-requests.json" > "$work/results.json"
cmp "$work/results.json" "$proof/readers.json"
```

This is a small set with explicit colors, shapes and proportions. It gives no evidence of visual appeal or free-form generation quality. The [development replay](recheck.md) measures a later change on both published sets. It keeps the missed refusal in the results.
