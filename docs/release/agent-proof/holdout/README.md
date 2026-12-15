# A held-out test of simple models and paint revisions

This is the evaluation contract for `riffglass.holdout/1`. The [twelve prompts](../../../../benchmarks/authoring/holdout/briefs.json), checker and ground truths are test data. Keep them out of guides, planner development, retrieval, few-shot examples and inference code. The [original pilot](../../../../benchmarks/authoring/briefs.json) remains a separate experiment.

The question is whether an independently frozen method can build new simple assets, survive a second wording of the same design and repaint the accepted result without collateral changes. The conditions measure delivery of a particular kind of two-second turntable. They cannot measure general-purpose 3D skill, creativity or game readiness.

## Before the first inference call

1. Freeze each method, its prompts, schema, lowering, diagnostics, dependencies, model, weights and sampling configuration. Record hashes and the Git commit and tree for each. Declare the arms and any resource-limited subset in advance. Keep model-facing input free of task IDs, answer fixtures, checker code, roles, alternate phrasings and reports from other trials.
2. Freeze this test independently. Verify its [file manifest](SHA256SUMS) from the repository root. Record the commit and tree containing it. The holdout author and planning developer work in a shared checkout, have discussed coverage and use separate development channels. This offers procedural separation only. There is no cryptographic blinding, proof against training-set overlap or external replication.
3. Report any early exposure, change, truncation or restart. After exposure, reserve v1 for regression work. A new planner tuned on these cases needs another prospective holdout. If a checker defect emerges, retain the original outcomes and version and rerun the corrected protocol separately.
4. Obtain a clean source snapshot, run `npm ci`, use Node 24 and install FFmpeg 7 with libx264 and FFprobe. The following commands exercise deterministic fixtures without model calls. The second test run requires the encoders.

```sh
sha256sum -c docs/release/agent-proof/holdout/SHA256SUMS
node --test --test-concurrency=1 test/holdout*.test.mjs
RIFFGLASS_MEDIA_TEST=1 RIFFGLASS_RENDER_WORKERS=1 node --test --test-concurrency=1 test/holdout*.test.mjs
git rev-parse HEAD HEAD^{tree}
```

## Trial matrix

| Track | Units per method | What the result measures |
| --- | ---: | --- |
| Simple | 4 designs × 2 phrasings × 3 seeds = 24 | Required geometry, colors, shot and actual delivered files |
| Revisions | 2 edits × 3 seeds = 6 | A specified paint change to the first accepted parent, with all other geometry, finishes and shot retained |
| Open | 2 designs × 3 seeds = 6 | Technical delivery and a separate manual review of brief adherence |

Use the same original contract, appended or prepended consistently for every arm. Send one verbatim brief per fresh start. Provide no extra geometric hints or demonstrations. Clear conversation and inference state between presentations, seeds, arms and attempts. Use the original pilot correction policy on failure, including the entire previous answer and only the corresponding checker feedback. An attempt that passes ends its trial. Human fixes and extra retries are out of scope.

Use the existing pilot settings. Seeds 17, 43 and 83, temperature 0.25, top-k 40, top-p 0.95, 8192 context, 6000 input and 1200 output tokens and 900 seconds per attempt. Up to two attempts per trial. The 90-second isolated checker uses a 512 MiB Node old-space cap and one render worker. Track checker and inference time separately. A predeclared single-seed run has eight, two and two units. Label it exploratory and list all omitted seeds. Report checked and blocked counts in every case.

Each edit uses the original parent brief, its first passing answer and the revision request. Carry the same accepted answer through any repair. The host must supply the trusted check from the identical seed, method and model. The model cannot choose the parent. If the parent fails both attempts, record a blocked revision and no new calls. Count blocked trials as failures for end-to-end success and exclude them from conditional revision success. Never replace a failed parent with a fixture or another seed.

## Automatic checks

The [host](../../../../benchmarks/authoring/holdout/judge.mjs) accepts only public JSON model plans or direct Riffglass source. It uses the pilot’s restricted single-file language surface, original one-file 16 KiB source budget, 3–24 parts and 20,000 triangles. Each attempt runs in a separate process and a fresh directory. Use a minimal environment, single render worker, no secrets, no shell arguments derived from an answer and a hard subprocess timeout. A checker failure, timeout, over-budget answer, refusal, invalid lowering or missing file is a failed attempt. A preview is never a pass.

A simple design has three to five expanded solids, no extra parts, two to four distinct colors and at most three repetitions of a role. Sizes are in metres, Y points up, X right and Z forward. Boxes have axis-aligned faces and cylinders are upright. The [geometry checks](../../../../benchmarks/authoring/holdout/geometry.mjs) inspect actual evaluated surfaces and dimensions. They ignore names and statement order. One assignment must satisfy all predicates simultaneously. Assignments cannot reuse a part. Repeated roles have at most six shape-and-color-compatible permutations. Compare independent physical extents, including fitted and grouped meshes. Use case-insensitive exact six-digit base colors, inclusive height ranges with 0.0000001 m floating-point slack, 1 mm absolute tolerance per coordinate for equality, alignment and contact, and strictly greater dimensions or gaps by more than 0.0000001 m.

