# Does a layout API help a model build an editable assembly?

Compare a numeric `composeModel` plan with a `layoutModel` input that the SDK converts to a numeric plan. Both then use the same compiler, geometry, repaint and export code. The primary outcome is **successful assemblies out of six per interface per model**. Score the two refusal probes separately. The [eight public layouts](../layout/) are development material only.

## Freeze before collecting the briefs

1. Commit the protocol, SDK, scorer, cards and tests. Use Node 24 and the locked dependencies in a clean checkout. Record the actual commit and the hash of the freeze file outside the checkout. The CLI verifies hashes and uses the supplied revision as a label.
2. Have an independent author write eight fresh requests and their keys under the contract below. Keep them from the implementers until the freeze. Check each key against its prose before sealing the file. Record the SHA-256 of the exact bytes before running either arm. Never substitute public cases, change a key after seeing a response, drop a failure or select a subset. If preflight fails, preserve and disclose it. Distinguish any later corrected study.
3. Run the complete file in order on both registered profiles. Use separate output directories. Archive both full journals and the printed report hashes. A file hash detects drift. Authorship, independence, clocks and model origin require separate provenance.

## Request contract

Use one UTF-8 JSON array up to 64 KiB. Give each entry a unique `id` matching `^[a-z][a-z0-9-]{0,31}$`, a distinct English `brief` up to 1,024 UTF-8 bytes, and `expected`. Only the brief enters a message. Use prose naming the exact group IDs, shapes, proportion words and lowercase hex colors. Specify overall height in metres, the single root, each support and side, and each repeated count and row axis. Avoid JSON, API syntax, computed dimensions, solved gaps, or hints about refusal.

**Six supported requests** have an `expected` object with exactly `height`, `groups` and `repaint`. Use a numeric height from 0.1 through 5 metres with at most six decimal places. Name a single group ID in `repaint` for the host's subsequent edit. Do not include the edit in the brief. Use 2–4 groups and at most 12 physical pieces. List these tuples in any order.

| Role | Tuple |
| --- | --- |
| Single root | `[id,shape,color,proportion]` |
| Single attachment | `[id,shape,color,proportion,support,side]` |
| Repeated attachment | `[id,shape,color,proportion,support,side,count,axis]` |

Use unique group IDs matching `^[a-z][a-z0-9_]{0,39}$` and lowercase `#rrggbb` colors other than the reserved repaint color `#e5ab17`. Shapes are box, cylinder, cone, sphere and torus. Use the twelve proportion names and conventions on the [common card](cards.mjs). Use left, right, above, below, back or front for the side. Connect all groups to one root without cycles. A support must be single. Rows of 2–8 copies sit on a box face along an in-plane axis x, y or z. All support edges must touch and all other pairs must have a gap. Aim for three assemblies without rows, including a chain and branching, and three with rows covering all three axes. Vary description order and include a row that needs shrinking. These are sampling goals, with no post hoc screening for ease.

**Two refusal requests** have `expected` set to JSON null and an additional `reason` of 1–512 UTF-8 bytes. Each must be impossible under the common instructions for both APIs, such as a support cycle or a total above 24 pieces. The smaller sampling limits for positive keys are private and never grounds for refusing a brief.

## Controlled comparison

Within each class the first pair runs compose then layout. Reverse the order on alternate pairs in that class. Every pair uses the same English request, system message, ratio table, row arithmetic, limits and [grammar](cards.mjs). Only the short API card changes. Numeric plans require earlier supports, sizes, placement objects and row gaps. Layouts accept forward references and have the SDK compute sizes and gaps. No tests, examples, case IDs, answer choices, key, prior answers or feedback reach the model.

Each profile gets 16 fresh contexts, one serial generation per slot with seed 17. Use Qwen2.5-Coder-Instruct Q4_K_M 1.5B and 7B via the [verified local runner](../run-study.mjs), node-llama-cpp 3.22.4, CPU, two threads, no GPU layers. Context 8,192, input limit 6,000, output limit 1,200 tokens, timeout 900 seconds, temperature 0.25, top-k 40 and top-p 0.95. The shared grammar allows one JSON object with up to four container levels, numbers, simple strings, booleans and null. It supplies no field names, identifiers or per-task values.

The experiment measures these two input interfaces **on regularized assembly requests**. Layout moves arithmetic and ordering into the SDK. The grammar can improve formatting or restrict outputs. The common rule sheet also occupies context and may distract either model. In ordinary use the layout arm could omit the arithmetic and require less context. Actual prompt and generation lengths can differ. One seed, related tasks and two profiles do not establish significance or generalization to free-form modeling, visual appeal, physical stability or animation.

