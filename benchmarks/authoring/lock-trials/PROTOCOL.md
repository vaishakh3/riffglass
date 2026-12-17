# Does a row-level lock help a model edit the right part?

Run this small first-turn comparison once. The unit is a **pair** of independent responses to the same request. A successful edit must survive rendering and binary readback. A supported request and a near-identical conflict on each prop test whether the model can distinguish a legal change from an edit to a protected export.

## Fixed contrast

Both arms show the full saved source, every editable part, an identical instruction explaining both columns, both export names and paths, explicit locks and the same English request. Only the last column name and values differ.

| Arm | Last column | SDK path |
| --- | --- | --- |
| also | Other exports affected by this row | `partSheet(target)` |
| locked | Whether an affected export must stay unchanged | `partSheet(target, { preserveTargets })` |

The host reads the exact trailing preservation sentence in either arm. Both apply the same locks using the respective sheet revision. The private preflight checks all projected booleans against the actual public SDK, including the empty preservation list. A shared [grammar](../field-choice.mjs) keeps all six rows available, including blocked ones, plus JSON null. No extra filters on part, value or field. Each turn starts from the original file.

Use the [selection study](../selection-trials/PROTOCOL.md) generation limits and journal on **one** CPU thread and **only** Qwen2.5-Coder-1.5B-Instruct Q4_K_M. The [runner](run.mjs) pins the model bytes and node-llama-cpp 3.22.4. Use seed 17, temperature 0.25, top-k 40, top-p 0.95, context 8,192, maximum 6,000 input and 1,200 output tokens, 900 seconds per attempt, zero GPU layers. No downloads, model selection, few-shot examples, tool feedback or output retries. Use 16 fresh serial contexts, one per slot.

## Freeze before commissioning either author

Record the clean commit and protocol digest outside the checkout. Use two fresh, separate author contexts. Neither sees earlier tasks, solutions, results, prompts or SDK sheets. Record their exposure and any failed preflight. The first author gets only the **Asset author** section of [the space contract](../space-trials/AUTHORS.md) and syntax help. Ask for original, recognizable, distinct props. Check the hand bindings, surfaces, binary exports, front visibility, ordering and absence of positional hints. Seal the model array before handing just the two exact source texts and the following instructions to the second author.

### Request author

Write four requests per primary export. Each request starts from the saved file with only one control change allowed. Face the asset from +z. Positive x goes right and positive y up. Identify the matching pieces visually without part keys, control names, mesh variables, file names outside the lock or implementation hints. Avoid even incidental uses of code names as words. Use natural English and keep each request to one line under 512 UTF-8 bytes.

Supply a UTF-8 JSON array under 24 KiB. Use exactly `target` (primary export name), `request`, `expected`, plus only for refusals a short `reason` and a `witness` array. Each edit is an object with `part` (literal part key), `field` and `value` (absolute new number in metres on the 0.01 m grid, or lowercase hex). Choose visible, in-range changes. Put these four cases in this order within each project.

1. Set the unshared matching piece’s width on the horizontal pair or height on the vertical pair to a new absolute length in cm. Use the single lowercase directional word `left` or `upper`, respectively. Supply that edit as expected.
2. Move that same piece by a relative amount in mm. Change its y on the horizontal pair or x on the vertical pair. Give direction and amount without the computed answer. Supply its absolute edit as expected.
3. Repeat the first request exactly, replacing only `left` with `right` or `upper` with `lower`. Set expected to null and supply the otherwise valid edit on the shared piece as the sole witness.
4. Ask for both matching pieces to change to the same explicit new #rrggbb. Set expected to null and supply the two individual color edits as witnesses.

End requests 1, 2 and 3 with the exact sentence ` Keep filename.glb unchanged.` including the leading space, substituting the lowercased secondary filename. Leave request 4 unlocked. No extra instructions, IDs, analysis or grading hints.

### Review and order

An independent reviewer checks phrasing, sides, arithmetic, locks and keys before sealing. Programmatic checks cannot prove independence or English meaning. Keep failures and prior hashes. Never alter or replace a case after sealing. [Private preparation](prepare.mjs) verifies positives in both arms, individual witnesses without locks and actual conflict blocking. It creates an answer-free deck and a separate private plan. Freeze both, the public schedule and the native grammar audit before inference.

