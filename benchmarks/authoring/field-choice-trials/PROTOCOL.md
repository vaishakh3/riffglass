# Exposed comparison of part-sheet grammars

Can a sheet-specific grammar improve **verified edits out of 12** without losing successes or allowing new wrong edits? Score **explicit correct refusals out of four** separately. Report each model independently.

## Prior exposure

Reuse all 16 requests in their original order from the [field study](../field-trials/PROTOCOL.md). The CLI pins the original file's SHA-256 to `8de34c433e00847bed6d1bbc2ff78a540aed0aa407c4ff77c9c6244f0b456daf`. This is an exposed follow-up. The helper's author examined earlier 1.5B outputs, including malformed tuples and a response that exhausted the token budget. That evidence motivated this intervention. The helper, order and scoring rule were designed without reading 7B outcomes. The project lead saw early progress and results from the 7B field study before freezing this follow-up. Both profiles use previously administered tasks. Results estimate behavior on these assets and requests only.

Generate **both arms afresh** with the same frozen SDK, bindings, system message, source, sheet, part card, request, seed and judge. Do not import historical responses as controls or pool the two profiles. The earlier SDK revision may differ. A grammar that excludes an old response cannot predict which replacement the model will choose.

## Design and preflight

1. Use Node 24, locked dependencies and a clean checkout. Freeze the helper, driver, assets, SDK, tests and protocol before either live run. Record the full revision, freeze digest and preflight plan digest independently. Preserve a failed preflight and any interrupted work. A changed protocol or key requires a separately labelled study.
2. Reuse the [field preflight and judge](../field-trials/protocol.mjs). Rebuild both projects and check all 16 reference responses. Score each canonical JSON reply with the actual part judge. For an edit, resolve the absolute keyed value through the SDK and verify the patch, affected exports, preserved geometry, previews, visible change and editable GLBs. For a refusal, verify that a null selection declines. The key supplies the classification. This does not independently prove that the English request is impossible.
3. The plan records each target's source and sheet hashes, starting exports, generated grammar, and each pair's original part slot and reference checksum. Both messages come directly from that part slot. Only the decoder grammar changes. The plan includes byte counts and SHA-256 digests of the prompt and grammar. No IDs from answer keys, expected changes, labels or prior answers are added to messages.
4. The `json` arm uses the original null-or-array [grammar](../field-trials/protocol.mjs). The `shape` arm uses [partGrammar](../field-choice.md) once per target, derived solely from all offered fields. It also bounds whitespace and numeric spellings. This tests those restrictions together. The old grammar is 241 bytes and the new ones are 617 for Freight and 649 for Wayfinder. The extra prompt length is zero. No typed or annotated arm runs.
5. Pair consecutive slots per request. Start with `json` then `shape` and alternate first arm separately within each target and class. Each target has six edits and two refusals. Each profile has 32 slots, one serial generation per slot, fresh contexts, seed 17, context 8,192, 6,000 input and 1,200 output tokens maximum, timeout 900 seconds, temperature 0.25, top-k 40 and top-p 0.95. Use the registered Qwen2.5-Coder-Instruct Q4_K_M 1.5B and 7B profiles with node-llama-cpp 3.22.4, two CPU threads and no GPU layers.

6. Preflight both native grammars without model weights. Exercise all 22 bindings across both assets, including diameter, signed relative lengths, colors, refusals, unlisted fields and mismatched value types. After journal verification test each normally completed answer verbatim against its scheduled grammar. Keep the rejected and skipped indices. A mismatch vetoes any improvement claim even if scoring alone passes. Grammar acceptance is necessary but cannot prove which decoder ran.

## Predeclared decision

Use the original strict [field scoring](../field-trials/PROTOCOL.md). A successful edit must select the exact field and value and pass all downstream checks. A refusal needs an explicit completed null and an SDK decline. A proposed but unsuccessful change counts as an accepted wrong proposal, including on refusals. A blocked guess earns no refusal credit.

For each profile, set `improvement` only with **all 32 normal completions**, more verified shape edits, no lost verified edit, all four shape refusals correct and no case where shape newly produces an accepted wrong proposal. The last check compares each ID with its JSON peer. Report individual gains, losses, ties, pending IDs, newly accepted wrong IDs and the flag even when false. Also report per-target totals, completion, tuple validity, field matches, failure stages, declines, proposed wrong changes, observed calls, tokens, timings and missing meters. Keep all failures in their fixed denominators. This rule is descriptive. It does not establish significance, generalization to unseen projects or a separate effect for any one grammar feature.

## Run and verify

Set `OUT` to an empty private directory outside the checkout. Supply the exact original request file in `REQUESTS`, an existing pinned binding project in `TOOLS` and verified local weight paths in `SMALL` and `LARGE`.

```sh
trial=benchmarks/authoring/field-choice-trials/run.mjs
rev=$(git rev-parse HEAD)
node --test --test-concurrency=1 test/field-choice-trials.test.mjs
RIFFGLASS_GRAMMAR_TOOLS="$TOOLS" node --test --test-concurrency=1 test/field-choice.test.mjs test/field-choice-native.test.mjs
native=benchmarks/authoring/field-choice-trials/native.mjs
node "$native" --tools "$TOOLS" > "$OUT/native.json"
node "$trial" --revision "$rev" --freeze > "$OUT/freeze.json"
sha256sum "$OUT/freeze.json"
```

Set `PROTOCOL_SHA` to the separately recorded digest.

```sh
run_field_choice_trial() {
  node "$trial" --revision "$rev" --protocol-sha256 "$PROTOCOL_SHA" \
    --requests "$REQUESTS" --sha256 8de34c433e00847bed6d1bbc2ff78a540aed0aa407c4ff77c9c6244f0b456daf "$@"
}
run_field_choice_trial --plan > "$OUT/plan.json"
sha256sum "$OUT/plan.json"
```

Before starting either profile, set `PLAN_SHA` to the separately recorded plan digest. The live, resume and verification commands compare this pin to the rebuilt plan before accessing any model.

```sh
export RIFFGLASS_FIELD_CHOICE_PLAN_SHA256="$PLAN_SHA"
run_field_choice_trial --tools "$TOOLS" --weights "$SMALL" --out "$OUT/q15"
run_field_choice_trial --tools "$TOOLS" --weights "$LARGE" --out "$OUT/q7"
run_field_choice_trial --verify --out "$OUT/q15"
run_field_choice_trial --verify --out "$OUT/q7"
```

Supply each independently recorded `reportSha256` from the matching run. These digests cover the report bodies before their seals were added.

```sh
node "$native" --tools "$TOOLS" --audit "$OUT/q15/results.json" --report-sha256 "$SMALL_REPORT" > "$OUT/q15-native.json"
node "$native" --tools "$TOOLS" --audit "$OUT/q7/results.json" --report-sha256 "$LARGE_REPORT" > "$OUT/q7-native.json"
```

Use `--resume` on the matching live command after interruption. A durable reservation spends the slot even if no complete response survives. Preserve full output directories and independently archive printed report hashes. Verification rebuilds preflight, checks the manifest, sessions, reservations, raw inputs and answer receipts, and replays scoring and aggregation. Planning and verification open no model. Complete receipts must reconcile the recorded context, prompt length, emitted text and token counters with the stream before resuming or sealing. An interrupted stream retains its last complete line and any missing meters stay unknown. The unrelated classifier in the shared journal's `turn.json` does not determine the field score.

Raw input meters count the final prompt token under generation. Observed input restores it when output is positive. Missing meters make totals lower bounds. Session wall time includes setup and scoring. Hashes detect drift but cannot authenticate model origin, exposure history or clocks.
