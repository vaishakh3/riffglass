# Compare two layout decoders

The question is whether constraining individual fields helps a model **build an editable assembly** when the wording, example, API and scoring stay fixed. The [matched runner](typed-layout-trials/run.mjs) collects new evidence for this question.

[Read the results and replay all 32 answers](../../docs/release/agent-proof/typed-layout/). Neither profile met the criterion below.

## Use the grammar

[typed-layout.mjs](typed-layout.mjs) exports the shared `card`, the fixed `layoutGrammar` string and an `input` helper. A model harness can call `input('fields', brief)` or `input('json', brief)` to get the complete system text, prompt, grammar string and seed. The following commands write its exact bytes and run the tests. For the optional native test, set `TOOLS` to a trusted external npm project that already contains node-llama-cpp 3.22.4.

    node benchmarks/authoring/typed-layout.mjs > layout.gbnf
    RIFFGLASS_GRAMMAR_TOOLS="$TOOLS" node --test --test-concurrency=1 test/typed-layout.test.mjs

The native test uses the pinned binding's internal `_testText` helper. It opens no weights. The SDK and card tests also run without the binding. A tool using llama.cpp can call `await llama.createGrammar({ grammar: layoutGrammar })` once per active runtime and reuse the result across fresh contexts. Release the runtime when the session ends. There is no per-request grammar cache.

The grammar encodes the [study schema](layout-trials/cases.mjs) in one field order. It requires explicit height from 0.001 to 100 metres with up to six decimal places, lowercase hex and plain decimal numbers. It admits the five shapes, twelve proportions, free IDs, one root anywhere among 1–24 groups, forward references, single pieces, rows along a face and an explicit decline. The wider SDK also accepts omitted height and uppercase colors. Continue to validate the reply, handle a decline separately and call `layoutModel` for submissions. Cross-group checks such as duplicate IDs, missing references, cycles, single box supports for rows and the total after copying still belong to the SDK.

## Matched study

1. Freeze the study driver, cards, grammar bytes, [judge](layout-trials/judge.mjs), SDK and versions before collecting any new examples. Use one fresh independently written and sealed set of six supported assemblies and two impossible requests following the [request contract](layout-trials/PROTOCOL.md). Keep the prior studies separate. Check the keys, archive digests and preserve any preflight failure.
2. Run the ordinary reference preflight with `prepare`. On the validated requests use `schedule` from [typed-layout.mjs](typed-layout.mjs). The `json` arm uses the unchanged [JSON container grammar](layout-trials/cards.mjs). The `fields` arm uses the fixed GBNF. Each pair receives the identical system text, short API card, one example, exact brief and seed. Alternate which arm goes first within each class. Only the grammar differs. Keep case IDs, answer keys and earlier responses out of the prompts.
3. Use the original 1.5B and 7B Qwen2.5-Coder-Instruct Q4_K_M profiles, CPU settings, token limits, timeout and seed 17. Run one serial generation in a fresh context per slot, 16 per profile. Preserve reservations, raw answers and meters. Keep every interruption in the denominator. Never retry a spent turn.
4. The [judge](typed-layout-trials/judge.mjs) scores both raw answers against the same layout reference and records its index in the plan. Each turn retains the actual input. The plan pins prompt and grammar hashes.
5. Report strict passes out of six per arm and explicit correct refusals out of two separately. Give the IDs passed by both, either arm alone, neither or pending. Show completion, schema, compilation and failure stages, time and tokens. Adopt a positive flag only with all 16 completions, a supported gain, zero supported losses and both constrained refusals passing for that profile.

A grammar can remove missing fields while still permitting a wrong support, invented ID or unearned decline. Fixed field order, the example and constrained decoding may affect token choices and latency. This comparison estimates the effect of this grammar with this shared card. It cannot isolate the example's effect or establish broad generalization from one seed and eight requests.

## Freeze and replay

Use a clean committed checkout with locked dependencies and Node 24. Set `REVISION` to the full commit ID and `OUT` to a fresh private directory outside the checkout. Freeze before collecting requests.

    trial=benchmarks/authoring/typed-layout-trials/run.mjs
    node --test --test-concurrency=1 test/typed-layout-trials.test.mjs
    node "$trial" --revision "$REVISION" --freeze > "$OUT/freeze.json"
    sha256sum "$OUT/freeze.json"

Set `PROTOCOL_SHA` to that digest. Once the independent author seals the requests, supply their file and its recorded hash in `REQUESTS` and `REQUESTS_SHA`. Use the trusted local binding project and verified GGUF paths in `TOOLS`, `SMALL` and `LARGE`.

    typed_trial() {
      node "$trial" --revision "$REVISION" --protocol-sha256 "$PROTOCOL_SHA" \
        --requests "$REQUESTS" --sha256 "$REQUESTS_SHA" "$@"
    }
    typed_trial --plan > "$OUT/plan.json"
    sha256sum "$OUT/plan.json"
    typed_trial --tools "$TOOLS" --weights "$SMALL" --out "$OUT/q15"
    typed_trial --tools "$TOOLS" --weights "$LARGE" --out "$OUT/q7"
    typed_trial --verify --out "$OUT/q15"
    typed_trial --verify --out "$OUT/q7"

Freeze, planning and replay load no model. Retain the complete journal directories and compare the printed report hashes with separately archived digests. Append `--resume` to the matching generation command after interruption. A reservation consumes its slot. Complete stream lines contribute partial counters. Raw input counts exclude the last prompt token when output is positive, so observed input adds it back. Observed wall time sums recorded turns. Session wall time includes setup and in-run scoring. Offline checks are separate. Unknown calls and missing wall times stay explicit, and partial totals are lower bounds.