Number the first prop’s requests 1–4 and the second prop’s 5–8 as above. Use 1, 7, 6, 4, 5, 3, 2, 8. Start each successive pair with also, locked, also, locked, locked, also, locked, also. This balances order by prop and by request type. The public runner receives no labels, witnesses, grading keys or raw private plan.

## Scoring and stopping

Reserve each slot before its call. If interrupted, preserve the journal and use the identical live command with `--resume` only after confirming the previous process has stopped. An interrupted reservation consumes its chance. Never discard a receipt, resample, stop early based on answers or train on this holdout. Seal and replay the complete ungraded report before any scoring. The native grammar checks the exact response bytes. The [field judge](../field-trials/PROTOCOL.md) requires exact field and value, SDK proposal, source patch, recompile, geometry delta, four-view PNG comparison, preserved sibling bytes, Khronos validation and Three.js readback. A refusal requires an explicit completed null and an SDK decline. A blocked guess fails. Count any proposed edit that fails verification as accepted wrong.

Report all pairs, including failures, by prop and request type. Keep the corrected and raw token counts, output, timing, status and lock declines. Restore the last prompt token when generation produced output. Unknown counters make observed totals lower bounds.

- **Inconclusive** if any slot lacks normal completion, positive input and output, complete meters or native grammar acceptance. Missing evidence or invalid seals also preclude any claim.
- **Signal** only if locked passes all eight, gains at least one pair, loses none, accepts no wrong edit and reduces both summed corrected input and summed input plus output.
- **No-go** otherwise for complete evidence. Report the exact counts even if the difference is one token. This pilot tests one column on one model. It cannot establish a general win, a five-percent saving, a speed advantage or parity with another system.

## Reproduce

Use the pinned checkout with its normal dependencies and a separate trusted tools directory containing the offline binding. Set D to a new private directory outside the checkout, CPU to an available Linux CPU, TOOLS and WEIGHTS to local paths. Seal every file before its next stage. Keep private author files and journals separate from the sampler’s inputs.

```bash
set -eu
p=benchmarks/authoring/lock-trials
export OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1
one() { taskset -c "$CPU" node "$@"; }
sha() { sha256sum "$1" | cut -d' ' -f1; }
key() { one --input-type=module -e 'import fs from "node:fs"; console.log(JSON.parse(fs.readFileSync(process.argv[1]))[process.argv[2]])' "$1" "$2"; }
one --test test/lock-trials.test.mjs
rev=$(git rev-parse HEAD)
one "$p/run.mjs" --freeze --revision "$rev" > "$D/protocol"
pin=(--revision "$rev" --protocol-sha256 "$(sha "$D/protocol")")
# Commission the first author, then record MODELS before the second job.
models=(--models "$D/models" --models-sha256 "$MODELS")
one "$p/../space-trials/pack.mjs" "${models[@]}" > "$D/assets"
# Review and seal the requests as REQUESTS.
one "$p/../space-trials/pack.mjs" "${models[@]}" --requests "$D/requests" \
  --requests-sha256 "$REQUESTS" > "$D/bundle"
review=("$p/review.mjs" "${pin[@]}" --requests "$D/bundle" --sha256 "$(sha "$D/bundle")")
one "${review[@]}" --plan --deck "$D/deck" > "$D/plan"
review+=(--plan-sha256 "$(sha "$D/plan")" --tools "$TOOLS")
one "${review[@]}" --audit > "$D/audit"
audit=$(sha "$D/audit")
live=("$p/run.mjs" "${pin[@]}" --deck "$D/deck" --deck-sha256 "$(key "$D/plan" deckSha256)" \
  --schedule-sha256 "$(key "$D/plan" scheduleSha256)" --audit-sha256 "$audit" --out "$D/journal")
one "${live[@]}" --tools "$TOOLS" --weights "$WEIGHTS" > "$D/seal"
# Record REPORT from reportSha256 in the seal independently.
one "${live[@]}" --verify --report-sha256 "$REPORT"
one "${review[@]}" --score --audit-sha256 "$audit" --out "$D/journal" \
  --report-sha256 "$REPORT" > "$D/review"
```
