# Fresh-agent proof

[Revision map](../revision-map.tsv) · Raw reports retain the commit IDs recorded at run time. Reproduction instructions use the current IDs with the same Git trees.

[`scripts/agent-proof.mjs`](../../../scripts/agent-proof.mjs) gives a language model an empty directory and a Riffglass MCP server, and nothing else about Riffglass. The model is asked to start from the `stage` template, add a 3D model named `Beacon` and a two-second film `BeaconFilm` that shows it turning, keep the template's outputs working, and build the model. The script then checks the project itself, without the model: exports and paths, piece count, height, frame count and rate, that two frames differ, and that the built GLB exists with two or more colors.

Each numbered directory holds the original reports. A report records the task, tool names with truncated error messages, final entry source and checks. Tool arguments, successful responses and most model messages were not retained.

## Results

Runs are grouped by the state of the toolchain. Each later round followed a change made because of the round before.

| Round | Change before it | gpt-5.5 | gpt-5.4-mini | gpt-4.1 |
|---|---|---|---|---|
| `1-original` | none | 1 of 1 | 0 of 1 | not run |
| `2-reference-tool` | `riffglass_reference` tool; argument errors list what the call takes; an empty directory points to `riffglass_initialize` | 3 of 3 | 0 of 3 | 0 of 3 |
| `3-export-note` | exporting a recipe function explains what to write instead | 3 of 3 | 0 of 3 | 0 of 3 |
| `4-export-recipe` | `export Recipe to ...` works for a recipe that needs no arguments; `sphere`, `cylinder`, `cone`, `torus` | 3 of 3 | 1 of 3 | 0 of 3 |
| `5-examples-and-names` | `riffglass_reference` returns whole examples and takes longer queries; the stale-revision note says which revision to pass; a declaration may share a built-in's name | 3 of 3 | 0 of 3 | 0 of 3 |

Round 5 did not help the weaker models. gpt-5.4-mini stopped without an answer in two runs and never exported the model; gpt-4.1 reported done with a film missing, a film that does not change, or nothing applied.

## Where the work went

From the repository root, run `node benchmarks/agent-history.mjs --check` to recompute [the archived totals](baseline.json). Omit `--check` to print JSON. The digest covers sorted report names and bytes. Nulls mean unavailable. All 38 trials asked for the same thing. The changing toolchain and uneven group sizes make a pooled success rate unhelpful.

| Observed across the five rounds | Implication for the next experiment |
| --- | --- |
| 23,435,299 input and 792,976 output tokens over 822 turns. Round 5 gpt-5.5 used 194,915, 313,097 and 361,960 in total. | Measure schemas and retained messages separately. The original host sends both with every turn. We cannot reconstruct their exact historical shares, cache hits or price. |
| 275 of 913 calls requested reference material. 190 calls failed, including 58 of 113 source reads. | Distinguish bundled examples from project files. `examples/lamp-post.rg` alone accounts for eight missing-input errors. Fourteen failures looked for `riffglass.json` in an empty directory. |
| 21 lexical or parser errors. Models tried `import`, `include`, comprehensions, frame suffixes and parentheses on exported names. | Put complete, compilable syntax first. Explain how module names, names of outputs and filenames differ. |
| 12 missing `at` arguments, one unknown `yaw` argument, five type mismatches and eight attempts to export an unsuitable value. | Show signatures at the failing call. Include units, required placement and how to export a mesh. The 11 unknown-name or member errors include names that were added in later releases. |
| 16 stale source revisions, two stale target fingerprints, 16 host failures. There were 101 preview/apply calls following a failed edit in the same run. | Make the next safe operation obvious. Count actual retries in new runs. Some later edits were new work. |
| Every final project compiled, yet only 14 passed. In 15 unsuccessful trials the completion check matched `DONE`. In 19 trials the GLB check failed. | The unchanged starter compiles too. Check the requested target, observed movement and built bytes independently of the answer. |

