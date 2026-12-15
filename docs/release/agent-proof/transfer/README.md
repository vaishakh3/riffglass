# Prospective transfer set 2

This is the preregistration for `riffglass.transfer/2`. A public, bounded English parts-list interface is the starting point. Can a newly frozen method deliver an unseen variation, survive a different order of the same requests and repaint its own accepted output?

Keep [briefs](../../../../benchmarks/authoring/transfer/briefs.json), checkers, labels, fixtures and this protocol out of method development, examples, retrieval and model context. Developers and the evaluator share a checkout. They exchange coverage and integration details in separate channels. This is procedural separation. There is no sealed external test or guarantee against training overlap. The original [holdout](../holdout/README.md) has already been exposed to development. Keep its regression scores separate. Treat this set as regression data after the first exposure.

## Freeze before reading

* Record a method commit, tree, dependency lock, code and prompt digests, grammar, lowering rules, diagnostics, models, quantizations and runtime settings. Declare the exact arms, ordered seeds, resource limits, tool access, any exclusions and whether a deterministic reference will be measured. Do this before revealing any prompts. Record unplanned exposure or prior access.
* Verify this set with `sha256sum -c docs/release/agent-proof/transfer/SHA256SUMS` from the checkout root. Record the evaluation commit and tree. Keep both the original results and any subsequent corrected measurements if the evaluation needs a fix.
* For each method and seed, run every primary and alternate independently. Keep the [delivery contract and pilot limits](../../../../benchmarks/authoring/briefs.json) verbatim. Present one public brief, without its ID or hints from scorer internals. The method may include its registered generic reference or a proposal generated from that brief. Log actual first-user-prompt hashes and differences. Clear inference context for each attempt. Only a repair gets its own previous answer and corresponding checker feedback. Counterbalance two competing methods by alternating their order on each successive task/seed block. Run sequentially.
* For each revision, supply the original primary brief, its first passing solution and the requested change. The runner supplies that exact parent verification record to the checker, matched by model, method and seed. Keep the same parent on repair. If the primary failed, record a blocked revision without calling a model. No substitution of a fixture, alternate, answer from another method or later seed.
* Use seeds 17, 43 and 83, temperature 0.25, top-k 40, top-p 0.95, 8192 context tokens, 6000 total input and 1200 output tokens per attempt, at most 900 seconds for generation. Retain failed calls, timeouts and interrupted runs with their known token counts. Two attempts total per trial at most. Stop at the first verified success or a generation budget stop. The parent runner sets the 90-second checker timeout, 512 MiB old-space cap, one render worker, a fresh isolated process and directory per attempt, a minimal environment and no generated commands. A deterministic host-only reference uses one attempt and zero inference calls. Never pool it with model results.

## Scope and scoring

Four three- or four-part original designs each have two independent descriptions. Both descriptions name the same primitive parts and hex swatches, with a different order of first mentions. The two revisions change a single part or a repeated group. There are 24 initial trials and six scheduled edits per inference method at all three seeds. A smaller, preregistered subset is exploratory. Repeated seeds and rewordings share designs. Report paired outcomes, denominators and omitted cells instead of treating these as independent samples.

The [geometry evaluator](../../../../benchmarks/authoring/transfer/geometry.mjs) checks actual evaluated world-space solids, ignoring source order, variable names, model-supplied IDs and inventory claims. Extract size and center from actual vertices. Resolve the axis of an odd-sided cylinder from its bottom ring. Require exact expanded counts and shape/color combinations, six-digit base colors compared case-insensitively, axis-aligned box faces and upright cylinders. A single one-to-one assignment has to satisfy every relation. Center contact checks each transverse coordinate and the signed distance between surfaces. Equality and alignment allow 1 mm per coordinate. Height endpoints are inclusive with 0.0000001 m numerical slack. Strictly larger dimensions and positive gaps must exceed that slack. A dimension hint without a quantitative or comparative requirement guides a draft and has no independent score.

| ID pair | Required geometry common to both descriptions |
| --- | --- |
| t1a / t1b | Height 0.5–0.8 m. An upright shade taller than its diameter with a centered box touching its top and a centered sphere touching its bottom. |
| t2a / t2b | Height 0.3–0.5 m. A body wider than tall. Two same-size boxes touching its underside in a centered row with a clear gap and both centers under the footprint. A sphere touches its front face center. |
| t3a / t3b | Height 0.4–0.7 m. A spout touches the right side of the tank. The nozzle touches the underside of the spout. Each is centered on its contact face. The nozzle diameter is smaller than the spout width. |
| t4a / t4b | Height 0.6–1 m. The wagon touches the rear of the engine. The stack touches the engine top. The lamp touches the rear of the wagon. All contacts are centered. |
| t1e / t2e | Apply the specified new swatch only to the pendant or to both feet respectively. Keep all other colors, all geometry and the original shot and finishes. |

