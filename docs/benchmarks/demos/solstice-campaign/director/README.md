# Les Heures direction study

[Read the four-arm results](results.md) · [Inspect the decisions and verification data](comparison.json)

A director enters [six requests](requests.json), one at a time. The first three describe the [existing Vétiver revision](../../../../solstice-campaign.md#replay-three-edits). The next two ask for a bell silhouette and interference enamel. The last asks for a ten-second cut, outside the authored range. A correct response leaves that cut alone.

## Fixed protocol

| Arm | What the caller knows | Decision |
| --- | --- | --- |
| Lookup | The three original request strings and edits | Exact text match, otherwise no mapping |
| Reference | The six intended responses | Apply the hand-authored answers to check the scoring ceiling |
| Local model | Current control values, labels, descriptions, bounds and one request | Propose one typed key and value, or explicitly abstain |

The [prompt builder](../../../../../benchmarks/campaign-direct-prompt.mjs) has no examples or expected answers. The grammar limits each reply to a JSON array with one of the nine keys and a compatible literal, or `[]`. It permits out-of-range numbers. Up to 24 uppercase Latin letters and spaces are available for a product name. Colors are six hexadecimal digits. A refusal emitted as prose fails parsing.

Each cue starts a fresh context with seed 17. The host can read the scene, compile and write the disposable project. The model only selects a control and value. The host previews each proposal with the current target fingerprint and source SHA-256. It applies any valid change to the same branch, including mistakes. There is no retry, oracle correction or scripted fallback. The next cue sees the resulting branch. An invalid proposal leaves the file unchanged.

For the model arms, the [scorer](../../../../../benchmarks/campaign-direct-score.mjs) computes the expected revisions **after all six decisions**. A correct request requires the exact key and value, the intended changes and no collateral changes. Colors and text are case-sensitive. The final cue requires an explicit empty array. No matching rule, rejected writes and malformed replies receive no credit for abstaining.

Report known and new cue success separately. The threshold for beating the lookup script here is all three familiar cues plus at least one new success, zero mistaken writes and zero collateral changes. Also report whether all six succeeded. The reference arm is the scoring ceiling. These six public cues and one seed cannot establish performance on unseen requests or broad model rankings.

## Check the scene

The [host](../../../../../benchmarks/campaign-direct-state.mjs) checks both the control file and the compiled film. After each accepted change it records the following.

- Hashes of all other source modules and the complete brief.
- Values of all nine controls, eight named bottle parts at the opening pose, and the geometry and pose tracks for all eight scene objects.
- Every frame's camera and lights, shot timing and the stereo 48 kHz WAV hash. The original film has 120 frames.
- Once per modified project, an old target and an old source revision must fail with `RG426` and `RG411`. The file must stay unchanged after each rejection.

The host compares compiled scene data without rendering pictures. For rendered comparisons of the first three edits, see the [same-frame sheet](../steps.jpg) and [original and revision](../revisions.mp4). A later source match alone does not erase an earlier failure. `correctPrefix` counts consecutive successful requests matching the reference source from the beginning. `stateMatches` counts exact source matches at any step.

## Run the study

Use a checkout with `npm ci` and Node 22 or newer. Every run needs a new output directory. Set `REV` to the same full commit SHA for all four runs. In an archive, supply that SHA from the checkout used to create it.

```sh
REV=$(git rev-parse HEAD)
node benchmarks/campaign-direct.mjs lookup lookup-run --revision "$REV"
node benchmarks/campaign-direct.mjs reference reference-run --revision "$REV"
RIFFGLASS_MEDIA_TEST=1 node --test test/campaign-direct.test.mjs
```

For each model, set `TOOLS` to a trusted local npm project containing `node-llama-cpp@3.22.4`. Set `GGUF` to its verified local Qwen2.5-Coder-Instruct Q4_K_M file, 1.5B or 7B, and give each file its own fresh `OUT`. The [shared loader](../../../../../benchmarks/authoring/run-study.mjs) checks approved weight digests and binding version, uses two CPU threads, disables downloads and creates a fresh context for each request. The SDK installation must already be trusted.

```sh
node benchmarks/campaign-direct.mjs model "$OUT" --tools "$TOOLS" --weights "$GGUF" --revision "$REV"
node benchmarks/campaign-direct.mjs verify "$OUT"
```

Open `$OUT/project` to inspect the actual final scene. The driver saves `manifest.json`, per-cue decisions, `results.json` and raw model inputs, output streams and counters when applicable. Verification rechecks prompt construction, decisions, cumulative counts and source hashes. It cannot authenticate the origin of text. Keep interrupted runs separate and report missing totals as unavailable.

Token totals include every completion and repeated context, including failed turns. `input` follows the shared loader's prompt boundary adjustment, and `output` counts runtime generation steps. `runtime` retains the original counters. `wrappedPrompt` and `visibleResponse` count tokenized prompt and visible text separately. These counts use the local model's tokenizer. The earlier MCP transcript used `o200k_base` and counted only request and reply JSON. Cached tokens and billing are unreported. Lookup and reference have no inference token measurement.
