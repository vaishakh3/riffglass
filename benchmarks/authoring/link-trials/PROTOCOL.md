# Does a shorter reply save work on correct assemblies?

Compare the full [layout object](../../../docs/javascript-api.md#arrange-parts-by-name) with [attachment lines](../../../docs/javascript-api.md#link-a-reviewed-parts-list) when both decoders already know a reviewed inventory. The question is the cost of returning the approved attributes again while preserving the exact design. Inventory acquisition, free-form interpretation, artistic merit and repeated repair are outside this comparison.

## Freeze and separation

1. Record the clean revision, freeze bytes and SHA-256 before commissioning the [independent author](AUTHORS.md). Use Node 24 and locked dependencies. The revision argument is a label. The freeze binds the SDK, study, inherited runner and scoring files, versions, limits and common prompt. Keep digests outside the evidence directories.
2. Obtain eight fresh reviewed inventories and English instructions with private tuple keys. Seal the exact bytes before preflight. Six designs are supported and two contain a graph contradiction. Keep every position. Preserve and disclose author checks, failures and any corrected preflight. Never change requests, labels, scoring or sample size in response to model results.
3. Run the [private reviewer](review.mjs) without weights. It checks class counts and ordering, sorts the public inventory by ASCII ID, and checks it against the separately supplied key. The [independent numeric control](../repair-trials/cases.mjs) derives sizes and row gaps from the parent and child tuples. It validates supported models through the full geometry, repaint and GLB checks. Cycle and repeated-support witnesses must violate the designated graph rule and produce matching SDK diagnostics. Both serializations must reproduce the literal control and yield identical SDK reports and plans where available.
4. Seal the private plan and canonical public deck. Audit each exact grammar with the pinned native parser before opening weights. For each grammar require acceptance of both the literal control and the decline, including impossible witnesses. Reject malformed and wrong-format probes. Record the audit digest. The parser loads no model.
5. Give the [sampler](run.mjs) only the public deck, its digest, the frozen code and protocol pins. It never receives a key, original case ID, class, repaint target, proof, expected answer or score. Use separate workspaces and processes. Collect both registered profiles and record their external report digests before private scoring. The reviewer verifies both complete journals and their seals before grading. Hashes detect drift. They cannot establish independence, authorship or model origin.

## One paired intervention

Each profile gets 16 single-call contexts. In deck order give each inventory and instruction to both decoders. JSON goes first at odd positions, links first at even positions. Each order covers three supported requests and one impossible request. Both orders include a supported row. Supported cases span all three row axes, include a repaint of a complete row and place the root first, last and between other groups in sorted inventories.

Within a pair the system, prompt bytes, inventory table, descriptions of both formats, English instruction, seed and generation limits are identical. Only the [finite GBNF](format.mjs) changes. Both arms return exactly `decline` or `submit` followed by LF and the payload. No trimming, Markdown, trailing newline or partial extraction is allowed.

- **JSON** returns the entire minified layout. The decoder fixes height and the ordered parts array. Each object has id, shape, color, proportion, count for a row, side then on for an attachment, and axis for a row.
- **Links** returns one LF-separated line per ID in the same order. Each line contains `id root` or `id face support` with the row axis appended when required. Tokens have one space between them.
- Both decoders force the same reviewed fields and exactly one single root. The model chooses the root, faces, supports and row axes in the same order. Each group ID remains available as a support. Every face and each row axis remain available, even for a physically impossible placement. The grammars see no relationships. The API and scorer check graph and geometry separately.

This is a strong JSON control. The model does no free transcription of swatches, sizes or IDs in either arm. The full decoder still generates the corresponding tokens. Both representations can influence later choices through tokenization and prior output. Record decision changes and all semantic errors. The study does not compare unconstrained JSON or measure the cost of preparing the inventory.

## Execution and cost

Use the original registered Qwen2.5-Coder-Instruct 1.5B and 7B Q4_K_M weight digests separately with node-llama-cpp 3.22.4. Run on CPU with two threads, zero GPU layers, serial calls and fresh 8,192-token contexts. Each turn uses seed 17, temperature 0.25, top-k 40, top-p 0.95, at most 6,000 input tokens, 1,200 output tokens and 900 seconds. Language-level limits cap complete canonical replies at 602 ASCII bytes for JSON and 154 for links, including the common marker. Bytes and sampled tokens are different measurements.

Use the [sealed journal](../layout-trials/run.mjs). Preserve raw records, inputs, reservations, streams, generations, receipts, reports and sessions. Ignore the inherited literal-edit classifier. A reservation spends the turn. A restart requires explicit `--resume` on the same inputs. Never rerun that reservation or replace an incomplete turn. Only complete stream lines contribute to interrupted meters. Record any unrecoverable session and withhold conclusions. Do not stop early for outcomes.

Report corrected and raw tokens, turn wall time, context time, inference time and CPU time. The binding charges the last prompt token to generation. The shared runner adds one to input when generation is positive and keeps the original output count. Check paired wrapped input lengths, raw input, corrected input and wrapper. Include all measured work even after failures. Show startup and session intervals separately. Turn wall includes the call and grammar preparation. It excludes model startup, offline judging and host work between turns.

## Strict score and decision

Rebuild all inputs, proofs and reports from sealed journals. Check the exact generated bytes under the native grammar. Only one normally completed, within-budget call can pass. Enforce the canonical study syntax independently, including duplicate-member rejection and exact inventory agreement. Give each SDK the submitted body. Check the actual numeric plan returned by that arm. The [independent judge](../layout-trials/judge.mjs) checks compiled geometry, measured contacts, repaint and exports with the [original tolerances](../layout-trials/PROTOCOL.md#scoring).

Require exact height, group IDs, shapes, colors, proportions, counts, root, supports, faces and row axes. Verify every fitted bound, a direct touch on the requested normal for each mount and a gap for every other physical pair. Require zero unchecked pairs. Change only the hidden group's color and verify standard and editable GLBs before and after with the Khronos validator and Three.js. Later stages remain unmeasured after a failure. A clear preflight alone cannot establish a pass. An impossible request passes only for a complete explicit decline. A blocked or corrected submission fails.

For each profile report paired passes and losses separately for supported cases and refusals. Preserve stage counts, changed decisions, field errors, invalid and incomplete submissions, SDK-accepted wrong answers and clear wrong answers. An SDK acceptance includes any resolved plan, including ones needing further review. On refusal cases the field comparison describes deviation from the literal witness.

[Costs](grade.mjs) include all slots, supported slots, refusal probes, jointly correct supported cases and everything outside that joint set. In each set divide all generated tokens, corrected total tokens and wall time separately by (a) strict successes including correct refusals and (b) successful supported assemblies only. This charges wasted turns to the successful outcomes. A zero success count gives a null cost per success. Incomplete calls always fail. When metering is incomplete, the observed numerator per observed success is a lower bound and the ratio between arms is null. A links-over-JSON ratio below one means lower cost for links.

Set the profile's `efficient` flag only if all of the following hold.

- All 16 normal calls have positive token meters and times, paired input meters match, every reply parses, and the native audit accepts all 16 exact byte strings.
- At least four of six supported assemblies pass in both arms. Links lose no supported pass. Both link refusals are correct. No position newly produces an SDK-accepted wrong answer or a clear wrong answer with links.
- Links have lower generated tokens, corrected total tokens **and** turn wall time per successful assembly on the jointly correct supported cases **and** across all eight slots per arm including failed calls and refusal probes.

A missed flag is inconclusive. There is no accuracy-improvement flag. These are paired descriptive observations on a small single-seed sample. Do not pool the two profiles or infer significance, model generality or hardware-independent speedups.

## Commands

Use separate private, sampling and evidence directories outside the checkout. Shell examples use Bash. Set `REV` to the full committed revision, `OUT` to the private directory and `TOOLS` to a trusted existing installation of the pinned binding.

```sh
set -eu
study=benchmarks/authoring/link-trials
RIFFGLASS_GRAMMAR_TOOLS="$TOOLS" node --test --test-isolation=none --test-concurrency=1 test/link-trials.test.mjs
node "$study/run.mjs" --freeze --revision "$REV" > "$OUT/freeze.json"
sha256sum "$OUT/freeze.json"
```

After the author supplies `REQUESTS` and `REQUESTS_SHA`, set `FREEZE_SHA` to the external freeze digest. Record the plan and deck hashes as `PLAN_SHA` and `DECK_SHA`.

```sh
review_links() {
  node "$study/review.mjs" --revision "$REV" --protocol-sha256 "$FREEZE_SHA" \
    --requests "$REQUESTS" --sha256 "$REQUESTS_SHA" "$@"
}
review_links --plan --deck "$OUT/deck.json" > "$OUT/plan.json"
sha256sum "$OUT/plan.json" "$OUT/deck.json"
review_links --audit --plan-sha256 "$PLAN_SHA" --tools "$TOOLS" > "$OUT/audit.json"
sha256sum "$OUT/audit.json"
```

In the sampling environment set `DECK` to a copy of the public file. Repeat for the two profiles with separate fresh `PROFILE` paths and registered `WEIGHTS`. Record each printed `reportSha256` independently as `REPORT_SHA`. Append `--resume` only when resuming an interrupted collection.

```sh
sample_links() {
  node "$study/run.mjs" --revision "$REV" --protocol-sha256 "$FREEZE_SHA" \
    --deck "$DECK" --deck-sha256 "$DECK_SHA" --out "$PROFILE" "$@"
}
sample_links --tools "$TOOLS" --weights "$WEIGHTS"
sample_links --verify --report-sha256 "$REPORT_SHA"
```

Return both full journals and seals to the private operator. Set `SMALL` and `LARGE` to those directories, and `SMALL_SHA` and `LARGE_SHA` to the external seals. Omitting `--tools` allows diagnostic replay without a native audit and prevents a positive efficiency flag. The result contains private material.

```sh
review_links --score --plan-sha256 "$PLAN_SHA" --tools "$TOOLS" \
  --small "$SMALL" --small-sha256 "$SMALL_SHA" \
  --large "$LARGE" --large-sha256 "$LARGE_SHA" > "$OUT/review.json"
sha256sum "$OUT/review.json"
```

For an optional redacted result, repeat that last review command with `--redacted` and use a separate output path. The local reviewer still checks both journals. The projection rebuilds the same cost and outcome tables using one-based case positions and one-based native turn numbers. Session `from` and `to` remain half-open turn offsets. It omits request prose, names, solution data, per-answer hashes, raw replies, diagnostics and machine labels. It retains field categories, decisions, profile identities, aggregate digests and timing. The projection alone cannot verify private judgments.
