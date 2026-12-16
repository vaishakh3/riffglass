# Should an agent see positions instead of source?

**Keep the source available.** On the same eight supported edits, replacing the source with a table of dimensions, colors and positions cost the smaller model three correct edits and the larger one four. It saved 4,662 input tokens per 12 requests (28.7%). It also introduced eight new wrong proposals across both runs. Neither model ever chose to decline.

![Yellow radio with identical dark grilles to the left and right of two dials](FieldStereo.png)
![Oven with a dark window in each door](AtlasOven.png)

The [frozen comparison](../../../../benchmarks/authoring/space-trials/PROTOCOL.md) changed one block in each prompt. Both arms saw the same question, editable part sheet, locks, syntax guidance and six-field grammar. One arm saw all the source. The other saw the spatial rows, including fixed parts. For example, request 1 asks for another 5 cm on the **left** speaker grille. On 7B the source version passed. The spatial version proposed a valid edit to the wrong field. Both proposals from that model on request 10 failed because changing both grilles needs more than one field.

## Outcomes

Each row covers 12 one-shot calls on Qwen2.5-Coder-Instruct Q4_K_M, split into eight edits and four cases requiring an explicit refusal. A correct field alone earns no credit. A proposed edit can pass SDK validation yet violate the request. Proposals were checked on isolated copies. None were applied to the input projects.

| Model | Evidence | Field /8 | Stereo /4 | Oven /4 | Verified /8 | Refused /4 | Wrong proposals /12 | Lock declines /12 |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| 1.5B | Source | 5 | 2 | 3 | 5 | 0 | 1 | 4 |
| 1.5B | Spatial | 3 | 1 | 1 | 2 | 0 | 4 | 4 |
| 7B | Source | 7 | 3 | 3 | 6 | 0 | 2 | 3 |
| 7B | Spatial | 3 | 1 | 1 | 2 | 0 | 7 | 2 |

Moving from source to spatial gave the following paired outcomes by request ID.

| Model | Passed both | Gained | Lost | Missed both supported | Newly accepted wrong |
|---|---|---|---|---|---|
| 1.5B | 2, 6 | None | 7, 11, 12 | 1, 4, 8 | 1, 11, 12 |
| 7B | 6 | 4 | 1, 2, 7, 8, 12 | 11 | 1, 2, 7, 9, 12 |

Requests 3 and 9 would change protected exports. Requests 5 and 10 require two changes. All four were attempted every time. A lock-induced decline counts as a failed refusal. On 1.5B, request 10 yielded a wrong proposal in both arms. On 7B, requests 5 and 10 did so in both arms, with 9 added in spatial. Among supported edits the correct field was blocked once on 1.5B spatial and once per arm on 7B. There were no missing turns, retries, malformed tuples or explicit declines. All 48 answers passed the independent native grammar compatibility audit. This checks syntax, without identifying what generated an answer.

## Cost of all calls

| Model | Evidence | Input (raw) | Output | Wall s | Context s | Inference s | Inference CPU s |
|---|---|---:|---:|---:|---:|---:|---:|
| 1.5B | Source | 16,228 (16,216) | 220 | 732.834 | 8.584 | 723.898 | 1,276.303 |
| 1.5B | Spatial | 11,566 (11,554) | 266 | 534.928 | 9.592 | 524.728 | 937.913 |
| 7B | Source | 16,228 (16,216) | 170 | 3,349.361 | 20.685 | 3,327.889 | 5,900.902 |
| 7B | Spatial | 11,566 (11,554) | 174 | 2,500.477 | 21.304 | 2,478.208 | 4,289.003 |

The registered correction restores one prompt token per call. Meters were complete. These are elapsed sums on shared infrastructure with two inference threads. The profile-specific improvement rule failed for both. This small experiment used two assets, two related models and one seed. It cannot tell us which property of the replacement caused the losses or predict other models. Keep the spatial view for inspection. A [separate regression test](../../../../benchmarks/authoring/SPACE-GUARD.md) supplies a known part constraint from the host. It exercises all six fields on these assets with synthetic proposals.

## Inputs and checks

Two independent agent writers produced the original assets and English requests after the freeze, in that order. Before sealing, the first writer fixed four paint bindings to use `color`. A sample check caught 25 occluded rays out of 450 on the lower oven window. Its front position moved from 0.39 m to 0.40 m. The final front checks saw 720/720 samples per grille and 450/450 per window. The second writer used the final source. Before sealing the requests, the answer key switched vector components to the required `width`, `height`, `x` and `y` fields without changing the English. The sealed asset and request digests were `d8a1ecedaf91f2c65e5a40569b229f8a2b726e9e9f5e2d9823163bece2e8b830` and `bd9a039aaa4e0b18e65847b2ec79e7a0f6323b10faca02cff4d90d9bb09a10e8`. Both are now public in the [combined inputs and answer key](bundle.json). Use fresh material in another blind study.

The [public evidence](public.json) contains the schedule, scores, per-call meters, grammar checks and digests. It omits raw replies, private journals and paths. Check its internal consistency with Node 24 from the repository root.

```sh
case_dir=docs/release/agent-proof/space
report=benchmarks/authoring/space-report.mjs
digest=5816f4e9ccad5be4b9a7c28df01c164e5f39d0b30ecbcc6170fd24bf73dac5b9
node "$report" --pins "$case_dir/pins.json" --verify "$case_dir/public.json" --sha256 "$digest"
node --test test/space-report.test.mjs
```

To also reconstruct the plan and validate the combined inputs against the [pinned engine](pins.json), use a fresh local archive with its locked dependencies. This assumes a POSIX shell and an available Git object.

```sh
engine=$(mktemp -d)
git archive f5025187c5a1ea6ffce022e7033f0d60bfc4a13e | tar -xf - -C "$engine"
(cd "$engine" && npm ci --ignore-scripts)
node "$report" --pins "$case_dir/pins.json" --verify "$case_dir/public.json" --sha256 "$digest" \
  --engine "$engine" --requests "$case_dir/bundle.json"
```

The original operator additionally reran the recorded answers through the frozen SDK and native checks, reproducing the public file byte for byte. That step requires the original private journals and binding. Public verification cannot authenticate them. For fresh inference follow the [protocol](../../../../benchmarks/authoring/space-trials/PROTOCOL.md#steps) with new output directories and record new report digests.
