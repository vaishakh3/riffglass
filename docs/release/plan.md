# Riffglass engineering plan

Keep `.rg` as the source of truth. A creator should be able to change a prop, play the game, pick a recorded event and deliver a film from the same project. Source, preview, simulation and exports must agree.

Riffglass 0.1.0 is a prototype. All six [release gates](evidence.md) remain open. See [tested platforms](support.md) and [raw benchmarks](../benchmarks/README.md).

## Current priorities

The next release should make it easier to ship a browser game and direct a film from the same project than to maintain two pipelines. Compare the entire workflow with a capable Three.js implementation. Also measure the renderer in isolation so an advantage in the editor cannot hide a slow frame.

### Wet-forest rally milestone

Build an original stage and direct a recorded run into a wet-weather film. The [rally specification](wet-forest-rally.md) tracks the observable effects in the Three.js reference, the shared game and film workflow, and the matched comparisons required to claim parity.

### What to build next

| Order | Deliverable | Pass condition |
| --- | --- | --- |
| 1 | Make repeated scenery and a moving cast cheap to draw. [Sunthread](../examples/sunthread/) already flies through 1,037 named props. [Compare](../benchmarks/stages.md) WebGL2 moth submission, culling, buffers and shader work first. | Keep the image, visible population, shadow passes and animation. Beat Three.js by ≥10% on median **and** p95 completed time per profile. Report CPU submission and frame pacing separately. |
| 2 | Ship the game from a cold browser. Test a lit level with real controls, then a 4,096-object level. Measure the [entire offline download](../benchmarks/web-transfer.md), startup, HUD, input delay, memory and a lost context. | Match the recorded route and final state. Reach ≥59 displayed fps, p95 ≤20 ms on a 60 Hz device for five minutes. Include desktop and mobile adapters. A software run checks correctness. |
| 3 | Keep common assets editable. Import [instanced](../formats.md#read-an-instanced-glb) and [meshopt](../formats.md#read-a-meshopt-glb) GLBs. Export [pickable GPU instances](../formats.md#gpu-instances-in-a-frozen-scene). Exercise quantized skinning, morphs, color maps and motion through independent tools. | Zero validator errors. Recover instance IDs and keep animated corners within 1 mm. Publish losses, file size and build cost. |
| 4 | Turn a finished run into multiple edits. Change one shot, a focus cue or a sound. Compare cold, cached, interrupted and shuffled exports with the same encoder. | Match every unchanged frame and PCM sample. Verify cut frames and decoded sync. Target ≤0.90× Three.js delivery time and a 30 s 1080p preview in ≤60 s on reference hardware. |
| 5 | Help humans and code agents make safe changes. Keep source, [lock unrelated parts](../../test/protected-part-sheet.test.mjs), then show the changed camera or object. Measure independent creators and [model trials](../../benchmarks/authoring/lock-trials/PROTOCOL.md) separately. | Zero accepted changes to protected outputs. Count misses and retries. Target half the edit-to-delivery time and ≥80% independent first deliveries within 45 minutes. |

Start with the first failing condition. Work on independent assets, tests and authoring features in parallel when they do not interfere with measurements. [Box movement](../benchmarks/box-motion/) and [replay sampling](../../test/stage-wide-storage.test.mjs) have deterministic checks. Hardware performance, blind film reviews and creator outcomes remain open.

**Deferred** · [Digital humans](../benchmarks/portrait/) remain an optional example. Resume dedicated research after the core game and film targets are met.

## Scorecard

Track these dimensions across the work above. P0–P12 label the [earlier work and evidence](#evidence-since-the-audit).

| Dimension | What the evidence shows | Next test |
| --- | --- | --- |
| 1 · AI generation reliability | [Spatial edits](agent-proof/space/) produced 3 and 5 newly accepted errors. Both models missed all refusals. [Constrained generation](agent-proof/typed-layout/) reached 3/6 and 5/6 builds. | Test fresh briefs with all drafts, retries, refusals, accepted mistakes and token costs retained. Require improvements on both profiles. |
| 2 · Token and context efficiency | Focused MCP used 85.7% fewer text tokens than the full server in a [scripted replay](agent-proof/README.md#focused-authoring-replay). | Target ≥80% fewer total input and output tokens through verified delivery in live trials. Include repeated context and repairs. |
| 3 · Visual quality and self-correction | [Orbit previews](../benchmarks/angle-recovery/) revealed four blocked details and declined three shots as predicted. [Edge measurements](../benchmarks/angle-recovery/#do-the-revealed-edges-stand-out) found 51.7% near-equal pairs around the two studs. | Test fresh shots and compare a reversible finish change with keeping the original. Keep mean absolute RGB error ≤4/255 on matched scenes. |
| 4 · Editability and reusability | [Keeping part sizes](agent-proof/placements/rigid.md) raised verified typed moves from 6/21 to 21/21 on three fresh models after a checker repair. English reproduced 20 of those moves. | [Three successive changes](../benchmarks/second-bell/) kept all nine GLBs and the stereo WAV intact and used 86.0% fewer text tokens than full files. [The new cache](../benchmarks/second-bell/#what-changed-in-the-finished-film) saved 216 of 288 redraws across those edits. All 384 frames and four soundtracks matched the baseline. |
| 5 · Rendering efficiency | [Six software comparisons](../benchmarks/stages.md) met the median target on point estimates. Two missed p95. A [sun map change](../benchmarks/game-shadows/README.md) matched 476 pictures but raised moving Zephyr median time by 13.7%. It was rejected. In the [four-way simulation test](../benchmarks/game-steps-3/) Rimepost’s p95 rose 17.2% on the primary candidate. Only exploratory D passed. | The [nine-route confirmation](../benchmarks/game-steps-4/) found three primary CPU wins, two Aphelion spikes and +5.35% p95 for Gallery. Keep the baseline. Profile the two regressions first. Test [moving and still views](../../benchmarks/game-shadows.md) on hardware. Target median and p95 frame times ≤0.90× Three.js and ≤1.05× the previous release on unaffected workloads. |
| 6 · Asset interoperability | [Six fixed-axis clips](agent-proof/portable-subframes/) passed the 0.1 mm frame-start check in Three.js and Blender at 24 Hz. | [Rig transfer](../benchmarks/rig-motion/) failed 2/16 readings after Blender resampled two off-frame peaks. [Keeping Actions](../benchmarks/rig-motion/sampling/) passed 4/4 on a 5 ms clock and retained 1,140/1,140 stored timestamps. Next compare edited curves with the original source in independent readers at ≤1 mm per corner. |
| 7 · User accessibility | [SwiftShader](../playground/README.md) showed 12/16 control edits in under a second. [Creator trials](evidence.md#release-metrics) remain open. | Target loaded edit-to-preview p95 ≤1 s. Test keyboard and screen reader access. Aim for ≥80% of 8–12 creators to deliver independently within 45 minutes. |
| 8 · Production readiness | [Thirty clean builds](clean-builds/linux-x64.json) matched on Linux x64. | Repeat 30 builds per supported platform. Check recovery after cancellation, identical software frame and audio hashes, and decoded sync within one frame. |

<details>
<summary>Earlier results on editing the right part</summary>

**Catch edits to the wrong part.** Replacing source with [spatial rows](agent-proof/space/) cut input by 28.7% but also cut verified edits from 5/8 to 2/8 on 1.5B and from 6/8 to 2/8 on 7B. Keep the source. The [part check](../../benchmarks/authoring/SPACE-GUARD.md) stopped 36 more wrong proposals in 80 synthetic probes while keeping all eight intended changes. An independent [field and value check](../../test/space-change.test.mjs) rejected the remaining 24 substitutions. It needs a trusted measurement from outside the model. In [72 fresh attempts](agent-proof/selection/), guidance saved 15.69% of input tokens but lost three verified edits on 1.5B and one on 7B versus full source. Test per-field lock eligibility and detection of two-control edits separately. In a [paired layout study](agent-proof/layout-repair/), both models declined every retry. Only one of 24 pairs had a draft the SDK could inspect. With a reviewed inventory, [full JSON and short attachment lines](agent-proof/links/) both yielded 0/6 builds on each model. Both declined every request. Test whether the models can distinguish feasible designs from contradictions before asking for any layout.

</details>

### How to judge an improvement

Freeze briefs, checks, tools and model settings before comparing runs. Report first attempts and repairs separately. Count interruptions and abandoned runs, and record human help. For each model report confidence intervals, cached input, time to first valid scene and time to verified delivery. Target ≥90% end-to-end success for capable models on a preregistered set of simple tasks.

Compare a local edit with resubmitting the whole file from the same revision. Count bytes, tokens, invalidated work and elapsed time. Preserve revision checks and final quality. Keep inference opt-in. Run other checks in CI without model credentials.

### Full targets for games, films, assets and creator studies

Measure correctness first. A faster run with missing shadows, different texture resolution, a shorter draw distance or an altered camera fails comparison. Use native idioms on both sides, including Three.js instancing, culling, static shadow updates and suitable add-ons. Keep the cost of shared fixture preparation separate. Give each engine the same opportunity to cache resources. Keep a shared-shader control alongside independently authored scenes.

| Workload | Target for this cycle | How to decide |
| --- | --- | --- |
| Interactive play | ≥59 displayed frames/s on a 60 Hz display, p95 interval ≤20 ms, p99 ≤33.4 ms, ≤1% over 33.4 ms for 5 min | Measure input through display on desktop and mobile hardware. Report cold first playable frame, dropped frames, memory high-water mark and context recovery separately |
| Matched rendering | p50 and p95 completed-frame time ≤0.90× Three.js on each profile, ≤1.05× own previous release on unaffected workloads | Small chase, lit yard, mostly offscreen level, animated characters, moving water. Include uploads, draw calls, visible and shadow triangles, CPU submit and completed-frame time |
| Picture quality | Mean absolute RGB error ≤4/255 on matched scenes, ≤1/255 between Riffglass renderers on controlled interior pixels | Predeclare framing, masks and tolerances, report p95 and fraction above 8, include silhouettes in full-frame results. Compare multiple times and record stills. Use optical tests and blind review for intentional differences |
| Film delivery | ≤0.90× Three.js plus the same encoder at equivalent quality, for sequential and shuffled frames. A 30 s 1080p preview in ≤60 s on reference hardware | Record cold and warm runs, frames/s, encoding time, peak RSS, bytes, exact frame and PCM counts, decoded sync within one frame and BT.709 patch errors. Track high-quality samples per pixel separately |
| Determinism | Identical software frame and PCM hashes for ordered, shuffled, resumed and multi-worker runs on one pinned host. Zero unintended changes across cuts | Check recorded take digest, shot trims, retimes, animation, audio and captions. Run 30 clean builds per supported platform. Publish per-adapter GPU error distributions |
| Asset pipeline | Zero validator errors, named losses for unsupported inputs, geometry and animation within 1 mm for the meter-scale rig corpus, p95 build time and bytes ≤Three.js equivalent | Round-trip textured, layered, rigged, morphing and compressed assets through the pinned validator, GLTFLoader and Blender. Record samples, warnings and size independently |
| Authoring and creativity | Loaded edit-to-preview p95 ≤1 s. Median cross-output change time ≤0.5× paired Three.js workflow. ≥80% independent first deliveries within 45 min | Counterbalance tools for 8–12 creators with the same briefs and assets. Score task success, revisions, failures and tool switches. Show anonymous films in random order and grade composition, material realism, motion, temporal stability and originality separately |

For comparative timings use the same browser, adapter, DPR, resolution, precision, antialiasing, sample count, poses and lighting. Prewarm each path, alternate order ABBA and repeat at least five independent blocks. Retain raw samples, versions, hashes and failure counts. Report run-level ratios and a paired 95% bootstrap interval. Only call a target beaten when the interval clears the target and correctness passes. Cap frame cadence results at refresh rate and measure throughput independently with a GPU fence or readback. Label software WebGL, hardware and CPU-only results separately. A smoke run checks correctness only. Retain losses and unmeasured rows in reports.

<details>
<summary>Run the local and integrated checks</summary>

Run the quick suite with `npm ci --ignore-scripts` then `npm test`. For the integrated Linux profile set `RIFFGLASS_CHROME` to a Chromium executable and set `RIFFGLASS_MEDIA_TEST`, `RIFFGLASS_MCP_HTTP_TEST`, `RIFFGLASS_STUDIO_TEST` and `RIFFGLASS_MEDIA_STUDIO_BROWSER` to `1`. Run `npm test -- --test-concurrency=1` with FFmpeg and ffprobe on PATH. Use the [benchmark commands](../benchmarks/README.md) outside the test run to avoid timing unrelated work.

</details>

## Evidence since the audit

These notes record results and open questions at the time of each study. Follow the [scorecard](#scorecard) for current priorities.

<details>
<summary>P0–P4 · Measurement, language, generation, MCP and inspection</summary>

### P0 · Measure

The [historical experiment](agent-proof/README.md) left a stronger signal about authoring friction than about drawing speed. Across 38 trials there were 275 reference calls and 58 failed reads out of 113. In the last round only three of nine trials passed a single brief. Even those three accumulated 194,915–361,960 reported tokens. The old host sent every tool and the entire conversation on every turn. It discarded pictures and checked two unequal frames. The reports do not preserve enough detail to attribute the bill to individual messages or distinguish all repair attempts. The [rendering results](#evidence-since-the-audit) already support testing a more useful workflow.

[Archived runs and scripted baseline](agent-proof/README.md#scripted-creation-edit-and-export) recorded. [First live local trials](agent-proof/README.md#first-local-model-results) include all 36 responses. The 1.5B model completed 0/18 briefs after repair.

Separate model usage, inference time, tools, compile/evaluate, geometry, shader readiness, preview, encoding, storage, CPU and peak memory. Mark unavailable counters explicitly.

### P1 · Language

- [Local names in diagnostics](agent-proof/local-guidance.md) preserve 41 error locations and six repaired programs. Recheck the new hints on fresh model calls.

- [Starter and searchable signatures](agent-proof/README.md#compact-reference) tested. Four reference replies fell from 15,662 tokens to 821.
- [Diagnostic context and checked edits](agent-proof/README.md#checked-repairs) cover placement, units and syntax.
- [Call and scene guidance](agent-proof/README.md#explaining-the-first-error) explains five of nine archived first errors. None of those scripts compiled with one repair.
- In a [separate paired trial](agent-proof/call-trials/), a compiler note raised 1.5B from 0 to 2 correct one-line repairs out of six and 7B from 1 to 5.
- A [fitted turntable](agent-proof/README.md#fitted-turntable) takes one line.
- [Three camera expressions](agent-proof/README.md#move-a-camera-over-a-clip) fell from 66 to 23 tokens. All 360 sampled camera and shutter states matched.
- [Fitting a named detail](agent-proof/README.md#put-one-part-in-frame) increased its projected area 14.1× on a clock and 31.9× on a radio. A shield still hid both studs in the occlusion test.
- [Repeated geometry](agent-proof/README.md#repeated-parts) fits in 13–14 source tokens for eight named copies. Measure model results next.

Compile every example. Count tokens with a pinned tokenizer. Check failures for wrong units, order, names, imports and exports. Preserve existing source, codes and locations.

### P2 · Generation

- [Moving named parts](agent-proof/placements/) saved eight expected changes, refused eight and matched 9,756 GLB triangle corners in Three.js. The full reviews cost 5,301 tokens for the eight saves.

- [Offline directions](../benchmarks/authoring/directions/) produced 15/40 correct proposals on Breeze, six with labels alone and 20/20 correct refusals in both arms. The first [transfer](../benchmarks/authoring/directions/transfer/) improved 11→16/48.
- On [three fresh starters](../benchmarks/authoring/directions/templates/) the next revision improved 8→9/48 with no wrong edits or losses. Both missed +12.
- [Waymark](../benchmarks/authoring/directions/waymark/RESULTS.md) fell from 13 to 12/42. All 18 refusals passed. Both versions missed every contextual edit.
- [Later replays](../benchmarks/authoring/directions/templates/RECHECK.md) reached 36/40, 33/48 and 22/48.
- [Signed measurements and conversational edits](../benchmarks/authoring/directions/REPLAY.md#a-later-check-of-signed-measurements) took the second to 34/48 and Waymark to 19/42 on the same requests.
- The [market recheck](../benchmarks/authoring/directions/market/) still missed one valid title edit. Both checks use familiar wording. Test how well the [two local models](../../benchmarks/authoring/chooser/PROTOCOL.md) distinguish context from conflicting instructions.
- [A compact control sheet](../benchmarks/README.md#finding-the-right-control) reduced complete SDK listings by 58.7–79.7% in tokens.
- [Drafts](../javascript-api.md#sketch-a-prop-from-words) resolve named supports offline.
- [Ten phrasings of one panel](agent-proof/README.md#placing-supports) place the same pair of pins underneath. Four conflicting requests are refused.
- A [mounted row](../part-contacts.md#check-a-mounted-row) can now follow a wall. All eight development rows touch their support and four explicitly shifted pairs have clearance.
- On [44 independent requests](agent-proof/face-trials/) correct placements rose from 8/32 to 15/32. Both readers wrongly accepted four of twelve conflicts.
- A [later replay](agent-proof/face-trials/recheck.md) passed all 44 known requests.
- [Repaint one group](../javascript-api.md#repaint-one-group) changes a single color control, including one side of an opposite pair.
- [Model plans](../javascript-api.md#start-from-a-model-plan) lower to named parts and controls in plain source. Use `place` to attach parts by measured bounds and `fitSize` to resize an assembly uniformly. The 24-part radio test preserves all positions through a color edit and the full GLB through a duration edit.
- [Shot plans](../javascript-api.md#cut-between-views-of-the-same-model) produce up to eight named camera cuts. A three-shot edit changed only the middle pictures. Standard and editable GLBs retained identical bytes.
- [One camera edit and one retime](../benchmarks/shot-reuse/) each saved all 16 outer draws. Both edited movies matched clean renders byte for byte. Compare model results with direct source and measure elapsed time for larger cuts.
- The [render budget](../render-quality.md#set-a-render-budget) caps each delivery by frame count, duration, resolution, samples, rays, photons and audio before reuse or rendering. Check aggregate jobs and time separately.

Change one material, shot and duration independently. Check unrelated source bytes, geometry hashes, film samples, work avoided and refusal at each budget boundary.

### P3 · MCP

- [Declaration reads and checked patches](../mcp.md#local-source-edits) preserve surrounding bytes and recheck revisions. Control previews accept one English request. Apply checks both the source revision and the preview fingerprint.
- [Focused authoring](../mcp.md#focused-authoring) narrows tool discovery and output.
- [Control sheets](../mcp.md#choose-a-discovery-method) reduced standard discovery, preview and apply from 9,349 to 2,247 tokens on the 37-control desk. Focused search for the known setting used 610 tokens.
- A [part sheet](agent-proof/README.md#naming-the-part-and-field) exposed all 13 direct fields of a synth in 321 tokens, down from 490 with IDs. The optional schemas add 558 tokens to each catalog. Test selection on unfamiliar projects. A worker verifies the completed MP4 and WAV against the manifest and optionally the PNGs.
- [Finch](agent-proof/README.md#focused-authoring-replay) used 85.7% fewer simulated tokens with matching outputs. Measure the effect in live authoring.

Run a blank project through to actual artifacts over stdio. Exercise stale edits, concurrent writers, missing permissions and cancellation. Local and API hosts must work without embedding secrets.

### P4 · See and verify

- [Mesh and film sheets](../inspection.md) now show angles, cuts, contact clocks, poses, clipping and occlusion in the CLI, API and MCP.
- [Named parts](../render-quality.md#check-the-framing) let the lettering on a sign have its own margin. In `LastTrain` the support left the frame on all 16 samples at stride 6. The letters cleared 5% on all 16, with too few ray hits to judge visibility on two.
- [Control previews](../javascript-api.md#preview-before-saving) show proposed and saved images at matched angles or frames, including per-picture change counts.
- [All 17 tiles](../benchmarks/preview-control/) matched a temporary copy. Only one of five median times improved.
- [Reusing the saved program](../benchmarks/preview-control/#reusing-the-saved-program) removes one compilation. All 80 timings kept the same images. Timing intervals include a tie.
- [Two candidate optimizations](../benchmarks/preview-control/PHASES.md#testing-two-lower-level-changes) preserved 224 previews but missed the CPU target.
- [Keeping one saved mesh sheet](../benchmarks/preview-control/#keeping-one-saved-sheet) cut CPU time 30% and 50% for two successive same-layout edits on two assets. All 320 previews matched. Full-session elapsed time rose on the cup. Measure in an interactive editor next.
- [Automatic take inspection](../inspection.md#a-reversal-in-a-game-recording) found a one-frame reversal at the same 16-probe limit.
- [Replaying failed plans](agent-proof/README.md#rechecking-visibility) caught hidden geometry.
- [Part contacts](../part-contacts.md) gave a complete surface grouping on 22 of 24 models and reported 247 unchecked pairs on the other two.
- A [manual repair](agent-proof/README.md#an-inspected-repair) changed three declarations in one reviewed patch and passed delivery. Compare automatic repairs on unseen tasks.

Reject a static prop under a moving light or camera. Validate the GLB, decode the movie, count frames and PCM, measure sync. Keep visual review and prompt adherence separate.

</details>

<details>
<summary>P5–P8 · Recipes, interchange, independent trials and rendering</summary>

### P5 · Recipes

- [Five workshop props](../workshop.md) share one gallery, a path-traced still, a scored short and [typed model plans](../javascript-api.md#start-from-an-editable-prop).
- A [desk](../benchmarks/demos/desk/README.md) takes 346 input tokens for 87 named parts, 37 controls and 96 verified frames.
- A [sixth prop](../workshop.md#animate-a-desk-fan) has independent pivots and two detail levels. Three.js checks all 1,215,300 corners through the turn.
- The [seventh prop](../workshop.md#turn-a-desk-plant) joins the fan in [South Wind](../examples/breeze/) with a 96-frame motion and encode check.
- The [harbor](../tidelands.md) adds architecture, foliage and a vehicle.

Compare live plan success with direct source. Test limits and reuse in new scenes before broadening the catalogue.

### P6 · Interchange

- [Editable model export](../interchange.md) preserves part IDs and groups in Three.js and Blender.
- [A Three.js helper](../interchange.md#play-zoom-and-light-cues-in-threejs) restores animated zoom and lights on Daybreak. The radio has 24 selectable objects.
- [Tidelands](../examples/tidelands/animation.json) kept 9,240 sampled poses within 0.00132 mm in Three.js.
- [Denser GLB keys](agent-proof/glb-subframes/) reduced sampled rotor error from 0.245 mm to 0.0154 mm or less in both viewers at +2.35% bytes. This costs 381 scene evaluations instead of 96.
- With [loop closure](agent-proof/glb-loop/) the last frame also stayed within 0.0152 mm at 45 rpm. A mismatched 65 rpm loop snapped by 214 mm. Sky, shading, fog, effects and sound stay in the project.

Validate topology, UVs, material slots and motion with Khronos, Three.js and Blender. Record feature losses and the size cost per file.

### P7 · Blind briefs

- On [one tabletop synth](agent-proof/README.md#editing-the-same-synthesizer-in-three-languages) 7B delivered 1/6 edits in Riffglass, 5/6 in Three.js and 3/6 in Blender. One interrupted call counted as a miss.
- On [two new assets](agent-proof/fields/) the 7B part sheet tied typed controls at 5/12. Both models missed all four part refusals. Five completed 7B part edits picked the wrong field or part. Test [constrained replies](../../benchmarks/authoring/field-choice-trials/PROTOCOL.md) separately from adding fixed positions and export paths to the prompt.
- [Placement follow-up](agent-proof/README.md#placement-results) on development prompts scored 0/18 complete.
- The [count-first study on 1.5B](agent-proof/README.md#count-and-proportion-results-on-15b) evaluated all 36 answers. Zero passed geometry.
- The [7B arm](agent-proof/layout-7/) recorded 1/18, a height-order false positive from rounding.
- [Matched exports](agent-proof/portable/README.md) passed 36/36 in Three.js after the checker fix. In Blender, six five-key clips needed denser sampling.
- [60 matched clips](agent-proof/portable-subframes/) showed one key per displayed frame was enough for those fixed-axis turns. Every 24 Hz bake passed the 0.1 mm check in both viewers.
- The [first offline draft](agent-proof/fixed/) delivered 3/3 familiar products and 0/8 new prompts. It treated later references as new parts.
- [Qwen 1.5B](agent-proof/fixed-15/) accepted the familiar drafts unchanged 9/9 and failed 9/9 independent placements. On new tasks it fell back to identical prompts in both arms and scored 0/24 simple per arm. Two [blinded AI assessments](agent-proof/fixed-15/#brief-adherence) found features missing from all five open movies.
- [7B](agent-proof/fixed-7/) also scored 0/24 simple per arm. Both arms generated the same six open films. All missed at least two features.
- On [four different designs](agent-proof/spatial/), both offline readers scored 4/8. The newer one lost both edits.
- [After seeing the prompts](agent-proof/spatial/#after-seeing-the-prompts) it scored 8/8 and 2/2 edits.
- [Reviewing the frozen drafts](agent-proof/spatial-models/) raised 1.5B from 0/8 to 4/8 and 7B from 1/8 to 5/8. All four extra successes per model accepted the draft unchanged.

Publish every outcome by model and attempt. Give Three.js and Blender equivalent docs, time and deliverables. Leave inference price and subjective ratings open until measured.

### P8 · Rendering

- [Native presenter rendering](../benchmarks/mira/raster.md) used 25.1% less frame CPU across 24 measured calls with identical RGBA, PNG and audio. Setup CPU rose 3.6%. Repeat with longer takes and isolated hardware before extrapolating.

- [Four game routes](../game-steps.md) showed 14–39% less positive heap growth per tick, with mixed timings. Pelagic CPU per route rose 3.2%.
- [Packing 72 moths](../benchmarks/rigid-poses/) used 37–38% fewer allocated bytes and 32–33% less median CPU time for that step. Full preparation improved only for evenly spaced wingbeats. Compare on isolated and physical devices.

Preserve deterministic pixels and sound, test resume and cancellation. Rerun on real adapters before making hardware claims.

</details>

<details>
<summary>P9–P12 · Examples, Studio, release and extension boundaries</summary>

### P9 · Examples

- [Second Bell](../benchmarks/second-bell/) measures cumulative revisions on the same recording. Both clients produced identical source, camera and light schedules, 16 PNGs and unchanged audio. This is a scripted editing comparison.

- [Tidelands](../examples/tidelands/) connects nine reusable models and an offline browser game to [six shots from one crossing](../benchmarks/demos/tidelands/Evening.mp4). All 288 frames and the encoded film matched across the scripted and downloaded routes.
- [Detail selection](../tidelands.md) cut total triangles by 33.63%. Shared-host game step and layout p95 was 88 ms, above the 33 ms target.
- [Aphelion](../examples/aphelion/CUT.md) reuses a recording across a 13-second film and two eight-second cuts with different framing.
- [Zephyr](../examples/zephyr/) turns one button and three precisely timed crossings into eight shots with six stems. The demo and a retry with a higher landing passed 240 framing checks each.
- The [verified 1080p film](../benchmarks/films/FirstClass.mp4) reused 111 images after an interruption and checked all 240 against the encode.
- [Les Heures](../solstice-campaign.md) supplies three fragrance editions and a verified 720p master. Three scripted edits rerendered 120 frames and reused 240.
- On [six text requests](../benchmarks/demos/solstice-campaign/director/results.md) Qwen 1.5B scored 2/6 and 7B scored 5/6. Neither completed the whole sequence.

Each needs source, repeatable commands, output, cost, checks and limitations. Distinguish hand-authored examples from measured generative trials.

### P10 · Studio

- [Review one change](../studio.md#describe-one-change) with affected exports, image and source on desktop or phone.
- [Draft a model](../studio.md#draft-a-model) from a parts list, adjust one color at a time, scrub the turntable and download both the source and plan without write access. Studio checks the reviewed changes and original file on save.
- [Review saved and draft images](../studio.md#review-a-contact-sheet) from six angles or the same film frames. Select an exact film part, inspect blockers and save the reviewed source.
- [Playground](../playground.md) controls edit source in place. A single-box edit reached changed pixels in a [median 474 ms](../playground/README.md) on SwiftShader and 265 ms in the lower-resolution software fallback.

Undo, redo, source links, film scrubbing, PNG and GLB passed in Chromium. Four of 16 SwiftShader control edits exceeded one second. In a [software drag test](../playground/drag.md), the lantern showed two to four updates during a gesture, up from zero. Full quality returned after a median 1.19 s. Measure on real devices.

### P11 · Safety and release

- [Take archives](../take-storage.md) restore the Tidelands performance byte for byte from 2.93 MB instead of 20.57 MB. Test memory ceilings and cancellation across all imports.
- The [pack check](../install.md) enforces a reviewed file list. A clean Linux archive install with optional packages omitted built Switchyard, Zephyr and the Solstice bottle. Breeze CLI and SDK animation bytes matched. Test migration and adversarial inputs separately.

[Support matrix](support.md) and [release evidence](evidence.md) must agree. Hosting needs independent tenant isolation. License, signing, accounts, paid services and publication require owner decisions.

### P12 · Boundaries

Keep planning and model transport outside language, evaluator and render backends. Add an extension boundary when a second real client needs it.

Test alternate clients against the same checked scene, exact clock, error and artifact contracts.

</details>

<details>
<summary>Model authoring, geometry and interchange</summary>

- [Named layouts](agent-proof/layout/) use 14 numeric inputs across eight hand-authored designs, down from 96 in numeric plans. Both passed all eight geometry, repaint and shot edits. The [model trial protocol](../../benchmarks/authoring/layout-trials/PROTOCOL.md) scores first attempts and refusals separately. Test whether the same benefit survives independent authoring.
- [Building five turned shapes](../benchmarks/README.md#building-turned-shapes) went from 19.07 to 7.64 ms at the median and from 38.02 to 21.99 ms at p95 relative to the previous evaluator. All five GLB exports were byte-identical.
- [Vertex paint and compact geometry](../benchmarks/README.md#vertex-paint-on-pip) reduced Three.js draw calls for Pip from 53 to 5 with the same 21,320 triangles. The compact GLB is 15.3% smaller and its gzip download is 20% smaller. The greatest decoded vertex displacement was 0.0244 mm. All three GLBs passed Khronos validation and imported into Blender.
- [Asset import](../formats.md) preserves authored tangents and two texture layouts with per-map transforms. [Five map tests](../../test/uv-layouts.test.mjs) compare against hand-placed coordinates, a second GLB, the Khronos validator and hydrated game recordings. [The r187 comparison](../benchmarks/README.md#independent-texture-layouts) measures one textured asset.
- [Editable GLB scenes](../formats.md#editable-scenes) carry a camera and punctual lights into a film or stage game and back into another editor. A loaded Three.js comparison measured 0.087 mean RGB error for the imported rig and 0.054 after editing, exporting and rendering a new view. [Animation tests](../../test/scene-glb.test.mjs) check every corner at every film sample for two independent skins, a morph and a parented rotation. All stayed within 0.01 mm on the meter-scale fixture. Animated lens and light settings require `KHR_animation_pointer`.
- [Character animation](../benchmarks/README.md#updating-a-complete-animated-scene) samples 72 actors and prepares the GPU joint data in 0.419 ms median with regular phases and 1.401 ms with staggered phases. Both runs matched every joint buffer and bound from the previous engine.
- [Three-axis motion](../scenes.md#scene-and-camera-contract) now carries through groups, rotating instances and stage takes. [Wakes](../examples/pond.rg) can follow keyed objects and recorded game paths. [Seeking](../benchmarks/README.md#seeking-in-a-water-shot) saved 87% of grid steps in the shuffled even-water fixture with the same points and normals.
- [Mixed animation](../formats.md#stage-take-transforms) carries joint clips and facial shapes together from GLB into a game, take and animated scene. [Playback tests](../../test/expression-browser.test.mjs) check two actors and a fade against software on both browser backends. The [GLB tests](../../test/import.test.mjs) check vertex positions against Three.js. High-detail morphs still need measurements of upload cost.

</details>

<details>
<summary>Games, input and animation</summary>

- [Rolling spheres](../collision.md#rolling-spheres) bring continuous impacts, spin, camera clearance and typed contact data to games. [Regression tests](../../test/sphere-motion.test.mjs) compare 3,000 sweeps to a separate search over Three.js `Box3` distances. They also check browser saves and replay. A [slow-motion test](../../test/sphere-take.test.mjs) resolves two rebounds and a full turn within a single 250 ms tick, including through a mounted camera. Dynamic boxes and spheres still run separately.
- [Summit](../examples/summit.rg) walks, jumps, saves and replays on sloping ground. [Switchback](../benchmarks/README.md#varying-terrain-detail-in-switchback) changed tile detail over 120 frames, cutting selected terrain triangles by 30.8% at 0.186/255 mean RGB difference from full resolution. [Spatial selection](../scenes.md#selecting-nearby-scenery) keeps an eight-kilometre course in memory and draws only the nearby objects. Next measure device frame times and stream assets from storage.
- [Carillon](../examples/carillon/README.md) connects an offline touch game to an event-driven score and twelve cameras. Every reference strike passed the geometry and sightline checks. The 18-second tower stem matched 864,000 uninterrupted stereo samples per channel. [Afterglow](../benchmarks/films/Afterglow.mp4) decoded all 432 frames at 1080p with mean SSIM 0.993959 and no clipped samples. [Screen picks](../benchmarks/picking.md) cleared the 0.90 median and p95 ratios against both Three.js acceleration strategies on this posed fixture. Next, measure changing character poses and input to display on mobile hardware.
- [Pointer input](../language.md#pointer-input) reaches grid and stage games, capture, trace, saves and JavaScript. A 2,048-tick script with a moving pointer, axes and keys passed background capture and replay. [Picking](../scenes.md#picking-an-object) matched Three.js r187 on 1,350 rolled-camera rays. A further 4,320 animated rays matched individually baked geometry through shape and joint blends. Exercise both with `node --test test/game-input.test.mjs test/picking.test.mjs`.
- [Rimepost](../examples/rimepost/README.md) combines a 256 m slalom, changing terrain detail and three jump deliveries. The [offline players](../benchmarks/rimepost-renderers.json) replay the same nine deliveries in 13.88 seconds on WebGL2 and WebGPU. The [ten-shot edit](../benchmarks/first-light-framing.json) kept the subject at least 87.5% visible on the sampling grid over 384 frames. The tests also compare all 768,000 stereo pairs across the cuts.
- [Tidemark](../examples/tidemark/README.md) carries one keyboard run through a complete browser game, replay checkpoints and a six-shot film. The [integration tests](../../test/tidemark.test.mjs) check a successful run, a run with every gate missed, a fraction-of-a-tick scoring boundary, camera clearance, path-driven water and five glTF assets. The synthetic browser clock checks command fidelity. Physical input latency and sustained hardware frame rates remain open.
- [Counterlight](../examples/counterlight/) uses one seven-joint bird for three shots and two animated GLBs. [Playback measurements](../benchmarks/README.md#counterlight-motion) at 160 Hz found that adaptive rotation keys cut the largest position error in Three.js from 0.869 to 0.00254 mm. The Blender 4.3.2 check exposed a 26 mm error with optional cubic curves. Linear keys remain the default.
- [Impact timing](../formats.md#game-sound-timing) places a cue and a cut within a game tick. The [48 kHz test](../../test/impact-audio.test.mjs) checks two strikes within one tick, the same sound split at a cut, an eightfold slowdown, stereo placement and Web Audio start times.
- [Aphelion](../examples/aphelion/) turns three shots into a 13-second film. [Tests](../../test/aphelion.test.mjs) follow all 83 guide dots, save after a bank and check six impacts against frame times and stereo cues across two different games. [The angle sweep](../../benchmarks/aphelion.mjs) checks the cameras for alternate routes. The [1080p cut](../benchmarks/films/Eclipse.mp4) retains all 312 frames and [624,000 samples per channel](../benchmarks/films/Eclipse.json). Mean SSIM was 0.993401 and decoded loudness was −16.02 LUFS.

</details>

<details>
<summary>Rendering performance and terrain</summary>

- [Software shadows](../benchmarks/shadow-spans.json) take a median **91.3% less process CPU time** to build on eight frames of Eclipse. Small foreground triangles and long bevels cast into the same maps. Limiting work to the potential span on each row skips empty cells. Run `node benchmarks/shadow-spans.mjs` for the [paired comparison](../../benchmarks/shadow-spans.mjs) against the previous scalar loop. The same process warms up on frame 54, alternates order by frame, and hashes every depth and transparency buffer outside the timer. All hashes match. Median paired CPU ratio 0.0867, range 0.058–0.278 on Linux x64 Node 24, with other renders in progress. The [separate triangle test](../../test/shadow-spans.test.mjs) also checks perspective depths, grazing triangles, ties and partial transparency. The timing covers directional shadow construction for this game recording only. It excludes film encoding, final shading and GPU rendering.
- [Saffron Court](../benchmarks/README.md#a-moving-camera-in-saffron-court) passed the picture gate and the two 0.90 timing gates on a Linux software WebGL profile. The median ratio started at 1.554 and reached 0.685 after shader changes. Hardware frame pacing and input latency remain open.
- [Complete film delivery](../benchmarks/README.md#delivering-saffron-court-with-sound) with sound and a common encoder cleared the 0.90 timing gate at 640 × 360 on warmed software WebGL. Ratios were 0.713 (0.697–0.728) for ordered frames and 0.698 (0.665–0.732) for shuffled frames. All 240 decoded frames met the 4/255 mean RGB gate. Each renderer reproduced its own MP4 byte for byte. Cold setup, hardware, higher resolutions and a full game trailer remain separate targets.
- [WebGPU stages](../webgpu.md) draw instanced games and film frames. Chromium 159 with SwiftShader passed the device-loss test and drew Saffron Court frame 90 at 640×360 with mean RGB error 0.517 against WebGL2 at 4× MSAA. The single-sample software reference measured 3.164 against WebGPU and 3.146 against WebGL2. The [WebGPU courtyard comparison](../benchmarks/README.md#webgpu-courtyard) reached 0.795× Three.js at the median and 0.825× at p95 with matching linear fog and clear color. Both software renderers miss 60 Hz. Hardware measurements and browser coverage remain open.
- [Terrain](../benchmarks/README.md) now has a shared, queryable height field and independently rendered Three.js pictures. [Clear coat](../benchmarks/r187-picture-errors.json) passed both new physical material comparisons. The [GGX environment filter](../benchmarks/README.md#clear-coat-and-environment-lighting) brought rough metal under the photographed sky from 6.225 to 2.552 mean error. All 25 fixtures now meet the four-level ceiling. Matte paint under that sky moved from 1.058 to 1.871.
- [Terrain rays](../benchmarks/README.md#terrain-rays-in-chromium) matched Three.js r187 plus `three-mesh-bvh` on 6,144 queries. Camera batches used 39.0% of the reference median time and 44.6% at p95. The long crossing's p95 interval still reaches 95.5%. This covers a single-valued height field on the CPU.
- [Six scene comparisons](../benchmarks/stages.md) put median completed frame time at 0.669–0.893× Three.js across 36 fresh browsers. WebGPU mantas and moths cleared 0.90× at median and p95 even at the upper ends of both 95% intervals. WebGL2 Courtyard and mantas met it on point estimates. WebGPU Courtyard and WebGL2 moths both landed near 0.904× at p95. [Moth submission on WebGL2](../benchmarks/stages.md#cpu-submission) still takes 1.80× as long at the median. Hardware tests remain open.
- [Draw-order animation tests](../benchmarks/stages.md#preparing-animated-objects-in-draw-order) compare 72 actors over ten blocks, with one process per timed run and exact poses and bounds. Median CPU time through palette preparation fell by 20–24% for the moths. The mantas showed no conclusive median change. A [separate adjustment for joint data](../benchmarks/stages.md#preparing-joint-data-for-a-draw) reduced median preparation time by 22–25% on the two manta schedules. Its moth results were inconclusive.
- [Linux delivery](../benchmarks/README.md#linux-webgl-drivers) on three software-rendered Counterlight frames took 7.93 s with Mesa llvmpipe vs 30.75 s with SwiftShader. Both ran Riffglass in Chromium 159. Treat this as a driver choice for CPU-only render workers.

</details>

<details>
<summary>Materials, lighting and optical effects</summary>

- [Programmable materials](../fields.md) now evaluate the same checked surface graph in WebGL2, software and the path tracer. The [field tests](../../test/fields.test.mjs) check 8,192 WGSL outputs at 1,024 points and a square emitter against its exact projected solid angle. Mean RGB error was 0.080–0.103 over six WebGL2 frames versus software. A baked snapshot of the camera and material clock measured 0.095, and a five-map GLB reimport measured 0.357. These are small controlled fixtures.
- [Glass](../path-tracing.md#glass-and-refraction) now moves from a live game or preview through GLB to a traced volume. Seven browser fixtures including a return to the first scene differ from the software preview by at most 1.68 RGB code values on average. Tests check Snell displacement, total reflection, dispersion, nested absorption and [focused sunlight](../path-tracing.md#focused-sunlight).
- [Atelier](../path-tracing.md) adds deterministic CPU path tracing for lit scene shots and stage windows. The light transport tests cover an analytic square source, reflected power, indirect color, occlusion and the sky distribution. [Independent renders](../benchmarks/README.md#independent-light-transport) using three-gpu-pathtracer with the same GLBs measured 8.710 mean error at 64 paths and 2.935 at 1,024. A hardware speed comparison and high-resolution temporal noise tests remain open.
- [Thin-film iridescence](../benchmarks/README.md#thin-film-iridescence) passes all 36 color comparisons with Three.js r187 loading the exported GLBs. The largest whole-frame mean error was 0.23/255 across software, WebGL2 and WebGPU. Textured film thickness and refractive substrates remain open.
- [Animated surface directions](../benchmarks/README.md#animated-surface-directions) match the light equation at 72 sampled times and light directions on software, WebGL2 and WebGPU. The stock Three.js r187 loader missed tangent animation. Explicit updates in Three.js also matched. This tests import and playback with two small GLBs.
- [Volumetric mist](../mist.md) follows the camera, sun, lamps and shadows. In [a moving slat test](../../test/mist.test.mjs), shifting 16 samples per pixel cut mean 4 × 4 patch error 59% against a 1,024-sample reference. Traced tiles matched the serial exposure exactly.
- [Moving mirrors](../scenes.md#moving-mirrors) support animated frames, off-center hinges and a soft finish in WebGL2, WebGPU and software. Across [12 matched views](../benchmarks/README.md#moving-mirrors) the largest marker offset from Three.js Reflector was 0.074 px and the largest mean RGB difference was 0.113/255. Measure GPU cost on hardware before making any speed claim.
- [Brushed reflections](../benchmarks/README.md#brushed-surfaces-under-rectangular-lights) follow the grain in live lighting, the path tracer and GLB. Across 36 panel images, the browser renderers averaged 1.254/255 error against the elliptical GGX equation. Three.js r187 WebGL2 averaged 7.994. A point light control verified material rotation in all 18 pairs. Anisotropy textures and validation on mobile GPUs remain open.
- [Rectangular lights](../benchmarks/README.md#rectangular-studio-lights) passed the 4/255 matched-scene and 1/255 internal picture gates on all 18 fixtures. Riffglass averaged 0.31/255 against a separate numerical integration and Three.js r187 averaged 1.40/255. The software path tracer casts soft shadows. Browser panels still need a shadow solution and hardware measurements.
- [Soft contact shadows](../scenes.md#soft-contact-shadows) follow up to eight moving subjects in games and shots. [Tests](../../test/sphere-shadows.test.mjs) compare single-sphere panel visibility with 1,536² independent segment tests per case. Live reflections still use the diffuse shadow fraction and multiple shadows can overlap.

</details>

<details>
<summary>Cameras, motion and film delivery</summary>

- [Waymark](../examples/waymark/) uses twelve controls across a split-flap clock, two [1080p films](../examples/waymark/README.md#what-survived-delivery) and a 35-part editable model. Both films passed the 96-frame and stereo checks. The GLB contains the resting clock. Preserve the project for motion and sound.
- [Solstice](../path-tracing.md#solstice) combines nested glass, a finite sun, focused sunlight, lettering and a procedural score in two shots. The [1080p film](../benchmarks/films/Solstice.mp4) scored [0.993848 mean SSIM](../benchmarks/films/Solstice.json) across all 120 frames. The older manifest lacks two fields. A [separate check](../benchmarks/films/Solstice-frames.json) verified each source hash and found every pixel opaque. [Studio](../studio.md) can plot retimed camera curves and estimate the work and file size of individual shots. [OpenEXR plates](../path-tracing.md#linear-openexr-plates) carry scene-linear highlights, depth, normals, albedo and six ranked object IDs. A 960 × 540 check of frame 66 in OpenEXR 3.5.5 found 23 finite channels, a maximum linear value of 6.068 and 2,404 partially covered bottle pixels.
- [Meridian](../examples/meridian.rg) exercises a focus pull, a moving camera and two sound buses. [Aperture reconstruction](../benchmarks/README.md#aperture-reconstruction) reduced mean RGB error from 1.312 to 0.278 at 32 samples in a controlled convergence test. WebGL and software both support cut-aware shutter sampling and sub-tick replay.
- [Vesper](../examples/vesper/#vesper-in-the-forest) resumed from 186 verified PNGs and completed the eight-second forest flight. All 192 frames decoded at 1080p with mean SSIM 0.994187 and 384,000 stereo sample pairs. See the [master and comparison records](../benchmarks/films/).
- [Runout](../examples/runout/) combines unwrapped rotations, a mounted camera, timed lights and a meter driven by the stereo mix. Its [tests](../../test/runout.test.mjs) measure 1,100 stylus positions against a spiral in the roughness map, check that the label stays centred at 240 shutter times and validate five GLBs. The largest offset from the groove centre was 1.37 µm at record scale. The eight cuts share one transport and the mix contains 175 cues across six buses. The [verified 1080p film](../benchmarks/films/Runout.mp4) played all 288 frames with mean SSIM 0.996717 and 576,000 stereo sample pairs.
- [Shutter tracks](../render-quality.md#shutter-angle-by-shot) move with trims and speed changes in both scene shots and captured games. [Tests](../../test/render-quality.test.mjs) cover cut timing, layered edits, cache invalidation and multi-worker parity. JavaScript RGBA and PNG calls can use the same sample schedule as EXR and video.

</details>

## Starting point at 7b5f2fa

<details>
<summary>Original audit, measurements and revision map</summary>

The [revision map](revision-map.tsv) links earlier reports to the current history. It lists the original commit, its replacement and their common Git tree. Commit IDs changed on 15 December 2026 when a historical account was unlinked. Source, dates, author names, messages and measured outputs stayed the same. Raw benchmark files retain the IDs recorded at run time. To find the corresponding checkout, run `grep '^0bfa610' docs/release/revision-map.tsv` and use the second column.

This audit covers the 0.1.0 checkout and its pinned Three.js r187 development dependency. The numbers below come from the linked historical runs on different machines. Compare the two engines **within a row**.

| Area | What worked at the audit | Gap to close |
| --- | --- | --- |
| Language | Unit and effect checks, generic records and enums, typed event cuts, exact time, seeded generation, editor and MCP | No programmable material layer, limited diagnostics for performance and format losses |
| Browser games | Authored stage and grid games, rally, entity queries, swept boxes, walkers, adaptive music, remapping, local saves and replay | Large moving worlds, precision input and interpolation, varied collision shapes, mobile testing, startup and long-session budgets |
| Drawing | Software and WebGL2, instancing, LOD, HDR environment, sun and local shadows, bloom, procedural sky, water and terrain | Costly changing meshes and repeated shadow work, limited material layers and optical effects, missing WebGPU backend |
| Assets | Validated GLB export, Draco input, one skin, clips, morphs, normals, maps, texture baking and variants | Different map transforms, second UVs, stored tangents, combined skin and morphs, material and light extensions |
| Film | Curved cameras, object tracking, named shot delivery, exact shutter samples in software, takes, captions, linear compositing, LUFS and true-peak meters, recoverable 1080p and 4K delivery | Lens focus and depth of field, shutter sampling on WebGL, motion between game ticks, richer light transport, verified color and sound after encoding |
| Tools | Studio library, inspector and trace, CLI, language server, playground, locked packages, clean-build and crash tests | Edit hierarchy and curves in source, recover drafts, inspect cost per object, complete packaging and creator trials |

### What the current measurements establish

- [Rover Rally](../benchmarks/README.md#renderer-comparison) on an M1 Max at 1080p took 0.085 vs 0.255 ms p95 CPU submission and 0.910 vs 1.161 ms p95 GPU time. At 640 × 360 the chase GPU result went the other way, 0.324 vs 0.286 ms. Both adapters used the same shaders. [Four scripted games](../benchmarks/README.md#a-five-minute-play-session) reached 16.7 ms p95 over five minutes on a T4 at the shipped sizes.
- [Lit yard](../benchmarks/README.md#lit-scenes-each-engines-own-pipeline) on a T4 used independent shading. Riffglass took 2.38 vs 3.00 ms at the median for 4,096 props at 4K. At 720p and 144 props its p95 was **slower**, 0.56 vs 0.50 ms. These are renderer fixtures. The authored stage has a 256-node limit.
- [Picture tests](../../test/three-picture.test.mjs) compare individual lights and surfaces. The [matched pool](../../benchmarks/water-difference.mjs) with moving ducks differed by 3.8 RGB code values on average. The [ocean](../../benchmarks/ocean-difference.mjs) differed by 2.2 with matched normals and flat water, 9.2 with its own waves. The original terrain pictures use different height fields.
- [Checkpoint](../benchmarks/README.md#film-frame-delivery) has identical PNG digests for 90 shared-shader frames in both engines. [Rover Rally](../benchmarks/README.md#delivering-the-30-second-trailer-at-1080p-and-4k) has a decoded 900-frame trailer. Its two Riffglass rendering paths have different art. Neither comparison establishes an end-to-end lead over a Three.js film pipeline.
- [One lit scene](../benchmarks/README.md#authoring-one-lit-scene-written-by-hand-in-both) took 14 vs 42 nonempty lines. That measures source length. No controlled creator study has established a speed or artistic-quality advantage.

</details>

## Original games and films milestones

<details>
<summary>Original acceptance tests from 7b5f2fa</summary>

1. **Reference and measurement.** Pin inputs for a reproducible terrain comparison, lit moving-world and film cases. Include a real authored project in addition to synthetic fixtures. Gate geometry, camera, frame count, dimensions, color range and image differences before timing. Archive runnable commands and the raw results.
2. **Cameras and film.** Add typed lens controls, a focus pull and subject focus on scene and take cameras. Use sub-aperture views with a common focal plane, deterministic sampling and a cut-safe shutter in both delivery paths. Check focus width, foreground occlusion, bokeh, seek order, trim, captions, motion and cache identity. Deliver an original multi-shot film with a reproducible source and inspect the encoded frames.
3. **Materials and interchange.** Start with a dielectric clear coat over metal or paint, independent normal repeats and a matched elevation map. Check energy at grazing angles, software/WebGL agreement, glTF extension round trips and Three.js physical materials. Follow with transmission, absorption, stored tangents, UV1 and punctual lights. Use a labeled fallback or an explicit diagnostic for every lost feature.
4. **Playable worlds.** Cull invisible objects conservatively, keep offscreen shadow casters, reuse static resources, and measure an actual moving camera. Add motion-driven wakes to stepped water and make repeated seeking affordable. Use a small playable scene to exercise assets, input, saves, recorded events and cinematic replay together. Then tackle large instance sets, interpolated poses, slopes, character animation and streaming cells.
5. **Higher-fidelity lighting and programmable graphics.** Add rough and nonhorizontal reflections, area lights and a converged offline reference for judging shadows and indirect light. Design a typed material graph with a small linear-color, normal and texture vocabulary, validation and software evaluation. Generate GLSL and WGSL from the same representation. Prototype WebGPU instancing and water compute behind capability checks. Keep WebGL fallback until output, recovery, memory and timings meet the same gates.
6. **Production and independent proof.** Make camera curves, shot delivery and frame costs visible in Studio. Compare a whole playable build and a whole trailer including preparation, GLB, replay, sound, encoding and revision. Run the hardware matrix and blinded creator trials, publish results including ties, and resolve the [release gates](evidence.md). Licensing, distribution accounts, signing and security reporting need separate owner decisions.

</details>
