# Can a shorter source excerpt and a preflight check improve one edit?

Compare three **first-turn** workflows on two unseen assets and twelve unseen requests. The primary comparison is guided versus source. The other two comparisons describe where any difference arose. Report each model separately. This is a new study with no inherited calls or scores. The earlier [grammar comparison](../field-choice-trials/PROTOCOL.md) used exposed questions. Its interrupted runs lost their private journals and cannot establish results here. The separate [layout study](../repair-trials/PROTOCOL.md) tests feedback after a draft.

## Freeze and holdout

Freeze the SDK, runner, [prompt builder](deck.mjs), private [review](review.mjs), [decision](summary.mjs), dependencies and test before commissioning either author. Record the clean commit and freeze SHA-256 independently. No previous assets, questions, replies, published examples, scores or SDK choices go to either author. Use distinct people or fresh contexts with no exposure to prior studies. Record who saw what and when. These checks cannot establish independence by themselves.

Use the two sections of the [space author contract](../space-trials/AUTHORS.md) separately, first the asset job, then the request job after checking and sealing those models. Add these instructions.

- Invent different objects and names from scratch. No requests or answer keys in the source. Give the second author only the exact two new source texts, their request instructions and the following order rule.
- Count each target’s six requests in its own order of appearance. Put its two refusals in positions **1 and 6**, **2 and 5** or **3 and 4**. Choose the pair privately. One refusal conflicts with an explicit export lock. The other needs both matching components changed together. The remaining four are supported single-field edits.
- Have an independent reviewer check visual clarity, unambiguous wording, requested units and signs, locks and human keys before sealing. Preserve failures and hashes. Report any prior failed collection. Do not drop, reword or replace a case after sealing. A changed protocol or new collection requires a separately labelled study.

