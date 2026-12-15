# A new clock exposed a regression

**The editor lost one correct edit and gained none.** The [registered test](README.md) required at least six gains, no losses, no wrong proposals and 18 correct refusals. Only the last two requirements passed.

| One change to Waymark | [Earlier SDK](https://github.com/vaishakh3/riffglass/tree/0ad626bbf547fcdb494f896a56546b530f9d00b6) | [Frozen candidate](https://github.com/vaishakh3/riffglass/tree/2a6182351e9323838bff4033812bc531cc70ed98) |
| --- | ---: | ---: |
| Direct wording | 11/14 | 11/14 |
| Conversational wording | 2/14 | 1/14 |
| With context | 0/14 | 0/14 |
| All supported edits | 13/42 | 12/42 |
| Required refusals | 18/18 | 18/18 |
| All correct decisions | 31/60 | 30/60 |

Each SDK proposed only correct edits. Every other response was a refusal. Twelve edits worked in both versions and 29 worked in neither. Results by export were 5→4 for the object and 4→4 for each film, out of 14 edits apiece. Neither version produced a compilation error, changed an unrelated control or missed an affected export. Both refused all six blocked requests in each style.

The single regression came from a check against relative changes. It also rejected an absolute negative angle in a noun phrase. Permit an explicit destination when the full property, value and unit agree. Keep rejecting displacements, conflicting clauses and changes that violate a preservation request. Any later replay here measures development on familiar wording.

## Evidence and limits

An independent AI writer received the control vocabulary, initial values, reachability and interpretation rules. It wrote a synthetic set without reading the project, parser or prior trials. The set was sealed by [digest](inputs.sha256) before the SDK, example, evaluator and rule were committed at [2a61823](https://github.com/vaishakh3/riffglass/tree/2a6182351e9323838bff4033812bc531cc70ed98/docs/examples/waymark). The wording stayed hidden from the implementer through the first measurement. This is procedural separation on one machine. The editor is deterministic. This test measures offline selection and recompilation on one project, with no model inference, visual rating or rendering.

On 15 December 2026, two incomplete extractions of the frozen checkout failed to load example imports. Both failures happened before any turn was reserved. The completed extraction added the required examples from the same revision. Node 24.22.3 then recorded 120 proposals or refusals and 240 journal events. There were no retries. The original verifier replayed the report and journal. A separate [audit command](../../../../../benchmarks/authoring/verify-waymark.mjs) also matched all 240 events and the failed goal. Aggregate resolver time after load was 137.75 ms and 185.62 ms respectively. Other jobs shared this host.

The prompts, key, responses and attempt log remain private. The public hashes can identify a copy but cannot reproduce the score by themselves. With authorized local copies, set `HELD` to the directory with the three original inputs, `REPORTS` to the directory with `initial.json` and its adjacent `.attempts.jsonl`, and `ORIGINAL` to the [four original files](https://github.com/vaishakh3/riffglass/tree/2a6182351e9323838bff4033812bc531cc70ed98/docs/examples/waymark). Later versions of Waymark changed the lettering and shadows.

```sh
node benchmarks/authoring/verify-waymark.mjs \
  --held "$HELD" --reports "$REPORTS" --project "$ORIGINAL"
```

Without private files, `node --test test/waymark-direction.test.mjs` runs the public synthetic scoring, refusal, tampering and replay tests. The [example](../../../../examples/waymark/) and its [clock tests](../../../../../test/waymark.test.mjs) are independent of the private data.

## Later replay

After the first result was visible, we checked [a later parser](https://github.com/vaishakh3/riffglass/tree/ff341888f7effc6f1e05b906b059523cd1ef53b6) against the same original project, wording and keys. It handled 13/14 direct requests and 6/14 conversational requests, up from 11 and 1 on the frozen candidate. It still missed every contextual request. Seven edits improved and none regressed. All 18 refusals passed. There were no wrong proposals.

These 19/42 edits are a development result. The initial registered failure stands. Only the aggregates are published for the private requests. The [public replays](../REPLAY.md#a-later-check-of-signed-measurements) cover three other sets.
