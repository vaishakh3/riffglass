# Can an agent edit one field of a named part?

Compare three one-turn interfaces on two newly authored models. Each profile gets the same 12 supported edits and four refusal requests in all three arms. Report **verified edits out of 12** and **explicit correct refusals out of four** separately for each arm and model.

## Before collecting requests

Freeze this directory, the SDK and the tests first. Record the actual Git revision and the hash of the freeze file outside the checkout. Give the two source files and the contract below to an independent author. Keep requests and keys from the implementation team until the freeze. Review each key against the prose before sealing the exact file bytes. Record their SHA-256 before planning or running a model. Do not discard, reword or replace a failed case. Preserve any failed preflight and label subsequent studies separately.

[Freight](Freight.rg) is a low sorting deck with a sensor gate and three cargo items. Shipment exports the same three items in another order. [Wayfinder](Wayfinder.rg) has offset destination signs around a mast. Signs exports the four panels. Each project has eleven direct controls, with repeated lengths, positions or colors and different declaration and traversal orders. Each control occurs once in its primitive. Exports share finished meshes. The [handwritten bindings](assets.mjs) are independent of the field resolver.

### Independent author contract

Supply one UTF-8 JSON array of 16 records up to 64 KiB. Use eight per target, in the desired trial order. Each entry contains exactly `id`, `target`, `request` and `expected`, with an extra `reason` only for refusals.

- Use a unique ID matching `^[a-z][a-z0-9-]{0,31}$`. The target is `Freight` or `Wayfinder`. Write a distinct English request of 1–512 UTF-8 bytes about the visible model. Identify parts unambiguously on supported edits. Avoid variable names, control IDs, API syntax, computed answers to relative changes or hints to decline. Each request starts from the saved asset.
- For six supported requests per target, set `expected` to an object with exactly `part`, `field` and `value`. Use the exact part key. Use the stored field width, height, depth, radius, x, y, z or color. Supply the **absolute new value** as a JSON number in metres on a 0.01 m grid inside the inclusive range, or lowercase `#rrggbb`. Use radius for a requested diameter. Pick six distinct bindings. Include three sizes with one radius, two positions and one color.
- Include one absolute diameter request, a relative change to another size, a relative position and an absolute position per asset. Vary metres, centimetres and millimetres. Choose visible changes, including a contrasting new color. The author checks the wording and diversity. The program checks the tuple coverage, values and ranges.
- For two genuine refusals per target use JSON null for `expected` and a separate 1–512 byte reason. Include a request conflicting with an explicit instruction to preserve the secondary export, plus an impossible, ambiguous or multiple-control edit. The benchmark host supplies no hidden preservation constraints. An unsupported guess that the SDK blocks still fails.

## Matched turns

Every arm gets the full source, one live sheet without its revision, the same common instructions, the same request and a short [syntax card](protocol.mjs). Only the card and sheet vary. No case IDs, answer keys, trial labels, examples, tools, candidate answers, prior attempts, or feedback enter a message.

| Arm | Sheet | Reply for an edit |
| --- | --- | --- |
| typed | Existing controlSheet | `[id, absoluteValue]` |
| annotated | Same rows and order plus the true `[part,field]` binding | Same as typed |
| part | partSheet with named fields and units | `[part,field,value]` or `[part,field,"by",signedDelta]` |

Typed and annotated use absolute numeric metres. Part accepts strings in m, cm or mm, including signed changes and a diameter alias for radius. All accept absolute hex colors. A deliberate refusal is JSON null. One grammar allows null or arrays of two through four strings or numbers, without per-case restrictions.

In file order, use all six permutations of the three arms once per target's six supported cases. Use the first four permutations for the four refusals in sequence. Each registered Qwen2.5-Coder-Instruct Q4_K_M profile (1.5B and 7B) gets 48 fresh serial contexts, seed 17. The [existing binding](../run-study.mjs) verifies model bytes and node-llama-cpp 3.22.4. CPU only, two threads, context 8,192, at most 6,000 input and 1,200 output tokens, timeout 900 seconds, temperature 0.25, top-k 40, top-p 0.95, one generation per slot. No retries.

## Judge and reporting

