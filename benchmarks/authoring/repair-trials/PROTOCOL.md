# Does an SDK check help repair a generated assembly?

Test whether marking the actual findings from `preflightLayout` improves a second attempt over a generic request to resubmit at the same input length. Use a single shared first draft per request and model. Freeze before anyone writes or sees the requests. This is a new paired study. Prior examples, responses, score reports and the development replay are excluded.

## Separation and controls

1. Record the clean commit, exact freeze bytes and external SHA-256. Commission one [independent author](AUTHORS.md). Collect twelve previously unused English briefs in final order, eight supported and four impossible. Include all twelve. Record authorship, language review, request digest and any failed checks separately. No outcome-based revisions or retries.
2. Use the [private reviewer](review.mjs) to check every hidden reference before loading weights. Derive each numeric layout locally per parent and child using the [original formulas](../layout-trials/cases.mjs). The numeric reference never calls the layout resolver. Validate it independently and require the corresponding layout to match through contact, repaint and GLB checks. Validate the impossible witnesses independently by support graph or positive-volume intersection of two evaluated, axis-aligned boxes. Also require the corresponding SDK diagnostics and rejection of model submissions on refusals.
3. Record the private control plan digest. Give the generation operator only the exact public deck, an array of English strings, and the public freeze and deck hashes. Use separate working directories and processes. Keep case IDs, classes, private keys, repaint targets, witnesses, reasons, oracle outputs and the other model's evidence outside the sampler. The [driver](run.mjs) accepts no requests file. The reviewer accepts no weights. Hashes detect changes. They cannot establish authorship or who had access.
4. Complete and seal all twelve first drafts for one profile. Reconstruct and verify the complete draft journal before deriving the next phase from it. Run **both** second attempts for every request, even after a valid answer, decline or interruption. The second phase has 24 single-call contexts. Seal it independently. Do this for both profiles. Grade privately only after all four journals have been sealed. Never expose the first retry to the second.

## What changes between the two retries

Use the same [field-order grammar and card](../typed-layout.mjs) throughout. Replace its worked example with explicit field ordering and the same contact rules in every prompt. The initial prompt supplies no draft. Each retry restates the brief, includes the same completed raw draft and requests one complete answer. For incomplete, over-limit or malformed drafts both receive the same placeholder. The common checklist is a generic review aid.

Only the [marked digits](feedback.mjs) vary. All checklist and group flags in the generic prompt are zero, meaning no information. In the feedback prompt the SDK marks one category and the implicated group IDs with ones. A resolver diagnostic provides a field, referenced IDs or cycle. For a contact report use its first finding in SDK order. If none, signal any extra contact or a clear check. Clear says nothing about agreement with the user. Declines and missing or malformed drafts yield identical prompts. No correct value, reference difference, checker score, repaired object, file access or callable tool reaches the model. The full SDK report is reconstructed separately for review.

The two prompts have equal UTF-8 byte length by construction. Check the actual wrapped prompt tokens, raw input tokens, corrected input tokens and wrapper for each pair. Any mismatch or missing meter blocks the positive flag. Each output has the same cap, with no padding or truncation of a generated answer to equalize usage. Report actual generation lengths. This compares the information in the markers on a common checklist, with a second attempt available in both arms.

## Execution

Use Qwen2.5-Coder-Instruct Q4_K_M 1.5B and 7B separately with the original registered weight fingerprints and node-llama-cpp 3.22.4 on CPU. The [trusted runner](../run-study.mjs) uses two threads, zero GPU layers, fresh 8,192-token contexts and serial single generations. Every call has seed 17, temperature 0.25, top-k 40, top-p 0.95, at most 6,000 input tokens, 1,200 output tokens and 900 seconds. Run deck order. Generic goes first on odd-numbered requests, feedback first on even ones, balanced in each class.

The [layout runner](../layout-trials/run.mjs) preserves prompts, reservations, raw streams, generations, receipts and sessions. Its old literal classifier has no scoring role. Do not repeat a spent turn. After interruption resume the same phase with identical inputs. Count complete stream lines as lower bounds. Unfinished generations retain their slots and cannot pass. Report incomplete sessions even if a journal cannot be recovered. Keep every case in its denominator. No missing observation can support a gain.

## Scoring and decision

Replay sealed journals without inference. Rebuild both prompt sets, all SDK reports and hidden controls. Audit all complete raw answers with the pinned native grammar before claiming any improvement. Record exclusions and incompatibilities. Native acceptance alone does not establish provenance or correctness.