The [original preflight](../space-trials/PROTOCOL.md#fixed-comparison) checks the source, handwritten control bindings, secondary exports, evaluated geometry, front visibility and every answer and witness before inference. A conflicting edit must work unlocked and be blocked under the public lock. Both parts of the plural request must individually work on distinct controls. These remain refusals under the one-control instruction even when a host could separately call `previewPartSet`. No hidden `requirePart`, `requireChange` or multi-part operation enters this study.

## Three contexts for each request

| Arm | Evidence and guidance |
| --- | --- |
| source | Full `main.rg`. Preflight checks the complete model input byte for byte against the prior source arm on these new cases. |
| excerpt | Substitute the `main.rg excerpt` heading and all original primitive declarations in source order. Parser offsets retain exact internal formatting including fixed parts. Omit controls, merge, alias and export declarations. |
| guided | Same excerpt plus a fixed reminder about one row, signed changes and bounds. Show all blocked `[part,field]` rows in sheet order, or an empty list. |

The guided check intersects each public `also` list with the lock explicitly named in the final preservation sentence. It never interprets the requested part, field, amount or feasibility. It supplies no oracle, selected candidate or response to an attempted edit. All arms keep the same system message, instructions, request, live sheet, export paths and locks. All use the same [sheet-specific grammar](../field-choice.md) built once per model from the six visible rows. It permits a part tuple or JSON null. Locked rows stay in the grammar. Matching the format alone earns no credit.

Each asset uses all six orders once. With A = source, B = excerpt, C = guided, use ABC, BCA, CAB, BAC, ACB, CBA. The reverse pairs balance each pairwise order within target and class. Each class still has unequal counts in individual positions. Use fresh contexts in file order. Keep the model sampler separate from private review. It accepts only the pinned public deck with sources, sheets, export paths and requests. It records ordinal IDs and ungraded receipts. Supply no hidden controls, case kinds, author IDs, witnesses, prior attempts or tools to the model.

Use Qwen2.5-Coder-Instruct Q4_K_M 1.5B and 7B with the registered hashes and node-llama-cpp 3.22.4, two CPU threads, zero GPU layers, seed 17, temperature 0.25, top-k 40 and top-p 0.95. Each profile gets 36 serial calls, one per slot, context 8,192, up to 6,000 input and 1,200 output tokens and 900 seconds per call. No post-output retries or feedback.

## Scoring and decisions

Rebuild and check **both** sealed journals before grading either. Check each normally completed raw answer with the pinned native parser. A compatible string cannot authenticate the decoder. Replay the same [field judge](../field-trials/PROTOCOL.md#judge-and-reporting) through the space scorer for all three arms. An edit must match the stored field and value exactly, pass SDK checks and survive independent recompile, revision, isolated PNG, sibling, export, validator and Three.js GLB checks. An explicit completed null and SDK decline are required for a correct refusal. A blocked guess fails. Any proposed change that fails verification counts as accepted wrong.

For each profile, report all eight edits and four refusals in each arm, paired gains, losses, ties and newly accepted wrong IDs for each comparison. Include each asset separately, field matches, lock declines, failure stages, ordinal outcomes, all calls, corrected input, raw input, output, wall, context, inference and CPU meters. Restore one prompt token when the runtime emitted output. Incomplete meters are lower bounds. Retain time and failures on every attempt.

- **Inconclusive** if any of the 36 turns lacks a normal completion, complete meters, positive input and output or native grammar acceptance. Lost journals or unverified seals also preclude a claim.
- **Improvement** requires at least seven verified guided edits, a strict gain over source with no lost edit, all four guided refusals correct and zero guided accepted wrongs. Guided must also use at least 5% fewer corrected input tokens and fewer total input plus output tokens than source, summed over all twelve requests.
- **No-go** for any other complete result. Report failures and actual counts even if the flag fails. No substitution of the better secondary comparison.

This is a constrained single-seed pilot. A result cannot establish population accuracy, broad model capability, visual preference, an 80% reduction in end-to-end costs or the isolated contribution of any one reminder.

## Run and verify

Use Node 24 in a clean pinned checkout with its locked dependencies. Use new private directories `REVIEW` and `OUT` outside the checkout. Prefer durable storage. If the host has only temporary space, verify a separate private backup of every completed journal and its seal before grading. Loss of any reserved slot cannot be repaired by sampling it again. Independently record every SHA-256 below. Use the same frozen checkout in the two processes. The operator verifies the revision label.

```sh
study=benchmarks/authoring/selection-trials
rev=$(git rev-parse HEAD)
node --test --test-concurrency=1 test/selection-trials.test.mjs
node "$study/run.mjs" --revision "$rev" --freeze > "$REVIEW/freeze.json"
sha256sum "$REVIEW/freeze.json"
```

Set `FREEZE_SHA` from that file. Collect `MODELS` and `MODELS_SHA` after the freeze. Run the first check before collecting `CASES` and `CASES_SHA`. Keep the combined bundle private.

```sh
pack_selection() {
  node benchmarks/authoring/space-trials/pack.mjs --models "$MODELS" --models-sha256 "$MODELS_SHA" "$@"
}
pack_selection > "$REVIEW/models-check.json"
# Collect and seal the ordered questions.
pack_selection --requests "$CASES" --requests-sha256 "$CASES_SHA" > "$REVIEW/bundle.json"
sha256sum "$REVIEW/bundle.json"
```

Set `BUNDLE_SHA` and use a trusted binding directory `TOOLS` for the native checks without loading model weights.

```sh
review_selection() {
  node "$study/review.mjs" --revision "$rev" --protocol-sha256 "$FREEZE_SHA" \
    --requests "$REVIEW/bundle.json" --sha256 "$BUNDLE_SHA" "$@"
}
review_selection --plan --deck "$OUT/deck.json" > "$REVIEW/plan.json"
sha256sum "$REVIEW/plan.json" "$OUT/deck.json"
# Set PLAN_SHA from plan.json.
review_selection --audit --plan-sha256 "$PLAN_SHA" --tools "$TOOLS" > "$REVIEW/audit.json"
sha256sum "$REVIEW/audit.json"
```

Set `AUDIT_SHA` from the audit. Give the sampler the public deck, `rev`, `FREEZE_SHA` and only the `deckSha256` and `scheduleSha256` fields of the plan as `DECK_SHA` and `SCHEDULE_SHA`. Use verified local weight paths `SMALL` and `LARGE`. Record each printed `reportSha256` as `SMALL_REPORT` and `LARGE_REPORT`.

```sh
sample_selection() {
  node "$study/run.mjs" --revision "$rev" --protocol-sha256 "$FREEZE_SHA" \
    --deck "$OUT/deck.json" --deck-sha256 "$DECK_SHA" --schedule-sha256 "$SCHEDULE_SHA" "$@"
}
sample_selection --tools "$TOOLS" --weights "$SMALL" --out "$OUT/q15"
sample_selection --tools "$TOOLS" --weights "$LARGE" --out "$OUT/q7"
sample_selection --verify --out "$OUT/q15" --report-sha256 "$SMALL_REPORT"
sample_selection --verify --out "$OUT/q7" --report-sha256 "$LARGE_REPORT"
```

Use `--resume` with the same live command after interruption only when the original journal survives. A reserved slot is spent even without a complete reply. Keep the journals and independent backups private. If a journal is lost, disclose that incomplete run and never reconstruct missing replies or merge a repeat into it. The legacy literal classifier in the shared journal plays no scoring role.

After both reports are sealed return to the private reviewer. Verification and grading use no weights. The resulting ordinal report excludes prompt text, raw answers, keys and paths.

```sh
review_selection --score --plan-sha256 "$PLAN_SHA" --tools "$TOOLS" --audit-sha256 "$AUDIT_SHA" \
  --small "$OUT/q15" --small-sha256 "$SMALL_REPORT" \
  --large "$OUT/q7" --large-sha256 "$LARGE_REPORT" > "$REVIEW/summary.json"
sha256sum "$REVIEW/summary.json"
```