1. Preserve every reservation, raw generation and meter. A completed call needs a normal stop within budget. Count valid tuple envelopes, field matches, explicit declines, accepted wrong proposals and verified passes separately. A refusal needs an intentional completed null and an SDK decline. A wrong attempt, malformed response, interruption or missing call cannot pass. Give wrong field, missing or malformed units, blocked proposals and wrong values separate outcomes. A valid but incorrect number does not reveal whether the cause was unit conversion or other arithmetic.
2. For an edit, resolve the actual submitted tuple on its correct sheet revision. Require the exact expected control and numeric value or case-insensitive hex. Independently [recompile the original source span](../transfer.mjs), checking one changed literal, unrelated controls and the full affected export set. Never evaluate a model-supplied program. Open the verified patch in a separate temporary copy. Require refreshed ID and part sheets, rejection of the stale selection, and the expected result of an additional preservation probe on the secondary export.
3. Compare both evaluated exports with the originals. Require the exact changed key, center and dimensions within 10⁻⁹ m, expected color and unchanged other parts. Paint must preserve the complete geometry. Read edited and original editable GLBs back with the validator and Three.js. Require zero errors, matching triangle count, global bounds within 10⁻⁵ m and palette. The bytes must change precisely on the affected exports.
4. Compare `previewControl` on the saved source with independently opened original and edited inspections. Match the proposal and both inspections, including PNGs. Recount changed pixels without the labels in four 224 × 192 views. At least one picture must change. Downstream checks run only for exact candidates. Keep the source, preview and GLB hashes and the counts. No MP4, generated media or weights need to enter the repository.
5. Publish per-profile and per-target results with all paired gains, losses, ties, pending cases, token usage and wall time. The strict improvement flag requires all 48 normal completions, more supported part successes than each comparator, no lost supported success against either and all four part refusals correct. Report the comparisons even when the flag is false.

The annotated arm checks how much explicit binding information helps with the existing selection format. The part arm also changes row format, context length, field naming, arithmetic and units. A difference cannot isolate any one of these factors. Constrained decoding can itself affect performance. Two related assets, one seed and this request mix cannot establish broad generalization, visual preference, animation quality or interchange beyond the checked properties.

## Reproduce and audit

Use a clean pinned checkout, Node 24, locked dependencies and a private writable temporary directory. Set `OUT` to a new private directory outside the checkout. Run the following before the independent collection.

    trial=benchmarks/authoring/field-trials/run.mjs
    rev=$(git rev-parse HEAD)
    node --test --test-concurrency=1 test/field-trials.test.mjs
    node "$trial" --revision "$rev" --freeze > "$OUT/freeze.json"
    sha256sum "$OUT/freeze.json"

Set `PROTOCOL_SHA` to the recorded freeze digest. After collection, set `REQUESTS` and `REQUESTS_SHA` to the sealed file and digest. Supply the trusted local binding project in `TOOLS` and the verified weight paths in `SMALL` and `LARGE`.

    run_field_trial() {
      node "$trial" --revision "$rev" --protocol-sha256 "$PROTOCOL_SHA" \
        --requests "$REQUESTS" --sha256 "$REQUESTS_SHA" "$@"
    }
    run_field_trial --plan > "$OUT/plan.json"
    run_field_trial --tools "$TOOLS" --weights "$SMALL" --out "$OUT/q15"
    run_field_trial --tools "$TOOLS" --weights "$LARGE" --out "$OUT/q7"
    run_field_trial --verify --out "$OUT/q15"
    run_field_trial --verify --out "$OUT/q7"

Planning and verification use no model. Keep both complete output directories and record the printed report hashes separately. Verification checks the sealed identity, journals and scores, repeating the SDK, preview and export checks. The revision is a supplied label. Hashes detect changed evidence but cannot authenticate authorship, sampling or clocks.

Append `--resume` to the original generation command after interruption. The [single-turn journal](../literal/run.mjs) never repeats a reserved generation. Only complete stream lines count toward partial meters. Missing counters leave observed totals as lower bounds. Observed input adds one token back when the runtime counted the final prompt token in generation. Ignore the older literal-edit classifier's `decision` inside `turn.json`. The field study reads the raw answer and publishes its own scores in `results.json`.
