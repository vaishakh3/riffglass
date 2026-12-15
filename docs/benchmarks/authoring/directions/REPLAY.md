# Replay the public D1–D3 directions

This regression check compares the current SDK with the [published post hoc replay](templates/RECHECK.md).
All requests were available during development. Gains describe these same English prompts and projects.
They give no estimate of performance on new requests or of visual quality.

| Condition | Strict edits at [6553f11](templates/recheck.json) | Correct refusals |
| --- | ---: | ---: |
| [D1 Breeze](requests.json) | 36/40 | 20/20 |
| D1 with aliases and choices removed | 10/40 | 20/20 |
| [D2 Campaign and Workshop](transfer/requests.json) | 33/48 | 16/16 |
| [D3 starters](templates/requests.json) | 22/48 | 16/16 |

Run from the repository root after `npm ci`. Use fresh paths for `--out` and `--rows`. Omit both for a console summary.

```sh
node --expose-gc benchmarks/authoring/replay-public-directions.mjs --out public.json --rows decisions.json
node --expose-gc benchmarks/authoring/replay-public-directions.mjs --verify public.json
```

Each of 188 distinct requests gets one call per condition. The two Breeze conditions share 60 requests,
giving 248 decisions. Identify each by condition and original ID, such as `D2 D23`.
The [Breeze](../../../../benchmarks/authoring/directions.mjs) and [transfer](../../../../benchmarks/authoring/transfer.mjs)
scorers check the typed answer, original span, recompiled overlay, other controls and affected exports.
Only an explicit valid decline counts as a correct refusal.

The [replay](../../../../benchmarks/authoring/replay-public-directions.mjs) checks pinned inputs and compares
each decision against the published missed edits and failed refusals. It exits unsuccessfully on a lost
success, failed refusal, wrong or unsafe proposal, missing reply or exception. A previously missed edit
that still gets a valid decline remains a miss. The JSON lists IDs for each outcome. Categories can overlap.
The optional decision log contains the untimed rows per condition. Each `rowsSha256` hashes
`JSON.stringify(rows)` for that array. Verification reruns the SDK and compares the complete report,
including SDK and evaluator digests.

## A later check of signed measurements

The [revised parser](https://github.com/vaishakh3/riffglass/tree/ff341888f7effc6f1e05b906b059523cd1ef53b6) made one extra correct edit on D2, bringing the count to 34/48. D1 and D3 were unchanged. Across 248 decisions there were no lost edits, false accepts, wrong proposals or errors. Use the same revision for the [recorded results](absolute.json). The verifier hashes all SDK source files, including unrelated code. Set `REPORT` to the absolute path of the downloaded JSON before opening the pinned checkout.

```sh
node --expose-gc benchmarks/authoring/replay-public-directions.mjs --verify "$REPORT"
```

[Waymark](waymark/RESULTS.md#later-replay) was checked separately against the original clock and its own private prompts.
