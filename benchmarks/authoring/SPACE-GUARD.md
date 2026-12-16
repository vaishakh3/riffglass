# Checking an edit to one of two matching parts

Run `node benchmarks/authoring/space-guard.mjs` from the repository root. Use `node --test test/space-guard.test.mjs` to verify the counts.

The [example](space-guard.mjs) opens temporary copies of the [published stereo and oven](../../docs/release/agent-proof/space/bundle.json). It simulates a user choosing a navy box by its pre-edit paint and local direction. The host supplies [`requirePart`](../../docs/javascript-api.md#check-a-part-selection) independently of each proposed tuple. For example, item 1 selects the leftmost navy box. Using only the shape would also include a fixed handle post farther left.

Each of 12 requests gets all six editable part and field combinations. The requested field gets the requested value on either twin. Other fields get a valid alternative. The eight supported edits each get one extra wrong value on the intended field. Every proposal is tested against the unchanged source.

All 80 synthetic probes pass without restrictions. Export locks block 12. The part check blocks 36 more, including all 18 remaining wrong-twin substitutions on supported edits. Both requests for two changes omit the direction, so two matching boxes cause an ambiguity refusal. A host must still check whether a request needs several edits.

The part check alone keeps all eight intended edits, 16 wrong fields and eight wrong values on the correct part. Run `node --test test/space-change.test.mjs test/part-change.test.mjs` to repeat the same probes with [`requireChange`](../../docs/javascript-api.md#check-a-part-selection).

| Cumulative constraints | Proposals left | Intended edits left |
| --- | ---: | ---: |
| Valid part tuple | 80 | 8 |
| Protect other exports | 68 | 8 |
| Match the part | 32 | 8 |
| Match the field | 16 | 8 |
| Match the resulting value | 8 | 8 |

A trusted host must supply the field and measurement independently. For instance, when the user has entered `120 mm` as a diameter in a form, the host can require `["diameter", "120mm"]`. A radius of `6cm` passes and `12cm` fails. Copying the model’s own proposed value into the constraint would defeat the check. These counts come from deliberately chosen substitutions, with no new model calls. The [original study](../../docs/release/agent-proof/space/) scores are unchanged.