The [original independent judge](../layout-trials/judge.mjs) checks one completed answer, strict JSON, API schema, compilation and evaluation. Require the exact height, IDs, shapes, colors, counts, support links, faces and axes. Additionally require the exact proportion word even if fitting makes a different word geometrically equivalent. Ignore group order and an explicit single count. Compare every fitted bound against the independent numeric goal, verify every physical pair by a focused triangle query, repaint one hidden group and validate standard and editable GLBs before and after with the Khronos validator and Three.js. Keep the original [tolerances](../layout-trials/PROTOCOL.md#scoring). A preflight finding never decides a strict pass. Only a completed explicit decline earns refusal credit. Replacing impossible parts to get a clean layout fails.

Report separately per profile and class, including all IDs passed by both, either, neither, gains and losses relative to the first draft, changed fields, completed answers, failure stages, explicit declines, every incorrect accepted submission and every clear but wrong answer. Acceptance means the SDK resolved the submitted layout, including review or incomplete contact findings. Clear is the SDK status alone. For impossible cases the field comparisons measure departures from the literal witness. A departure is never evidence of successful repair.

The primary comparison is strict supported passes out of eight for feedback versus generic. Report explicit refusals out of four separately. Flag an improvement for a profile only when all of these hold.

- All 36 calls completed with positive meters, all 12 retry pairs matched token counts, and the native audit accepted all 36 answers. Identical inputs must have identical answer bytes.
- Feedback gained at least one supported pass over generic and lost none to either generic or the first draft. At least one feedback-only gain must repair an actual failed draft with a specific issue reported by the SDK. A clear check by itself does not qualify.
- All four feedback refusals pass. No case newly produces an accepted wrong submission or a clear wrong submission with feedback compared with generic.

Report corrected and raw token counts, observed calls and unknown calls, wall, context, inference and CPU time for each phase and retry arm. Include draft cost in each hypothetical path and only once in the 36-call total. The binding counts the last prompt token in generation, so corrected input adds one when output is positive. Missing meters leave totals as lower bounds. Turn meters exclude offline verification and host work between turns. Preserve session times separately. This small one-seed experiment cannot assess generalization, visual preference, unconstrained authoring or safety beyond these declared layout and contact constraints.

## Reproduce

Use Node 24 and locked dependencies. Set `REV` to the full commit ID, `OUT` to a fresh private directory outside the checkout, and `TOOLS` to the trusted local npm project containing the pinned binding. Record each printed digest outside the evidence directories.

```sh
set -eu
study=benchmarks/authoring/repair-trials
node --test --test-concurrency=1 test/repair-trials.test.mjs
node "$study/run.mjs" --revision "$REV" --freeze > "$OUT/freeze.json"
sha256sum "$OUT/freeze.json"
```

After the author seals the requests, the private operator supplies `REQUESTS`, `REQUESTS_SHA` and `FREEZE_SHA`. Record the plan and deck digests as `PLAN_SHA` and `DECK_SHA`. Run the grammar preflight without weights.

```sh
review_layout() {
  node "$study/review.mjs" --revision "$REV" --protocol-sha256 "$FREEZE_SHA" \
    --requests "$REQUESTS" --sha256 "$REQUESTS_SHA" "$@"
}
review_layout --plan --deck "$OUT/deck.json" > "$OUT/plan.json"
sha256sum "$OUT/plan.json" "$OUT/deck.json"
review_layout --audit --plan-sha256 "$PLAN_SHA" --tools "$TOOLS" > "$OUT/grammar.json"
```

In the separate sampling environment, supply the public `DECK` file and its digest. Set `PROFILE` to a fresh private parent directory per profile and `WEIGHTS` to its trusted GGUF. Use the printed `reportSha256` values as `DRAFT_SHA` and `REPAIR_SHA`. Preserve both full journals. Append `--resume` only to an interrupted generation command.

```sh
sample_layout() {
  node "$study/run.mjs" --revision "$REV" --protocol-sha256 "$FREEZE_SHA" \
    --deck "$DECK" --deck-sha256 "$DECK_SHA" "$@"
}
sample_layout --phase draft --out "$PROFILE/draft" --tools "$TOOLS" --weights "$WEIGHTS"
sample_layout --phase draft --out "$PROFILE/draft" --verify --report-sha256 "$DRAFT_SHA"
retry_layout() {
  sample_layout --phase repair --out "$PROFILE/repair" \
    --drafts "$PROFILE/draft" --drafts-sha256 "$DRAFT_SHA" "$@"
}
retry_layout --tools "$TOOLS" --weights "$WEIGHTS"
retry_layout --verify --report-sha256 "$REPAIR_SHA"
```

Finally, use the sealed directories and digests for each profile in the private environment. Record the result in a separate file per profile. Omit `--tools` for replay without the native parser. Such a replay cannot earn the improvement flag.

```sh
review_layout --score --plan-sha256 "$PLAN_SHA" --tools "$TOOLS" \
  --drafts "$PROFILE/draft" --drafts-sha256 "$DRAFT_SHA" \
  --repairs "$PROFILE/repair" --repairs-sha256 "$REPAIR_SHA" > "$RESULT"
sha256sum "$RESULT"
```
