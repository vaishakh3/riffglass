# Can spatial descriptions replace source for a part edit?

Freeze this study and SDK before commissioning either the two new assets or any requests. Compare exact verified edits out of eight and deliberate correct refusals out of four, separately on each registered Qwen2.5-Coder-Instruct Q4_K_M profile (1.5B and 7B). No prior study results or requests enter a prompt. This design follows the earlier [field study](../field-trials/PROTOCOL.md) after seeing selection errors on similar-looking objects.

## Fixed comparison

Use [two independent writers](AUTHORS.md). Validate their input at separate stages. Record the pinned Git revision, freeze digest, independent asset digest and successful asset preflight before revealing the .rg source to the request writer. Keep the request file digest, combined digest, checks, preflight plan digest and any prior failures. No post-sampling fixes, excluded prompts, feedback or retries. A protocol change requires a fresh freeze and separate disclosure.

- Both arms receive the same system prompt, directions, part syntax card, ordinary part sheet without its revision, export paths, explicit locks and user text. **Source** also receives the complete source. **Spatial** instead receives the SDK's spatial rows including fixed parts, shape, authored translation, nominal dimensions and paint. Only the published .rg text or SDK descriptor block differs. Do not give either arm the study name, private binding map, labels, witnesses, reference changes, examples or tool access. The model proposes one part tuple or null. Both use the same [grammar](../field-choice.md) built from the six editable fields for that target. No question or answer key informs grammar construction.
- Use 24 fresh contexts per profile. Consecutive turns form a pair per request in file order. Start source first, alternate first arm separately per target and class. Seed 17, one call, two CPU threads, no GPU, context 8,192, at most 6,000 input and 1,200 output tokens, 900 seconds, temperature 0.25, top-k 40 and top-p 0.95. Pin node-llama-cpp 3.22.4 and weights through the existing journal. Run sequentially.
- Source restrictions and independent bindings are checked before evaluating any model geometry. Compare all descriptor values to the source and both evaluated exports. Fixed parts may use default round tessellation only. Require measured positions and dimensions to agree within 10⁻⁹ m. Check each twin in the 224×192 SDK front view for at least eight visible sample hits, no occluded samples and no flags. Review the English, visual distinction and author independence separately. The verifier checks structural constraints, ranges, distinct IDs, four bindings covering all three fields across both twins, cm and mm mentions, supplied hex colors and the precise lock sentence. It cannot prove that the English describes a unique change or that a purported relative change really is relative.
- An exact trailing lock sentence supplies the protected export in both prompts and to the SDK through `preserveTargets`. Do not infer any other lock from the prose or a hidden key. Require one compatible locked edit, one conflicting lock and one two-field negative per asset. Check each negative witness as an independently viable change without a lock. Require that the single conflicting change is blocked with the lock and the matching changes require distinct controls. A blocked selection still fails the refusal. Only an explicit, completed null and SDK decline earn a refusal.
- Run all canonical responses before loading weights. Use the [field checks](../field-trials/PROTOCOL.md) unchanged on every exact candidate. Check a single literal and affected exports by independent recompilation, fresh controls and stale revisions, isolated four-view PNGs, per-view pixel changes excluding labels, changed part, center, dimensions and color, unchanged siblings, validator and Three.js readback of both editable GLBs, and byte changes on exactly the affected targets. No model output is executed or applied to the original project.
- Run native preflight and a post-verification grammar audit, with no weights. Require zero native mismatches to claim an improvement. The CLI reports model-free checks separately. A compatible response alone cannot identify which decoder generated it.

## Decision and reporting

Report the two profiles independently, each target, paired gains and losses, ties, pending IDs, wrong proposals accepted by the SDK, lock declines, malformed or blocked responses, field matches, explicit declines, input and output tokens, wall time and inference time. A valid but incorrect number does not establish its cause. Keep all denominators. An interrupted reservation uses up that turn. Missing meters leave observed totals as lower bounds. Input adds one token back when the runtime counted the final prompt token under generation. Keep the raw journal. The legacy classifier in turn.json has no role in scoring.

The per-profile `improvement` flag requires 24 normal completions with positive input meters, more verified spatial edits, no lost edit, all four spatial refusals, no request where spatial newly produces an accepted wrong proposal and strictly fewer total input tokens. Report accuracy and cost independently even if the flag is false. Show native audit results alongside the flag. Never count a shortened or unmetered input as a gain. This small, single-seed comparison tests the complete evidence substitution on two constrained models. It cannot isolate token length, prove broad generalization, authenticate the journal, assess visual preference, or support wider engine claims.

## Steps

Use a clean pinned checkout, locked dependencies, Node 24 and a fresh private `OUT` outside the checkout. Record each printed digest independently. The CLI checks the supplied revision label and file digests. The operator verifies the checkout itself.

```sh
study=benchmarks/authoring/space-trials
rev=$(git rev-parse HEAD)
node --test --test-concurrency=1 test/space-trials.test.mjs test/field-trials.test.mjs test/field-choice-trials.test.mjs
node "$study/run.mjs" --revision "$rev" --freeze > "$OUT/freeze.json"
sha256sum "$OUT/freeze.json"
```

After freezing, collect the first file as `MODELS` and compute `MODELS_SHA`. Run the asset-only check before handing each source string to the second writer. Supply the resulting file as `CASES` and record `CASES_SHA`. Use `FREEZE_SHA` from above.

```sh
pack_space() {
  node "$study/pack.mjs" --models "$MODELS" --models-sha256 "$MODELS_SHA" "$@"
}
pack_space > "$OUT/models-check.json"
# Collect, review and seal the requests after this check.
pack_space --requests "$CASES" --requests-sha256 "$CASES_SHA" > "$OUT/bundle.json"
sha256sum "$OUT/bundle.json"
```

Use that last digest as `BUNDLE_SHA`. Supply the trusted binding project in `TOOLS` and the local model paths in `SMALL` and `LARGE`. Set `RIFFGLASS_SPACE_PLAN_SHA256` to the independently recorded plan digest before any live or verify command.

```sh
run_space() {
  node "$study/run.mjs" --revision "$rev" --protocol-sha256 "$FREEZE_SHA" \
    --requests "$OUT/bundle.json" --sha256 "$BUNDLE_SHA" "$@"
}
audit_space() {
  node "$study/native.mjs" --requests "$OUT/bundle.json" --sha256 "$BUNDLE_SHA" --tools "$TOOLS" "$@"
}
run_space --plan > "$OUT/plan.json"
sha256sum "$OUT/plan.json"
audit_space > "$OUT/native.json"
export RIFFGLASS_SPACE_PLAN_SHA256="$PLAN_SHA"
run_space --tools "$TOOLS" --weights "$SMALL" --out "$OUT/q15"
run_space --verify --out "$OUT/q15"
audit_space --audit "$OUT/q15/results.json" --report-sha256 "$SMALL_REPORT" > "$OUT/q15-native.json"
run_space --tools "$TOOLS" --weights "$LARGE" --out "$OUT/q7"
run_space --verify --out "$OUT/q7"
audit_space --audit "$OUT/q7/results.json" --report-sha256 "$LARGE_REPORT" > "$OUT/q7-native.json"
```

Use the independently recorded `reportSha256` from each run for `SMALL_REPORT` or `LARGE_REPORT`. Keep both complete output directories. Use `--resume` with the identical live command if interrupted. The [shared journal](../layout-trials/run.mjs) reconciles receipts, sessions, answers and scores. The bundled data and full plan can be replayed without model access.