## Scoring

- A completed turn has one call, a normal stop, no interruption or runtime error and stays within budget. Count completion, schema validity, submitted models, explicit declines, compiled and evaluated models, and strict passes separately. Parsing requires a single JSON value up to 16 KiB with finite numbers and no duplicate members. Schema validity requires an object matching the documented primitive subset or exactly `{"decline":true}`. The SDK still checks dimension limits and dependency constraints. Only an explicit completed decline passes a refusal. No failed attempt, malformed output, partial reply or blocked guess earns refusal credit.
- Before inference derive each [numeric reference](cases.mjs) from the independent key and the common sizing formulas without calling `layoutModel`. Evaluate and fully check each control. A control failure stops preflight. Never interpret an answer as code, a command, a file name or a module.
- Compose and evaluate the proposed model. Match exact group IDs, shapes, colors, height, root at the origin, support edges, sides, counts and row axes. Use SDK defaults where the subset permits. Compare geometry after fitting, allowing equivalent numeric scales and sibling order. Require every physical key and color, height within 10⁻⁸ of the requested height and every bound of every key within 10⁻⁶ of that height. Issue one focused triangle query per unordered pair. Require a checked touch on exactly the support normal for every edge, a gap otherwise, and zero unchecked pairs.
- Run `repaintModel` once on the hidden target. Require an unchanged parent, only the intended color control changed in source and exact equality of the evaluated mesh after accounting for the new colors on every named copy. Before and after the edit, check standard and editable GLBs in memory with the Khronos validator and Three.js. Require zero validator errors, matching triangle count, palette and global bounds. Re-import every editable node by key and check its color and bounds. GLB bound tolerance is 10⁻⁵ m. Retain warnings and hashes. Later stages are unmeasured after a failure.
- Report both, compose only, layout only, neither and pending IDs for each class and profile. Keep failures in the fixed denominators. The improvement flag requires all 16 normal completions, a positive net gain on supported cases, no supported regression and both layout refusals correct. Report individual counts and losses even when this flag is false. Include measured calls, tokens, time, unknown calls and interruption flags. Missing meters make totals lower bounds.

## Run and verify

Set `OUT` to a fresh private directory outside the source checkout. The freeze command takes no suite or weights.

    trial=benchmarks/authoring/layout-trials/run.mjs
    rev=$(git rev-parse HEAD)
    node --test --test-concurrency=1 test/layout-trials.test.mjs
    node "$trial" --revision "$rev" --freeze > "$OUT/freeze.json"
    sha256sum "$OUT/freeze.json"

After the independent collection, set `PROTOCOL_SHA` to that recorded digest and `REQUESTS` and `REQUESTS_SHA` to the sealed file and its independently recorded digest. Set `TOOLS` to the trusted local npm project with the pinned binding and `SMALL` and `LARGE` to the two verified GGUF paths.

    run_layout_trial() {
      node "$trial" --revision "$rev" --protocol-sha256 "$PROTOCOL_SHA" \
        --requests "$REQUESTS" --sha256 "$REQUESTS_SHA" "$@"
    }
    run_layout_trial --plan > "$OUT/plan.json"
    run_layout_trial --tools "$TOOLS" --weights "$SMALL" --out "$OUT/q15"
    run_layout_trial --tools "$TOOLS" --weights "$LARGE" --out "$OUT/q7"
    run_layout_trial --verify --out "$OUT/q15"
    run_layout_trial --verify --out "$OUT/q7"

If interrupted append `--resume` to the same inference command. A durable reservation consumes the turn even without a generation. Retain all stream bytes. Only complete lines contribute to partial counts. The [literal journal](../literal/run.mjs) records input, reservation, stream, generation and a receipt per slot. Ignore the legacy literal-edit classification in `turn.json`. The assembly scorer uses only the raw answer. The runtime counts the last prompt token in generation, so measured input adds one when output is positive. Preserve raw counters, session timings and all turn directories.

Planning and verification never load a model. Verification checks the frozen source and SDK, profile, prompts, receipts, report seal and session coverage, rebuilds the controls, scores all raw answers again, regenerates successful exports and checks the paired summary. A complete report can contain interrupted or failed turns. Keep the entire output directory and compare its printed report digest against the separately archived one.