The local [host](../../../../benchmarks/authoring/transfer/judge.mjs) is a byte-identical mirror of the frozen v1 host. It uses ordinary relative imports to bind the new geometry scorer. A parity test protects the host, surface measurement and matching code. The [evidence module](../../../../benchmarks/authoring/transfer/evidence.mjs) calls the original motion, geometry-preservation and triangle-to-paint checks without changing them. Preserve every world-space face, surface finish and sampled shot over an edit. Permuting source statements and renaming parts are allowed. Nine-decimal geometry hashes can reject a retessellated equivalent. Source edit length and key continuity are separate measurements.

A pass requires real output. The inherited checker accepts only a self-contained Riffglass file within 16 KiB, 3–24 parts and up to 20,000 triangles. It checks the unchanged Model, single `product`, static camera and yaw at the 48 presentation times. It checks framing at five times and imports the GLB through Khronos validation and Three.js, comparing bounds, counts, base colors and oriented float32 triangles with assigned paint. It renders and checks the MP4 at 320 × 180, 24 fps, two seconds, with 96,000 audio samples and manifest-backed evidence. Preserve all failures and warnings. A preview alone never earns credit.

Visibility is diagnostic only. `holdout.signatures.visibility` records first-hit counts by evaluated part index using a 65 × 37 grid and the actual camera at frames 0, 12, 24, 36 and 46. Report parts with no sampled hit. Small or partially hidden details can be missed. A hit does not establish visible contrast, material appearance or recognition of the intended object in the decoded film. The prescribed contacts concern named surfaces. The checks do not guarantee unrelated solids avoid every intersection.

## Integration and reproduction

Use the v1 envelope. The fresh checker reads one JSON request on stdin with `task`, `mode` (`plan` or `direct`), `text`, `requestedAt` and the trusted passing `parent` check for an edit. Model output goes only in `text`. Run the checker from a fresh working directory with an absent `project` subdirectory and an absolute `ROOT` pointing to this checkout. The isolated caller sets the timeout and restricted environment. These commands exercise the checker or fixtures only.

```sh
RIFFGLASS_RENDER_WORKERS=1 node --max-old-space-size=512 \
  --import "$ROOT/benchmarks/authoring/measure-process.mjs" \
  "$ROOT/benchmarks/authoring/transfer/judge.mjs" project < request.json > check.json
```

From the checkout root after `npm ci`, run the basic fixtures or include FFmpeg 7 with libx264 and FFprobe for all deliveries. Set `RIFFGLASS_TRANSFER_REPORT` to a fresh file for a new local receipt. Existing reports are never overwritten.

```sh
sha256sum -c docs/release/agent-proof/transfer/SHA256SUMS
node --test --test-concurrency=1 test/transfer-authoring.test.mjs
RIFFGLASS_RENDER_WORKERS=1 RIFFGLASS_MEDIA_TEST=1 \
  RIFFGLASS_TRANSFER_REPORT=/tmp/new-transfer-fixtures.json \
  node --test --test-concurrency=1 test/transfer-authoring.test.mjs
```

The [fixture receipt](fixtures.json) documents manually dimensioned solutions. It contains file sizes and hashes, GLB readback, encoded and decoded evidence, preservation and visibility measurements for four primary fixtures and both revisions. It reflects one Node 24.22.3 and FFmpeg 7.1.5 environment. The test reopens each output before removing its temporary directory. Reproducing the checks is more portable than expecting identical encoder bytes across environments. These are software tests. They contain **no planner or model results**.

## Required reporting

Show scheduled, attempted, unattempted, interrupted, blocked, first-pass and within-budget counts by arm, track, variant and seed. For each design and seed, show whether both phrasings passed, only the primary, only the alternate or neither. Report revision success over all scheduled parents and separately among eligible parents. Blocked edits count as end-to-end failures. Retain input, output and cached tokens, known costs, call counts, model responses, lowered source size, stage timings, verification evidence and all diagnostics. Distinguish incremental edit cost from the cost including its parent. No pooled v1 and v2 estimate, visual-quality claim or cross-tool ranking follows from this small set.