The old clock started after setup and stopped after verification. A non-tool response ended the run even when empty. The reports cannot reveal time to first valid requested scene, which cameras the models intended, unique reference queries, first-attempt pass rates or how many errors a different diagnostic would have prevented. The brief requested a GLB build and a film declaration. It did not require an encoded film. Keep that distinction when comparing [new trials](../plan.md#how-to-judge-an-improvement).

## What this shows and does not

- One strong model completed the task in every run, in 11 to 28 model turns and about two to four minutes.
- Two weaker models mostly did not. In round 4, gpt-5.4-mini twice stopped without exporting the model. gpt-4.1 left a film whose frames do not change in one run, no film in another, and in the third applied nothing: it kept passing a wrong file revision and reported the server as blocked. The stale-revision error now says which value to pass; in round 5 gpt-4.1 still failed 24 of its calls in one run.
- This is one task, three runs per cell, from one model vendor. It is not a success rate.
- The checks are mechanical. "Two frames differ" does not prove the beacon is what turns; one gpt-5.5 film was looked at by hand and did show the beacon turning.
- The model cannot see pictures in this harness, so it never looked at its own film.

## Run it

```sh
node scripts/agent-proof.mjs --model gpt-5.5 --out report.json
```

The original live harness requires `OPENAI_API_KEY` in the environment and incurs provider charges. It exits 0 when every check passes. `--keep` leaves the project directory in place.

## Scripted creation, edit and export

[Finch](../../../benchmarks/authoring/finch.rg) is an original toy fish, written by hand. The [session](../../../benchmarks/agent-session.mjs) uses a fresh directory and the stdio MCP server. It preserves the `stage` template, appends a 1,282-byte program, checks the mesh and video, decodes five previews, changes the body color, checks the preview changed, reverts it, builds the model and renders the entire movie. The verification checks all 60 yaw angles, the GLB with Khronos, and the decoded H.264 and AAC against the PNGs and WAV. There is no model call or paid service.

[Raw measurements](finch.json) for 618c73f on Linux x64, four CPU quota, Node 24.22.3 and Chromium 159. The other film renders were paused for this run. In an earlier development run under load the same film took 21.19 s through the render job. Its wrapper returned a nonzero exit after writing the report. The isolated run completed with exit 0 and identical GLB, MP4 and frame digests.

| Work | Measurement |
| --- | --- |
| Loaded CPU, median / p95 | Compile 5.92 / 12.26 ms, mesh evaluation 8.60 / 20.00 ms, vertex buffer construction 25.05 / 153.88 ms, video evaluation 7.20 / 32.03 ms, sampling a 3D scene 0.019 / 0.106 ms |
| Software at 320 × 180 | PNG 33.05 / 100.89 ms, full file change through decoded preview 46.69 / 101.03 ms |
| Separate WebGL2 trial, SwiftShader 4× | First shader pair creation through link status 27.8 ms, first draw including readback 308 ms. GPU utilization unavailable. |
| From stdio launch | Discovery 0.918 s, valid targets 1.598 s, first decoded preview 1.912 s, artifacts 7.621 s, verification 8.159 s |
| Delivery | Build job 1.373 s, render job 3.999 s including FFmpeg 0.399 s. Render worker 5.597 CPU seconds and 235.6 MiB peak RSS. 142,044-byte GLB, 61,091-byte MP4, 0.997503 mean SSIM, silent 96,000 stereo samples |
| Distribution | npm 11.19.1 dry pack 4,564,933 bytes, extracted 7,501,403 bytes, of which 2,255,631 bytes of source modules. Dependencies excluded. |
| Tool context | 25 chat function descriptions and schemas cost 5,359 tokens per turn. Reading the entry file cost 4,333. Topic list plus three searches cost 15,662. Each full-file submission cost 4,956–4,964. |

The CPU probes run in process after delivery, each with a separate first sample followed by 30–59 measurements. Evaluating the video includes constructing its mesh. The film job includes starting a worker and encoder. These times overlap. RSS is per Node process, excluding child processes. CPU time includes parallel threads. Warm service timings omit stdio. This single baseline cannot establish a speedup or sustained performance.

The context probe counts `o200k_base` tokens in JSON arguments, tool text and chat function schemas plus server instructions. Its 23 calls use one scripted decision per tool and a final answer turn. Intermediate job polls run on the host. With full text history, the replay costs 769,778 tokens. This excludes the user prompt, images, chat delimiters, reasoning, final answer, resource list and any cache discount. It measures a specific replay policy. **It is not a model bill or an estimate of historical usage.** The raw file includes each tool, returned bytes, PNG hashes and token counts so other policies can be compared.

To reproduce the original run with the benchmark from this checkout, run it against the 618c73f engine, templates, package and docs. The tokenizer is optional and installed outside the project. Use Node 24, npm 11, FFmpeg and ffprobe 7.1.5 and Playwright Chromium 159 on Linux.

```sh
npm ci --ignore-scripts
tools=$(mktemp -d)
npm install --prefix "$tools" --ignore-scripts js-tiktoken@1.0.21
node benchmarks/agent-session.mjs --chrome "$RIFFGLASS_CHROME" --tokens "$tools" --output session.json
```

Omit `--chrome` to skip the shader trial. Use `--keep` to inspect the generated project. Generated job IDs affect a few tokens. The baseline comparison will require identical source, target checks, film poses and output digests. Compare schemas and references separately from changes in calls or message retention.

### Focused authoring replay

At [293a1ba](https://github.com/vaishakh3/riffglass/tree/293a1baf0208bfa31117441d69bb9396ec971d17) the same scripted client can select [focused authoring](../../mcp.md#focused-authoring). It uses the initializer's revision, compact signatures and checks, append and scoped replacement. A color change and its decoded layout picture take one call. The original five previews still use the authored camera. All six images, the program addition, restored file size, GLB, MP4 and ordered master digest match the original. Every arm runs the external film verifier. The third adds a second verification as an MCP job and cross-checks the results.

| Saved session | Tools | Calls | Tool schemas per request | Arguments | Replayed history | Total text tokens | First PNG | Color edit to PNG |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [Original](finch.json) | 25 | 23 | 5,359 | 20,079 | 575,614 | 769,778 | 1.91 s | 112 ms |
| [Full, same commit](finch-full-new.json) | 27 | 23 | 6,030 | 20,076 | 575,875 | 785,821 | 2.02 s | 111 ms |
| [Focused](finch-focused.json) | 14 | 21 | 2,308 | 1,764 | 53,939 | 112,263 | 2.25 s | 126 ms |
| [Focused + MCP film check](finch-verified.json) | 14 | 23 | 2,308 | 1,830 | 63,189 | 126,735 | 2.20 s | 102 ms |

Reproduce the last three rows on the pinned checkout with the same command as above, then add `--authoring`, then `--authoring --verify-job`. All used the same hardware and software as the baseline, with competing renders paused. The single runs vary with CPU load. Export took longer in both focused runs. Adding tools to the default server increased its schema cost. The first session is only a historical control.

This specific full-history chat simulation spends **85.7% fewer text tokens** with the new profile than with the full server at the same revision. The saving against the historical script is 85.4%. Adding the film job still saves 83.5% against that historical script. The color edit arguments fell from 4,957 to 81 tokens. Images (60,891 PNG bytes per session), any host-injected messages, and provider-side caching are outside the accounting. This measures a fixed client strategy. Live models choose their own calls, generate their own code and can fail. The 80% live-agent goal remains open.

## Compact reference

At 0895f56, [three representations](signatures.json) of the same 385 registered function and method signatures took 16,301 tokens as named JSON records, 9,942 as JSON tuples and 7,327 as typed signature lines. The lines retain order, types and default values. A question mark denotes an omitted host default. These counts cover the compiler tables. Generic list operations and declarations such as `control` have separate rules.

That version of the [starter](../../author.md) cost 606 tokens as Markdown and 660 in a tool text block. For the four Finch lookups, switching from full topic list and manual results to compact mode changes 15,662 tokens to 821 (94.8% less). This is **only the text of four replies**. The compact replies give less detail. Their effect on a model’s work needs independent measurement.

| Query | Full | Compact |
| --- | ---: | ---: |
| First request | 1,384 | 660 |
| `object3d` | 5,925 | 68 |
| `poseKey` | 2,296 | 60 |
| `sceneShot` | 6,057 | 33 |

Run `node benchmarks/authoring/signatures.mjs "$tools"` with the tokenizer directory above. Use `riffglass reference`, `riffglass reference "poseKey Node3D.motion"` or the [MCP tool](../../mcp.md#author-with-a-tool-client). [Tests](../../../test/reference.test.mjs) exercise every signature, a real turn and paging. The full manual remains available for deeper questions.

### Fitted turntable

The [one-scene guide](../../author.md) keeps the manual setup and now also shows a shortcut. With the arrays topic the guide is now 671 tokens on the same tokenizer. For an author who wants the standard lit scene, the seven lines from `const hub` through `video Spin` (343 bytes, 134 tokens) become `video Spin { sequence [Rotor.turntable(3s, id = "blade")] }` (59 bytes, 18 tokens). Both turn the same actor through 360° in three seconds. The [shortcut](../../scenes.md#fit-a-rotating-model) chooses different lighting and a fitted lens. Tests check motion, identity and every frame of five edge cases.

### Move a camera over a clip

The short form takes its timing from the edited clip. On a recorded glider flight, `leg.moveView(a, b, "linear")` replaces `leg.withViews([viewKey(0s, a), viewKey(leg.duration(), b, "linear")])`. A hold, curved path or intermediate view still needs [explicit keys](../../scenes.md#fitting-a-shot).

| Main module | Tokens in edited expressions | Tokens in entire module | Camera and shutter samples | Matching layout frames |
| --- | ---: | ---: | ---: | ---: |
| Solstice, two shots | 42 → 13 | 6,553 → 6,524 | 120/120 | 6/6 |
| Zephyr, one shared camera function | 24 → 10 | 5,805 → 5,791 | 240/240 | 6/6 |

Both versions also matched named cut times and the full stereo WAV. The expression counts cover just the three substitutions, 66 → 23 tokens. The effect on the two complete modules was smaller, 12,358 → 12,315 tokens. Counts exclude imports, model context and inference. Layout samples at 192×108 check the cut and selected frames. They do not establish full-resolution render equivalence.

Run [the comparison](../../../benchmarks/authoring/move-view.mjs) with `node benchmarks/authoring/move-view.mjs --tokens DIR` and `js-tiktoken@1.0.21` in DIR for o200k_base. Omit the token flag to check source bytes and output hashes with the normal package dependencies. See [the measured hashes](move-view.json).

### Circle the camera

A one-metre cube stays still for a one-second [orbit](../../scenes.md#orbit-a-stationary-model). The goal is 12% clear space at every edge of a square frame. The camera runs once around the cube at 24 fps. All three paths start at the fitted radius. The two explicit paths have five equally timed keys at the cardinal directions, including the final return. They intentionally test sparse paths.

| Path | Source bytes, including both exports | Frames missing the inset | Smallest edge margin |
| --- | ---: | ---: | ---: |
| Straight segments | 739 | 20/24 | −3.1263% |
| Curved segments | 737 | 14/24 | 0.6491% |
| `orbit` | 184 | 0/24 | 12.0448% |

A negative margin means the view clipped a corner. The radius was calculated separately and inserted as decimal coordinates in the five explicit keys. Shorter parametric expressions and denser paths are possible.

**Check between the keys when exporting.** In Three.js r187 we sampled each GLB interval eight times and projected the loaded vertices through the animated camera. The tightest margins with 1, 2 and 8 samples per displayed frame were 11.7651%, 11.9215% and 11.9947%. With 13% native padding the three measurements were 12.7621%, 12.9204% and 12.9951%. An 11 mm box translated several kilometres from the origin dropped to 10.2929% even with 13% padding and two samples per frame. Returning it to the origin gave 12.9964%. The worst camera position error at those keys fell from 0.608 mm to under 0.00001 mm.

All ten looped GLBs passed Khronos validation without warnings and contained just two camera tracks. This check covers projection and camera motion in one viewer. Other assets, interpolation rules or projection sizes need their own tests. Run [the benchmark](../../../benchmarks/authoring/orbit.mjs) with `node benchmarks/authoring/orbit.mjs`. [Per-file results](orbit.json) include GLB hashes, metres of error and margins as fractions.

### Put one part in frame

In a [registered comparison](../../../benchmarks/detail-orbit/PROTOCOL.md), we added `, part = "crown"` to [an orbit](../../scenes.md#frame-one-part-of-a-model). The camera now centers 35 pieces of the winding key together. All 141 pieces of the clock stay in the scene. The ivory dial on a second, portrait shot still has a separate pointer in front of it.

| Detail | Added bytes | Frame area, whole fit → detail fit | Visible samples, whole → detail |
| --- | ---: | ---: | ---: |
| Clock crown | 16 | 1.17% → 16.58% (14.1×) | 22 → 312 |
| Radio dial | 15 | 0.93% → 29.67% (31.9×) | 17 → 534.5 |
| Two studs behind a shield | 20 | 4.04% → 28.61% | 0 → 0 |

Each value is a median over the same four bearings per model. Area uses the entire projected rectangle of the selected part, including gaps. Visibility counts rays reaching the part on a 2,405-point grid. The hidden studs illustrate why both measures matter. The shield intercepted every sample even with the tighter fit. All 24 frames cleared the 12% inset. Three editable GLBs retained their original bytes.

The top row shows the whole-model fit and the bottom row the detail fit. Each column samples one instant at 4 fps. These software previews use 2× spatial sampling. The geometric test does not grade lighting or appearance.

![A side view of the teal clock followed by close-ups of its brass crown](detail-orbit/waymark.png)

![Four views of the red pocket radio above four close-ups of its pointer and dial](detail-orbit/radio.png)

The [first report](detail-orbit/results.json) passed each recorded check. The shell wrapper returned a nonzero status. A direct replay on [the same revision](https://github.com/vaishakh3/riffglass/tree/a78405059bce15fc4b90c670e127357a7a43ad85) exited successfully and reproduced the exact report bytes. Use the [protocol commands](../../../benchmarks/detail-orbit/PROTOCOL.md#reproduce) at that revision. `node --test test/detail-orbit-benchmark.test.mjs` also checks the saved rows without rendering again.

### Repeated parts

Eight tabs in a line or a ring. Each definition includes the name `Model` and every part carries a distinct stable key. [Three versions of each](../../../benchmarks/authoring/repetition.mjs) produce deeply equal meshes including the winding, coordinates, paint and part order. The common tab and export are excluded.

| Eight tabs | Explicit merge | Loop | Single method |
| --- | ---: | ---: | ---: |
| `Tab.row(8, 0.125m)` | 190 | 80 | 14 |
| `Tab.radial(8, 1m)` | 278 | 84 | 13 |

These are source token counts with `js-tiktoken@1.0.21` and `o200k_base`. Recompute the `repetition` field with the [signature script](../../../benchmarks/authoring/signatures.mjs). A loop can also vary the size and paint per copy. Neither source length nor geometry equality establishes better model performance. See [the placement trials](#placement-results) for the failures that motivated this work.

## Small-model pilot protocol

Freeze [the briefs and limits](../../../benchmarks/authoring/briefs.json) before inference. Run all three simple briefs with seeds 17, 43 and 83. Keep the same local Qwen2.5-Coder-1.5B-Instruct Q4_K_M weights, settings, two attempts, context window and host verification in both arms. No prior conversation, external tools, exemplars of the requested products or human repair. One arm writes Riffglass with the one-scene guide and geometry signatures. One writes an optional structured plan with a schema, lowered to editable Riffglass. Record what the host supplied or generated in each arm. Neither arm is a repeat of the original MCP trial. The model does not see the images.

A trial gets one answer and at most one correction from diagnostics. Retain **all** attempts and distinguish valid source, correct asset, correct motion and complete artifacts. Remove a single surrounding Markdown fence if present. The host may neither fill missing direct-source declarations nor correct an answer by hand. The constrained plan may supply documented standard camera, lighting and film defaults. Keep the same object and film requirements. Score shape by comparing the required part geometry with its declared primitive family. Score colors exactly before lighting. Check vertical order by centers, relative width of the first two buoy tiers, and a tab offset in X or Z. The bench must be wider than tall. Both supports must have lower centers than the seat, on opposite sides of X zero, with a gap between them. The sign post must be taller than wide, narrower than its base, with its board wider and to the right. Use world-aligned extents and the first matching parts. Record failed predicates.

Require one centered, rotating copy of the exported mesh, ID `product`, and a fixed view. Check a full positive turn at the five sample fractions rounded down to frame indices, within 1° of the linear schedule. At each sample the complete object must clear all screen edges by 1%, cover at least 1% of the camera grid, and produce at least two distinct images across the set. Require a Khronos-validated GLB with matching dimensions and colors plus a decoded 48-frame MP4, 24 fps, 320 × 180 with exactly two seconds of master audio. For mechanical success require every check. Physical support, taste, realism, prompt nuance and whether the product makes artistic sense are separate visual review questions. Three seeds per brief give a development signal only. The `future` briefs are queued for dedicated checks and excluded from the pilot denominator.

For cross-tool trials use the same numerical and visual acceptance criteria, matching standard references and equivalent helper budgets. The small-model pilot compares two Riffglass interfaces. It cannot establish a lead over another framework.

### First local model results

**Zero complete passes.** [Raw responses and checks](pilot-1.json) from [9f7febc](https://github.com/vaishakh3/riffglass/tree/9f7febc8a5866ab6598338f9be1f42e10704b3be) include every retry. Run `node benchmarks/authoring/summarize.mjs docs/release/agent-proof/pilot-1.json` to validate completeness and recompute counts, failure classes, timing and tokens. [Qwen2.5-Coder-1.5B-Instruct Q4_K_M](https://huggingface.co/Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF/tree/f86cb2c1fa58255f8052cc32aeede1b7482d4361) ran with two CPU threads, with the film queue on two other cores. No generation tools, vision input, key or paid API. Each fresh answer used one inference and one isolated check. The run took 39 min 45 s including an 8.8 s model load. Cache usage and inference price were unreported.

| Mode | Trials | Valid scene first / last | Geometry first / last | Motion first / last | Full first / last | Input + output | Median tokens / trial | Median wall / trial |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Direct source | 9 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 27,776 + 7,828 | 3,774 | 173.4 s |
| Constrained plan | 9 | 6 / 9 | 0 / 1 | 6 / 8 | 0 / 0 | 11,066 + 3,931 | 1,616 | 69.0 s |

All 18 trials needed the second call. All nine direct retries repeated the exact prior answer. Of 18 direct responses, 12 failed in tokenization or parsing and six in semantic checks. One seed hit the output cap twice. Three plan retries repeated the prior answer. Three initial plans reused a part ID and failed before generating code. Median time to the first evaluated scene among the nine plan trials was 31.2 s including any prior failed generation. The 15 generated modules with measured source size had a median of 1,122 bytes. The direct strings, all invalid, had a median size of 916 bytes. The 57.9% reduction in total model tokens between interfaces buys no complete deliverable here. The checker stopped before export on all attempts. There is no successful film timing to report.

![All nine final model plans at frames 0, 12, 24, 36 and 46](pilot-1.png)

Rows show the float, bench and sign in groups of three, seeds 17, 43 and 83 in each group. This is a non-blinded visual review of the rendered samples. The third float passed the coarse geometric test, but most of the tab sat inside the body and all five pictures looked identical. The benches have supports beside or cutting through the seat. The signs have short, wide posts. Several surfaces visibly fight for the same pixels. These failures motivated bounding-box contact, explicit overall sizing and a check for hidden pieces. Two different images alone would give false confidence.

### Rechecking visibility

The [inspection replay](../../../benchmarks/authoring/inspect-pilot.mjs) verified the source hashes of all 15 evaluated plans across both attempts, then extracted and re-encoded **75 film tiles**. All 75 matched the original checker PNGs byte for byte. The [measurements](pilot-1-visibility.json) cover every plan, with empty entries for unevaluated attempts. No direct response evaluated. Reproduce with `node benchmarks/authoring/inspect-pilot.mjs` or add the path to `pilot-1.json` and a new directory for the PNGs.

Across the nine final plans, front rays missed two of 29 part keys and [six angles](../../inspection.md) found all 29. All five sampled film frames of float 83 missed `product3`. The front asset view reveals an ivory sliver between the cylinders. Five measured poses, one camera and one distinct film image confirm that the transform changed while the intended cue remained invisible in these samples. No framing flags fired. This is a post-hoc test of detection. The model did not see these sheets or revise against them. The original scores stand.

![Float, six model angles](pilot-1-float.png)

![Float, five actual film samples](pilot-1-turn.png)

### An inspected repair

A reviewer can use the evidence above to repair the float without replacing the module. The following is a **manual post-hoc demonstration**. After looking at the images I chose three changes. The ivory tab projects from the teal body with 8 cm of overlap, the upper cylinder sits directly on the lower one, and the red cap is seated 9 cm into the upper cylinder. The four names, paint controls, camera, timing and exports are unchanged.

![Five frames after moving the tab and seating the cap and shoulder](float-after.png)

[Replay the repair](../../../benchmarks/authoring/repair-float.mjs) with `node benchmarks/authoring/repair-float.mjs <new-directory>` after installing dependencies. It checks the original response hash, makes eight actual MCP calls including a read of each affected declaration, inspects two unsaved sheets, saves the reviewed result in one patch, compares the saved and proposed PNGs, then runs the same independent delivery checker as the pilot.

| Measurement | Failed model answer | Manual repair |
| --- | ---: | ---: |
| Sampled camera states | 1 | 1 |
| Sampled product poses | 5 | 5 |
| Different pictures | 1 | 5 |
| Part keys absent from every sampled film view | 1 | 0 |
| Artifacts passing the delivery checker | 0 | GLB and MP4 |

The save arguments took 605 UTF-8 bytes versus 1,642 for the same pinned full-file replacement. This comparison excludes discovery, review and transport. [Raw data](float-review.json) includes individual calls, transforms, timing under concurrent rendering and checksums. The 732-triangle [GLB](float.glb) passed the glTF validator and Three.js reimport. All 48 H.264 frames of the [two-second turn](float.mp4) decoded at 24 fps and compared to the PNGs with mean SSIM 0.99872. Both channels of the silent track match the 96,000-sample duration. The float is still a simple four-piece study. These results show a possible repair, with no independent assessment of its styling.

## Checked repairs

A [15-case regression corpus](../../../benchmarks/authoring/repairs.mjs) based on observed mistakes went from [3 cases](repairs-2907306.json) to [12 cases](repairs.json) with an offered edit that compiles in one step. The ambiguous argument, incompatible angle and missing mesh have no offered edit. A syntactic fix such as removing parentheses from an exported name differs from choosing the origin, guessing a unit or changing a spelling. Review those choices. The corpus deliberately concentrates on covered errors. It cannot tell us how often a model will select the edit or whether it meets the creative brief.

Run `node benchmarks/authoring/repairs.mjs` for current results or pass the path of a 0895f56 checkout with dependencies installed to reproduce the control. [Recheck edits](../../../test/diagnostic-context.test.mjs) against the exact source, including CRLF and unchanged comments.

### Explaining the first error

A [follow-up with local names](local-guidance.md) checks all nine archived replies and six frozen call inputs against shorter or more specific notes. It preserves the scores below.

A [paired pilot with two local models](call-trials/) ran six one-line repairs with and without a compiler note. Correct repairs rose from 0 to 2 with 1.5B and from 1 to 5 with 7B. Adding the notes cost 164 input tokens per model across the six requests. Both models still put parameter types in a call. These short exercises are separate from the earlier scripts below.

The [argument and scene check](../../../benchmarks/authoring/argument-guidance.mjs) replays nine first replies from the original [direct pilot](pilot-1.json). Every retry repeated the same bytes. The truncated reply still counts. We removed only complete Markdown fences. These failures were known during development.

| Compiler outcome | [Before](guidance-before.json) | [After](guidance-after.json) |
| --- | ---: | ---: |
| Archived first errors with a structured suggestion | 0/9 | 5/9 |
| Archived scripts that compile initially or after one offered repair | 0/9 | 0/9 |
| Isolated defects repaired to the exact original program | 0/5 | 5/5 |
| Invalid or ambiguous calls offered a repair | 0/5 | 0/5 |

Three explanations cover `let` inside functions and `=` for named arguments. Two explain why a list cannot replace a mesh or a mesh cannot stand in for a scene node. Try `riffglass reference "named arguments"` and `riffglass reference video`. Repairing the first issue alone did not rescue any archived script. No new model ran in this check.

The separate five one-error cases start with a valid panel and a two-second spin. The check applies each proposed edit, compares every source byte and verifies the exported mesh and four quarter turns at 24 fps. It withholds edits for annotations, an unknown label, a wrong unit and a duplicate. The earlier 15-case regression stays at 12. Run `node benchmarks/authoring/argument-guidance.mjs` and pass an optional path to a [c4c329a checkout](https://github.com/vaishakh3/riffglass/tree/c4c329a2b553da3393a2e0b83eaa14cda16f33ad) with dependencies to reproduce the baseline.

### Placing supports

On the [1.5B development set](fixed-15/), all nine independent layouts put every part center at the same height. The nine accepted drafts used a vertical direction for 15 of 18 attachments. Rerunning those 18 final plans still matches every source hash, color, center and dimension.

To place two feet as a single group, try `riffglass reference placement`. Save that module in an asset project and run `riffglass inspect Model --contacts --views front,quarter,high,low`. The row sits under the deck and the badges touch opposite ends. All ten pairs were checked. Four touched and six had a gap.

[Ten descriptions](../../../benchmarks/authoring/placements.mjs) of one two-pin panel now produce the exact expected mesh, up from zero. A panel resting on two pins and two pins supporting a panel give the same assembly. All four previously supported phrasings still work. The reader now refuses four ambiguous or conflicting requests that used to give a different mesh. Compare [before](placements-before.json) with [after](placements-after.json). These are targeted regressions on one design. They measure no change in model success.

Run `node benchmarks/authoring/placements.mjs`. For the baseline, append the path to a [c4c329a checkout](https://github.com/vaishakh3/riffglass/tree/c4c329a2b553da3393a2e0b83eaa14cda16f33ad). Only the reader changes. Both paths use the same compiler and evaluator.

### Running the pilot locally

Run [the opt-in host](../../../benchmarks/authoring/pilot.mjs) from a clean checkout with `npm ci --ignore-scripts` and FFmpeg plus FFprobe on PATH. The [test fixtures](../../../test/authoring-pilot.test.mjs) never enter model prompts. `RIFFGLASS_MEDIA_TEST=1 node --test test/authoring-pilot.test.mjs` exercises both verification stages without a model. For inference obtain [the GGUF from Qwen](https://huggingface.co/Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF/resolve/f86cb2c1fa58255f8052cc32aeede1b7482d4361/qwen2.5-coder-1.5b-instruct-q4_k_m.gguf) separately under its Apache 2.0 terms. The host verifies SHA-256 `cc324af070c2ecbfd324a30884d2f951a7ff756aba85cb811a6ec436933bb046` before loading weights. On Linux x86-64 with a supported CPU, use a separate folder for the optional prebuilt binding.

```sh
tools=$(mktemp -d)
npm install --prefix "$tools" --ignore-scripts --omit=optional node-llama-cpp@3.22.4 @node-llama-cpp/linux-x64@3.22.4
node benchmarks/authoring/pilot.mjs --tools "$tools" --weights "$gguf" --out ../pilot-run
```

Use a new output folder. Each attempt saves the response and, where generated, the project, sample frames, GLB and film. `results.json` holds the [prompts and grammar](../../../benchmarks/authoring/prompts.mjs), checks, resource measurements, failures and hashes. The grammar permits the three required shape families. It cannot choose positions, proportions, names, colors or the number of parts within the 3–24 range. It restricts the syntax and arity, and the plan compiler supplies the film and named controls. Both arms get the fitted camera shortcut. Retry once on an ordinary failure with the entire first answer and feedback, the same seed and a fresh context. A generation limit ends the trial.

[The checker](../../../benchmarks/authoring/judge.mjs) runs in a fresh local process with a bounded V8 heap, an environment allowlist, fixed output paths and a wall timeout. It refuses module imports, host inputs, generated textures, live surfaces and expensive lens, fog and trace effects. These limits apply to the development experiment. They are not a hosted sandbox, a cap on native RAM or a GPU quota. Only eligible scenes proceed to export. A GLB must also survive a Three.js import with matching bounds to 0.01 mm, colors and triangle count. The five PNGs measure framing and yaw at the agreed instants. The decoder checks the timing and frame evidence against the complete PNG sequence. A successful sample set cannot rule out a transient defect between samples.

The host counts the fully formatted prompt, runtime input and decode tokens, and re-tokenized response separately. On this binding the runtime assigns the final prompt token to generation, where it yields the first answer token. `input` includes that token, `output` uses the generated count including a stop token when sampled. `ms.ffmpeg` is inside `ms.renderAndEncode`. Node CPU time and RSS exclude FFmpeg's own process. No price is assigned to local CPU use. Keep the machine load and core assignment with any latency report.

### Placement follow-up protocol

The first pilot repeatedly produced valid solids at incorrect coordinates, duplicate names or the wrong total height. This is a **development experiment using the same three prompts** after seeing those failures. It is not a held-out comparison. Add `--placement` to the pilot command in a new output directory. Keep the frozen briefs, checker, seeds, model and limits. No worked example of a requested object, per-task grammar, hand fixes or image input.

[Both grammars](../../../benchmarks/authoring/placement-prompts.mjs) constrain the model to 3–24 primitives, sequential IDs and a compact JSON layout. Both use the model's chosen `height` and the same uniform scale, lights, camera, turn and exports. The model chooses shape, size, color and placement for **every** part. In `absolute`, every part has a center. In `relative`, the first part has a center and each later part specifies a previous ID, side and XYZ offset. Each model response goes to the unchanged plan checker. Record the full grammar separately from model input tokens. The grammars themselves are applied in the sampler and add compute time.

Compare complete passes per arm on the first attempt and within two attempts. Also report compiler and scene success, geometry and motion checks, error classes, unchanged retries, tokens, elapsed time and representative pictures. Inspect visible parts, physical contact, proportions and prompt fidelity separately. Repeated seeds can give identical outputs. Treat three briefs as three design problems, even when repeated.

### Placement results

**0/18 complete**, including one timeout. [Responses and checks](placement.json) from [b28c8bc](https://github.com/vaishakh3/riffglass/tree/b28c8bc6a81454186cd89525c6d7ba01a7f7794b) retain all 35 saved attempts. The same 1.5B model got two CPU threads. The checker evaluates motion even for incorrect geometry. Neither arm reached the final media build.

| Placement | Trials | Evaluated first / last | Geometry first / last | Motion first / last | Unchanged retries | Input + output | Median tokens / trial | Median wall / trial |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Coordinates | 9 | 8 / 8 | 0 / 0 | 5 / 4 | 6 of 8 | 12,677 + 10,660 | 2,434 | 249.1 s |
| Relative | 9 | 7 / 7 | 0 / 0 | 6 / 5 | 5 of 9 | 13,752 + 9,831 | 1,509 | 176.3 s |

Seven of the 15 evaluated final answers filled all 24 slots. Two relative answers ended in incomplete JSON. The absolute signal at seed 83 exhausted its 900 s generation budget and received no retry. Fewer trials passed motion after feedback in both groups. The relative arm used fewer tokens at the median but **more** in total. No basis here to infer a success or speed advantage.

[Rechecking](placement-visibility.json) reproduced all 150 sampled film frames across 30 evaluated responses. Of the 131 named parts in final coordinate scenes, 109 were invisible from the front and 17 stayed invisible across six views. Relative scenes missed 14 of 63 and nine of 63 respectively. Two relative floats showed identical pictures across five poses. The counts pool parts, so runaway repetition dominates them. A clean framing check can still hide a failed design.

| Coordinate float, seed 17 | Relative bench, seed 83 | Relative signal, seed 17 |
| --- | --- | --- |
| ![A column of extra cylinders extends into the distance](placement-float.png) | ![Both supports are beside the seat](placement-bench.png) | ![The orange board extends in depth instead of to the right](placement-signal.png) |
| The front hides a long chain. | Blue supports flank the seat at the same height. | The cap extends on Z instead of X. |

The host filesystem became read-only after 15 trials. We copied the 30 saved answers byte for byte, checked the pinned protocol, skipped completed trials and ran the remaining three on temporary storage. An interrupted generation for absolute signal seed 43 had no saved answer or counters. It restarted from the same seed. Aggregate usage covers saved answers only. The report's top-level elapsed time and model load describe only the continuation. Per-trial clocks exclude downtime. Treat all timing as descriptive under changing shared load. No inference cost or cache stats were available.

Run `node benchmarks/authoring/summarize.mjs docs/release/agent-proof/placement.json` for the scores and `node benchmarks/authoring/inspect-pilot.mjs docs/release/agent-proof/placement.json` for the frame replay. The [portable export control](portable/README.md) separately fixes geometry before comparing toolchains. All 36 deliveries passed after an order-sensitive checker was fixed. A second viewer exposed motion drift in six sparsely keyed exports. The report includes the failed first run and every revised check.

### Count and proportion protocol

The placement follow-up overproduced solids, centered identical supports and mixed up axes. The next **development study** tests two [count-first layouts](../../../benchmarks/authoring/layout.mjs) on the same three familiar briefs. This is exploratory. Treat each product as one design problem. Repeated seeds do not supply independent prompts.

- The first two fields of a JSON array are the height in metres and the number of design rows. After that choice the grammar requires exactly that many rows. Every count 1–24 and every six-digit color is available on every prompt. No part list, palette, role, solution or worked product comes from the checker. The model chooses quantity, primitive, color, placement, size and height.
- Each row makes one primitive or a pair on X separated by two widths. The first starts at the origin. Others name an earlier row and a face. A compound direction like `below-left` puts the part below the anchor and shifts it left by 30% of its own width. These are deliberately restricted spatial choices. The compiler emits a real `.row` for each pair. The whole model scales uniformly. The same 3–24 solid and 20,000 triangle limits apply after expansion.
- In `dimensions` choose a tuple of integers from 1 to 24 for each part. In `proportions` choose from a shared vocabulary of shapes such as `broad` or `thin`. That arm includes the numeric mapping in the system prompt. This changes both the choice space and the prompt length. Both go through the same public plan compiler, light rig, turntable and [checker](../../../benchmarks/authoring/judge.mjs). The earlier geometry, motion and artifact thresholds are unchanged. No access to images or human repair.
- Run seeds 17, 43 and 83 in both arms, counterbalancing the order, both on Qwen2.5-Coder-1.5B-Instruct and on [Qwen2.5-Coder-7B-Instruct](https://huggingface.co/Qwen/Qwen2.5-Coder-7B-Instruct-GGUF/resolve/13fb94bfda8c8cf22497dc57b78f391a9acb426a/qwen2.5-coder-7b-instruct-q4_k_m.gguf). Add `--layout` to the [pilot command](#running-the-pilot-locally) and choose a fresh directory for each set of weights. The host checks both SHA-256 digests. Use the same CPU binding, sampling settings, context limits, budget, prompt and one-retry policy per arm across model sizes.
- Report **complete deliveries** first and after feedback, each intermediate check, token counts and timing, failures, unchanged retries, the frequency of pair use, every answer and rendered examples. Separately inspect physical contact, hidden parts and artistic limitations. These mechanical checks can accept implausible designs. Use unfamiliar prompts before drawing any general conclusions. A shorter encoded plan alone says nothing about cumulative context or a model's success rate.

### Count and proportion results on 1.5B

**0/18 complete after repair.** All 36 responses compiled, evaluated and showed the requested turn. None satisfied the asset checks. Both arms stopped before export. The [raw report](layout-15.json) includes every model reply. Its original revision `e106fe5` has the same tree as [3f5c7d5](https://github.com/vaishakh3/riffglass/tree/3f5c7d5be7d80dfbb5dcaa6868589647272a83dd) in current history.

| Sizes | Asset first / last | Complete first / last | Same answer twice | Total input + output | Median tokens per trial | Median seconds per trial |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Dimensions | 0/9 · 0/9 | 0/9 · 0/9 | 5/9 | 10,211 + 1,302 | 1,300 | 283.14 |
| Proportions | 0/9 · 0/9 | 0/9 · 0/9 | 9/9 | 13,017 + 1,916 | 1,553 | 356.32 |

No response used `pair`. Every generated float had three pieces for four requests. Every bench had two pieces for three requests. Five of six final signs had at least one of each requested shape and color but got the height order wrong. The last sign used all 24 slots. The same input and output budget applied to both sizes of model. Load varied on the shared host. The [7B trials](layout-7/) recorded one mechanical pass in 18. The board and post had the same center height to practical precision. A single floating-point step passed the strict test, and the sign of that tiny difference reversed on GLB readback. A [separate numerical audit](tolerance/) retains every original decision and tests a 1 mm directional margin.

| Float, dimensions, seed 17 | Bench, proportions, seed 17 | Sign, proportions, seed 83 |
| --- | --- | --- |
| ![Two ivory boxes hide a third, red one](layout-float.png) | ![Two yellow bars side by side](layout-bench.png) | ![A repeated forest of posts with one orange strip](layout-sign.png) |

This is a non-blinded review of selected failures. The red and ivory end boxes occupy the same position on the float. Both bench pieces are yellow. More shapes hide behind the silver pillars. [Replaying all responses](layout-15-visibility.json) reproduced 180 sampled pictures byte for byte. The front view missed 7 of 24 final parts with dimensions and 18 of 45 with proportions. Six views missed zero and 12 respectively. Every film passed motion even when individual pieces stayed hidden. Recompute with the `summarize.mjs` and `inspect-pilot.mjs` commands above using `layout-15.json`.


### Fixed inventory protocol

Freeze [the authoring code](https://github.com/vaishakh3/riffglass/blob/96eb152ee1257913542ef200b6f427f44bb42815/benchmarks/authoring/grounded.mjs) before examining the [held-out prompts and checks](holdout/). The development products above have informed the design. Never pool their results with new designs. Use all three seeds on each registered prompt for both model arms, alternating the order within each model. Use both Qwen2.5 Coder models and limits from the count and proportion study. A script runs each distinct reference once, at the first seed. It makes zero model calls. Report that separately.

**Question.** When a parts list includes shapes, counts and swatches, can we preserve those facts from the text and spend a small model's attention on arrangement? Does seeing an initial suggestion help compared with deciding every placement? Do those decisions improve on leaving a draft alone?

1. The offline [draft reader](https://github.com/vaishakh3/riffglass/blob/96eb152ee1257913542ef200b6f427f44bb42815/src/brief.mjs) only sees the public description. It recognizes a limited English vocabulary, associates literal swatches and fills a reviewable inventory. It takes the midpoint of a stated overall height range, or 1 m when absent. The request, deliverable contract, inventory and chosen height go to both arms. A grammar requires one size and one placement per group, the first fixed at the origin. Above and below repetitions spread along X inside 88% of their anchor width. Score the resulting geometry and artifacts as before, even if the inventory was wrong.
2. In `inventory`, the model chooses all proportions, directions and anchors. In `review`, the host also proposes a layout from size adjectives, nearby attachments and defaults. The model can answer `[]` to accept that entire proposal or return the complete layout. The reference uses the proposal alone. Report unchanged acceptances and identical layouts separately from changed outputs. A successful copy is evidence about the host. The two model arms differ in prompt length and permitted output, so this tests the workflow, not an isolated attention effect.
3. When reading a brief fails, both models get the previous `proportions` protocol. The reference records a failed proposal. Revisions require an accepted parent **in the same method and seed**. The model sees that parent's group list and original request and returns a group letter and a new hex color. Both arms have identical edit rules. The reference only changes a unique group matched by original swatch, name or primitive, given one new swatch. A blocked edit stays on the schedule. No manually supplied starting model.
4. Record first pass and success after at most one diagnostic reply. Compare each model to itself on the same task and seed. Report counts by track and wording variant, blocked parents, repeated answers, errors, total input and output, CPU and elapsed time. Variants and seeds reuse designs. Keep scores for free-form work technical only. Use actual GLB, decoded MP4 and timing evidence and review pictures separately. No live vision, human intervention or privileged test data in prompts. No inference price or cached-token estimate.
5. Use the frozen code for every arm. A failed checker, invalid plan, exhausted generation or interrupted attempt stays in the record. [The runner](../../../benchmarks/authoring/run-study.mjs) journals each call before starting it. With `resume: true` and the same configuration it can continue from the last saved result. It cannot silently sample a replacement. The working directories contain raw input and intermediate media. Use a trusted local directory, protect its contents and keep it outside the repository.

Reproduce with the [local prerequisites](#running-the-pilot-locally) and a clean checkout of [96eb152](https://github.com/vaishakh3/riffglass/commit/96eb152ee1257913542ef200b6f427f44bb42815). Choose a fresh `OUT` directory name for each model. Omit both weights and tools for a reference run. Examples use environment variables for local paths. Both weight digests and the native binding version are checked.

```sh
export OUT=../fixed-15 TOOLS="$tools" WEIGHTS="$gguf"
node --input-type=module - <<'JS'
import { runStudy } from './benchmarks/authoring/run-study.mjs';
import { grounded } from './benchmarks/authoring/grounded.mjs';
const { OUT, TOOLS: tools, WEIGHTS: weights } = process.env;
for (const suite of ['pilot', 'holdout']) {
  await runStudy(grounded, { suite, out: OUT + '-' + suite, tools, weights,
    ...(!weights && { reference: true, seeds: [17] }) });
}
JS
node benchmarks/authoring/study-summary.mjs --verify "$OUT-holdout/results.json"
```

[Frozen reference results](fixed/README.md) include the source, GLB, film and 15 sampled images from the three successful development prompts. All eight unseen simple prompts failed during parsing. The two paint edits were blocked. Treat this version of the held-out prompts as regression data after the first exposure.

[Qwen2.5 Coder 1.5B](fixed-15/) accepted the suggested layout on all nine familiar trials. Every independent placement failed, including all nine retries. Compare the [actual frames](fixed-15/pilot-views.png).

The [summary](../../../benchmarks/authoring/study-summary.mjs) verifies the saved schedule and counters. `--verify` also compares the local manifest, journals, prompt and grammar, source, GLB and film digests. A report shared without the private run directory supports recounting, not that second check.

### Spatial draft protocol

**Question.** When the reader can resolve forward references and separate opposite pairs, how many new requests make it through verified delivery? Does a model changing or reviewing the same inventory improve the result? This measures the combined workflow. Dependency order and names such as `pins_left` already convey placement information to **both** model arms.

The [new prompts and checks](transfer/) were frozen independently in [a06db48](https://github.com/vaishakh3/riffglass/commit/a06db4824500086258e413d0114b0050e996466b). The person or agent constructing a checker is separate from the planner developer. The planner was written and this protocol registered before opening these prompts or running this planner against them. Development and the original held-out prompts already informed the implementation. Keep those results as regressions. The transfer set is small and limited to this task format.

1. The primary test uses [the deterministic planner](../../../benchmarks/authoring/spatial.mjs) once on **every** registered transfer prompt with scheduling seed 17. No calls, repair or per-prompt tuning. Count a success only when the frozen checker accepts the required artifacts. A refused plan counts as a failed attempt. Block a revision without an accepted parent. Report revisions both per scheduled edit and per attempted edit. Keep each track, variant and pair separate. Independent aesthetic review remains open.
2. Run the same reference on all pilot and original holdout tasks. Also try the unmodified [original planner](https://github.com/vaishakh3/riffglass/blob/96eb152ee1257913542ef200b6f427f44bb42815/src/brief.mjs) on the new suite. Use the same runner and engine as v2 with only `src/brief.mjs` replaced by those frozen bytes and `grounded` as the protocol. Save both revision and file digests. This is a paired planner comparison, with neither arm trained or adjusted on those results.
3. Secondary, exploratory model arms use Qwen2.5 Coder Instruct 1.5B and 7B, Q4_K_M, once per prompt and method at seed 17 on the new suite. Retain all original [fixed inventory](#fixed-inventory-protocol) limits, feedback, alternating order and parent rules. Use the v2 reader, unchanged model prompts and grammar. Both arms see the same resolved groups. Only review sees the layout and can reply `[]`. The no-model edit uses `repaintModel`. Models choose a group letter and a literal swatch. Distinguish copies from changed layouts and count shared fallback prompts. One seed per method gives no estimate of variation across seeds. Never pool the pilot, first holdout, new suite or distinct models.
4. Keep each attempted plan, diagnostic, call count, time and input/output usage, including failures, interrupted runs and blocked parents. Verify local journals and file digests, inspect the sampled frames, report the original scores and document any additional concerns separately. Do not use task IDs, judge internals, held-out assets or expected dimensions as planner inputs. Compare success, edits and saved work within matched conditions only. No monetary or hardware extrapolation.

Use [the same local setup](#running-the-pilot-locally) and the frozen protocol checkout. Choose a new output directory per method. Verify both manifest files first. For a model run, supply `tools` and `weights` as in the previous protocol, omit `reference` and run only `transfer`. The baseline uses a separate copy of this checkout with the one file substitution above.

```sh
sha256sum -c docs/release/agent-proof/holdout/SHA256SUMS
sha256sum -c docs/release/agent-proof/transfer/SHA256SUMS
export OUT="$(mktemp -d)"
node --input-type=module - <<'JS'
import { runStudy } from './benchmarks/authoring/run-study.mjs';
import { spatial } from './benchmarks/authoring/spatial.mjs';
for (const suite of ['pilot', 'holdout', 'transfer']) {
  await runStudy(spatial, { suite, reference: true, seeds: [17], out: process.env.OUT + '/' + suite });
}
JS
node benchmarks/authoring/study-summary.mjs --verify "$OUT"/*/results.json
```

### Frozen results and later repairs

- [Reviewing the spatial draft](spatial-models/) added four deliveries per model. Each extra pass was an unchanged copy. Half the prompts had identical input in both arms. Only 7B passed either repaint.

- In the [first 1.5B holdout](fixed-15/#held-out-results), both arms used the same fallback on every prompt. Each delivered 0/24 simple designs. Five open exports passed technical checks. [Two blinded AI reviews](fixed-15/#brief-adherence) found none with all the requested features.
- With the [same frozen workflow at 7B](fixed-7/), both arms still delivered 0/24 simple designs. Both produced the same six open films. [Two new blinded AI reviews](fixed-7/#what-the-open-films-show) agreed that every film missed at least two features.
- On the [next four designs](spatial/), both offline readers delivered 4/8 descriptions. The new workflow refused both paint changes. Both earlier edits passed.
- [After reading these briefs](spatial/#after-seeing-the-prompts), the revised offline planner passed all eight descriptions and both paint changes. This is a regression result. The 21 distinct movies, source and indexed GLB checks can be [verified locally](spatial/#verify-offline).

## Editing the same synthesizer in three languages

[First attempts and receipts](literal/) · [Frozen protocol](../../../benchmarks/authoring/literal/PROTOCOL.md)

The three sources describe one small tabletop synth. Each prompt asks for one change or a refusal. We gave both Qwen2.5-Coder models the same slot keys and checked geometry, paint, reusability, independent imports and a 48-frame film. Of six supported requests, 1.5B delivered **0 in Riffglass, 1 in Three.js and 1 in Blender**. The 7B scores were **1, 5 and 3**. Even on this small task Riffglass used more tokens than Three.js. Neither model delivered the relative move in any language. The separate no-source control got zero and one exact answer respectively.

One 7B Riffglass call (q2) stopped when the worker was interrupted. We counted the miss and kept its incomplete usage as a lower bound. Even a correct answer there would leave Riffglass behind Three.js by three. There was no retry. Neither model's results generalize to full programs, other assets or a language ranking.

All 18 reference edits and five other distinct legal edits passed the delivery checks. An AI reviewer inspected frames 0, 10, 24 and 37 of those films and the three parents. The reference views agreed on the pad shapes and dial colors. A physically valid turntable could still show the wrong dial in violet or an oversized knob. On q7 both models supplied 0.21 in Riffglass but picked the wrong field. On q8, 7B supplied 0.12 for the radius of a requested 120 mm diameter. Test explicit part and unit selection on **fresh** requests before crediting any change to the interface.

### Naming the part and field

To change the anchor or face of an existing part, use [named moves](placements/). In eight successful cases the discovery and request together took 481 tokens. Full review replies used another 5,301. These were scripted edits on known assets. On [36 new English requests](placements/english.md#what-changed-on-three-other-models), the revised reader matched 17/21 relations and all 15 refusals. Six of seven eligible previews matched the typed moves.

With the [part sheet](../../javascript-api.md#edit-one-named-part-with-a-measurement), the host can bind all 13 independently controlled fields on this synth. The [regression test](../../../test/part-sheet.test.mjs) supplies each of the six intended edits by hand. Each matches the exact typed literal, changes at least one of two views and declines if the caller protects the dependent film. On [two different models with 16 new requests](fields/), Qwen 7B matched 5/12 edits with either typed or part controls. The part interface missed all four refusals on both 1.5B and 7B.

| Discovery call on `Model` | UTF-8 bytes | Tokens |
| --- | ---: | ---: |
| `controls` | 4,028 | 1,518 |
| `controlSheet` | 1,200 | 490 |
| `partSheet` | 774 | 321 |

Use [synth.rg](../../../benchmarks/authoring/literal/synth.rg) unchanged as `main.rg` in an otherwise new asset project. Encode the compact `JSON.stringify` of each return value with `js-tiktoken` 1.0.21, `o200k_base`. Excluding the host-managed `sheetRevision` gave 451 and 283 tokens on the two sheets. The part sheet omits IDs, aliases, choices, steps and controls it cannot bind to one part. These counts exclude the user request, tool catalog and reply. The [opt-in MCP catalog](../../benchmarks/authoring/directions/mcp-parts.json) grew separately.