| Pair | Actual checks in both phrasings |
| --- | --- |
| h1a / h1b | Height 0.2–0.4. One mint box wider than tall. Equal spheres smaller than its height, raspberry on the left and lemon on the right, touching the face centers. |
| h2a / h2b | Height 0.8–1.2. Plum box with equal coral spheres at the front and back. Ivory box grip on the right. All three meet the correct body face centers. |
| h3a / h3b | Height 0.3–0.6. Blue box wider and deeper than tall. Three matching ivory cylinders touching the top, aligned in X over its footprint with the middle one centered and equal positive gaps. The axis of each cylinder must lie within the deck footprint. |
| h4a / h4b | Height 1.5–2.5. Midnight hub with opposite silver panels, identical and wider than tall, each centered against its own side. Turquoise cylinder centered directly on the hub, orange sphere centered directly on that cylinder. |
| h2e | Front sphere only becomes sky blue. The rear sphere stays coral. |
| h3e | All three cylinders become violet. The base stays blue. |

The [revision signatures](../../../../benchmarks/authoring/holdout/evidence.mjs) fix world-space polygon vertices, surface normals, materials, opacity and side settings. They retain the relation between each part’s finish and geometry. Source renaming, permutation and regrouping are allowed. Numbers are rounded to nine decimal places before hashing. Changed face order or retessellation can conservatively fail even for a similar silhouette. This checks the preserved result. Report source-edit cost separately. Stable source identifiers and minimal changes are not required by the brief.

The Model must be the sole `product` object in Film. Check the pilot’s five framing and pixel probes. On this new track, additionally check the evaluated model, pose, fixed camera and yaw at every one of the 48 presentation times to catch spins that alias the original samples. The revisions bind the scene, lights, camera, background and transforms at those times. The GLB must pass the existing validator and Three.js import. Compare the multiset of oriented triangles with assigned base colors at float32 precision as well as global bounds, counts and palette. The host builds and verifies a 320 × 180 MP4, 24 fps, 48 frames and 96,000 compared audio samples with the original decoder and manifest checks. Verify full-file and decoded evidence. The triangle check assumes solid colors and unquantized float32 glTF coordinates. The checker covers file delivery and nominal color assignments. It cannot establish in-frame visibility or visual appeal for every part.

## Open probes and review

The technical check for x1 or x2 enforces height (1.8–2.6 m or 0.3–0.7 m, respectively) and the common file, scene and film contract only. It intentionally has no semantic ground truth. An irrelevant valid object can pass that check. Keep these delivery rates separate from the simple and revision tracks.

For each delivered open result, show shuffled, anonymously labeled videos and their briefs to two independent reviewers when available. Record all six prompt-specific yes/no decisions for each reviewer across a pair of results. For x1 ask whether a stall is recognizable from two sides, whether the shade is striped and whether both fruit and space for a vendor are visible. For x2 ask whether there is a readable face, whether a winding key is visible and whether the silhouette is asymmetric. Report all individual judgments, disagreements, missing media and brief comments on character or appeal. Declare rater identity class and blinding method. Keep semantic outcomes **unreviewed** until this happens. No substitute automated score.

## Host boundary

Read the `simple`, `revisions` and `open` arrays in the versioned JSON. Every entry has `id` and `brief`. Simple entries also name `design` and `variant`. Revision entries name the primary `parent`. Use a runner equivalent to the [isolated pilot invocation](../../../../benchmarks/authoring/pilot.mjs). From a new temporary working directory, pass a non-existent output directory as the sole positional argument and send one JSON object on stdin.

```sh
node --max-old-space-size=512 --import "$ROOT/benchmarks/authoring/measure-process.mjs" \
  "$ROOT/benchmarks/authoring/holdout/judge.mjs" project < request.json > check.json
```

Set `ROOT` to the absolute checkout path, `RIFFGLASS_RENDER_WORKERS=1` and `RIFFGLASS_BENCH_LOG` to the absolute timing log path. The example shows only the checker interface. The parent runner applies the timeout, environment allowlist and output cap. The request fields are `task`, `mode` (`plan` or `direct`), `text` (serialized public ModelPlan JSON or complete source) and `requestedAt` (epoch milliseconds). For a revision, include the entire trusted successful `parent` check in that envelope. Pass model content exclusively in `text`. An orchestration failure must never be silently counted as a blocked revision.

The output mirrors the pilot and includes the task, track, input mode, scene signatures and paint digest when available. Use only `passed` for automatic delivery, never just `asset`, `motion` or an exit code. Only the `open` track sets `holdout.needsReview`. Revision attempts record their accepted parent source hash. Keep any generated source and media with their reports or hashes.

## Report without pooling

* Publish all attempts, budget stops, errors, corrected answers, timing, source and file hashes, GLB warnings, frame and audio evidence, checker or lowering failures and human interventions. Report first-try and within-budget success separately by task, seed, wording, arm and track. Show counts and denominators.
* For every design and seed pair, show both pass, primary only, alternate only or neither. These trials are paired. The four designs and three repeated seeds do not constitute 24 independent products. Use descriptive comparisons. Do not pool this matrix with development examples or transfer results.
* For edits, report blocked, attempted, changed correctly, geometry drift, finish drift, shot drift and full delivery separately. Publish input and output tokens, calls, source bytes, edit and repair costs, total work including parent creation and incremental work excluding it. Include cached counts, monetary cost and model infrastructure where known. Mark missing values explicitly.
* List model and checker versions, per-attempt generation, compile, scene, build, encode and verification time and hardware. Separate inference from host-generated code and compiler work. Any success-rate or token reduction claim needs a matched task, model and budget. This suite supplies no Three.js or Blender model outcomes.
