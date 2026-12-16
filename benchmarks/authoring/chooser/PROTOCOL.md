# Selecting one edit from a control sheet

This is a one-turn local-model test of the [typed control interface](../../../docs/javascript-api.md#give-an-agent-the-available-controls). The model reads a target’s authored controls and an English request. The host can propose one replacement literal or decline. No project edits are applied. The benchmark does not use the English resolver, execute returned code, render media or call a remote endpoint.

## Freeze before the first call

Record the full source commit, protocol, SDK and prompt hashes before spending a generation. Use the same frozen checkout for both profiles and for replay. Use the published [Campaign and Workshop transfer](../../../docs/benchmarks/authoring/directions/transfer/README.md) (D2) for smoke testing and separate descriptive results. The second transfer (D3) uses the three starter projects. [The transfer reader](../transfer.mjs) pins both 64-request files, the source graphs and their control dependencies by digest or explicit contract. The caller supplies the file. There is no automatic discovery. No D3 slicing.

Each complete set has 48 supported edits and 16 requests requiring refusal, always in file order. For each model and set report strict edits out of 48, explicit correct refusals out of 16 and total strict decisions out of 64. Report project counts separately. Preserve wrong edits, partial and missing calls, model errors and rejected proposals, including the first run if another protocol is tried later. D2 is public and synthetic. Do not pool it with D3, extrapolate to human requests or claim generalization from one seed. A pilot is an identified slice of D2 and must stay separate.

- Use both Qwen2.5-Coder-Instruct Q4_K_M profiles (1.5B and 7B), one model and one call at a time. [The local runner](../run-study.mjs) verifies model bytes and node-llama-cpp 3.22.4. CPU only, two inference threads, seed 17, temperature 0.25, top-k 40, top-p 0.95. Every turn has a fresh context of 8,192 tokens. Budget 6,000 input and 1,200 output tokens, 900 seconds per call and no retry.
- Each turn uses only the same [system prompt and JSON grammar](protocol.mjs) plus compact JSON with the complete unfiltered target sheet and one request. The host retains the sheet revision. No examples, task IDs, key, categories, control hints, prior answers, reviewer feedback, tools or reference programs reach the model. The same grammar allows JSON `null` or a tuple of a string ID and scalar value. It supplies no list of acceptable IDs, types for particular controls, presets or ranges.
- Materialize only the frozen source graph and manifests in a temporary directory. Remove each temporary copy as soon as the SDK has loaded it. Score through `proposeControl(target, { sheetRevision, selection })` on that immutable snapshot. Never call the text overload. Do not infer protection rules from an answer key or correct an answer for the model.
- An edit needs the exact control and typed value. The transfer judge accepts six-digit hex irrespective of case, exact literal strings and booleans, and absolute numeric error up to 10⁻⁹. It independently splices and recompiles a single literal at the original span. Require the correct source hash, original value, type, offset, unchanged unrelated controls and complete affected export graph. An invalid guess that the SDK blocks is a failure even on a negative. Only a completed, explicit `null` and a confirmed SDK refusal can earn refusal credit. A budget stop, interruption, error, extra text or malformed decision fails. Never repair a response.
- Record the original turn input before calling the model. Preserve streamed events, completion and metering, the SDK response and independently computed checks. A crash after reservation consumes the slot. Recovery uses complete streamed lines as lower bounds and never calls the model for that slot again. Keep unattempted slots in denominators. A completed schedule may include failures.

Before opening the starter requests, we set the comparison against the offline parser on the same projects. A successful model must handle more supported edits than the parser, preserve every one it got right, refuse all 16 negative requests explicitly and produce no unsafe changes. Report each profile separately and list the extra time and token count even if it misses that goal.

## Run and audit

Use a clean frozen checkout with `npm ci` and the [pinned local model setup](../../../docs/release/agent-proof/README.md#running-the-pilot-locally). Set `TOOLS` to the trusted local binding directory and `SMALL`, `LARGE` to the two GGUF paths. Set `ROOT` to a new private directory outside the checkout. A writable temporary directory is sufficient for scratch files. No writable home directory is needed for tests.

```sh
SCRIPT=benchmarks/authoring/chooser/run.mjs
REV=$(git rev-parse HEAD)
D2=docs/benchmarks/authoring/directions/transfer/requests.json
mkdir -m 700 "$ROOT"
node --test test/control-chooser.test.mjs
node "$SCRIPT" --requests "$D2" --revision "$REV" --plan > "$ROOT/d2-plan.json"
node "$SCRIPT" --requests "$D2" --revision "$REV" --pilot 5 \
  --tools "$TOOLS" --weights "$SMALL" --out "$ROOT/pilot"
node "$SCRIPT" --requests "$D2" --revision "$REV" --pilot 5 --out "$ROOT/pilot" --verify
```

`--pilot N` takes the first N public cases. `--offset K` skips K cases before that slice. The first five exercise both projects and both decision classes. A pilot reports an approximate 64-call duration only for a single, complete session with all calls ending in valid decisions. This projects mean measured post-startup wall time, then adds preflight and startup once. Different prompt lengths, generation lengths and machine load can change elapsed time substantially.

For a full D2 run omit both pilot flags and use new output directories. For the starter study set `D3` to the registered request file only after the source freeze.

```sh
node "$SCRIPT" --starters --requests "$D3" --revision "$REV" --plan > "$ROOT/d3-plan.json"
node "$SCRIPT" --starters --requests "$D3" --revision "$REV" \
  --tools "$TOOLS" --weights "$SMALL" --out "$ROOT/d3-small"
node "$SCRIPT" --starters --requests "$D3" --revision "$REV" \
  --tools "$TOOLS" --weights "$LARGE" --out "$ROOT/d3-large"
node "$SCRIPT" --starters --requests "$D3" --revision "$REV" --out "$ROOT/d3-small" --verify
node "$SCRIPT" --starters --requests "$D3" --revision "$REV" --out "$ROOT/d3-large" --verify
```

Use `--resume` with the identical generation command after interruption. The current runner only recovers a local lock when its owner is gone or Linux confirms a zombie process with no remaining worker threads. A competing resume or ambiguous status stops the recovery. If the runner itself dies while archiving a stale lock, inspect the `.recovering` directory and establish that no process still owns the run before any further action. Keep the original frozen runner for an existing study. A new run refuses an existing directory. The plan and verifier never load weights. The verifier checks the recorded profile, frozen implementation, generated prompts, raw answers, meter arithmetic, evidence hashes, source overlays, summaries and report digest. It cannot authenticate a model or clock from logs alone. Keep the original `manifest.json`, all `turn-*` directories and `results.json`. Publicly released logs contain the requests and answers.

## Reading the report

Each session records the machine, start, validation, model load, first completed turn and wall time. The per-turn report keeps time to first text, inference elapsed and CPU time, wall time, peak process RSS and scoring time (`scoreNs`, covering response parsing, SDK proposal and validation). Latency percentiles use nearest rank on available samples only. The context wrapper and tokenized response are separate counts. The runtime reports input tokens plus one when it counted a first output token, and output tokens as recorded. Missing or interrupted meters give a known lower bound and a null total. Tokens per strict edit include failed supported requests, exclude refusal probes and are unavailable if supported calls are missing metering or no edits pass. There is no price or cache estimate.

An attempted selection on a negative counts even if the SDK declines it. `unsolicitedProposals` counts accepted proposals on those negatives. `wrongOrUnsafe` counts accepted proposals that fail the strict check. `collateral` counts proposals changing a control outside the expected edit. `unrequestedExports` counts affected exports outside that edit’s dependency set. This is a test of intent and literal safety on fixed projects. No aesthetic score or performance claim about the rendered result follows from these counts.
