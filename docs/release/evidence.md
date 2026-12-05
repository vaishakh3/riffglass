# Release evidence

This file tracks what Riffglass can claim for 1.0 and what it cannot yet claim. Each row names the PRD requirement, the evidence that exists in this repository, and what is still missing. A claim belongs in the README only when its row is **Verified**.

Status values:

- **Verified** — a test or published measurement in this repository covers the requirement on the hosts named.
- **Partial** — part of the requirement is implemented and tested; the missing part is listed.
- **Missing** — no implementation or no evidence.

Package version: `0.1.0`. Riffglass is a prototype. No gate below is closed.

## Test hosts

| Host | What runs | Workflow |
| --- | --- | --- |
| Ubuntu, Node 22 and 24, FFmpeg, Chromium (Node 24 only) | Whole suite with media, MCP HTTP, and Studio profiles | [Conformance](../../.github/workflows/ci.yml) |
| macOS 15 arm64, Node 24, Chrome | Native desktop packaging and film presets, then the whole suite with media, MCP HTTP, and Studio profiles | [Desktop](../../.github/workflows/desktop.yml) |
| Windows Server 2025 x64, Node 24, Chrome | Same as macOS | [Desktop](../../.github/workflows/desktop.yml) |

A graphics card has been used once, by hand and not in CI: the whole suite passed with Chrome drawing on an NVIDIA Tesla T4 (ANGLE Vulkan, Linux), and the [lit benchmark](../benchmarks/README.md) and the Three.js picture comparison were run there. Not covered on any host: integrated, mobile, AMD, Intel or Apple graphics, physical game controllers, screen readers, Linux native desktop packaging (no pinned runtime for Linux), and FFmpeg builds other than the ones the hosts install. Media import also runs on FFmpeg 4.4 on a local Ubuntu 22.04 machine.

## Gates

| Gate | Status | Closed by | Open |
| --- | --- | --- | --- |
| R1 Language conformance | Partial | Typing, units, effects, cycles, checkpoint, missing and ambiguous events, indirect host calls, save migrations, generic functions, records and enums, `list.map` and `list.filter` with a function written in place, published grammar, evaluation order, termination and versions, every documentation example compiled by [docs test](../../test/docs.test.mjs) | Independent review of the [specification](../specification.md), a real source migration rule (the [migrate tool](../../test/migrate.test.mjs) is tested with a fixture rule because 0.1 is the first language version), package and take migration |
| R2 Asset quality | Partial | GLB validated and rendered through Three.js, bridge variants, texture embedding, dependent rebuilds, static GLB import with UVs and embedded base-color images, Boolean operations checked for closed edges and volume over seeded pairs, UV packing of flat regions checked for overlap, mirroring and even scale, [simplification](../../test/geometry.test.mjs) checked for closed edges, distance from the exact surface and unchanged volume on flat regions, [levels of detail](../../test/scene.test.mjs) chosen by camera distance in films and 3D games, [normal maps](../../test/textures.test.mjs) lit the same in the film renderer and WebGL and exported with tangents in a GLB that passes the Khronos validator, surface (metallic-roughness) and glow maps that give each texel the look of `material()` with that texel's values, [shade maps](../../test/textures.test.mjs) that dim sky light only and export as `occlusionTexture`, which Three.js applies to ambient light within 3 of 255, and `occlusion()` traced from an unwrapped mesh, checked against the closed form for a floor beside a wall | UV charts that cross creases, baking of anything but self-occlusion (no light, normal or color bakes), morph targets of a skinned import (named [shapes](../../test/geometry.test.mjs) export as morph targets that Three.js blends to the same points and normals, and shape clips as weight animations that Three.js plays to the keyed amounts; a take stores the rest mesh once and the amounts of each tick; an [imported GLB](../../test/import.test.mjs) brings its targets and weight animations back as the same shapes and clips, checked on Riffglass's own export and on Khronos's AnimatedMorphCube against Three.js); the [damaged-input matrix](../../test/malformed.test.mjs) and [format losses](../formats.md) do not cover package archives or oversized inputs |
| R3 Film production | Partial | Out-of-order capture, retimed seeking, decoded delivery, forced termination and resume, stems, captions, masks; eased camera moves between keys on scene shots, 3D take clips and Rally follow cameras, along straight or curved paths, and the 30-second Rover Rally trailer built from a captured take with all 900 frames decoded; named shots delivered alone, with sound equal to that stretch of the film and pictures matching its frames (`test/camera.test.mjs`) | A trailer anyone has watched and judged, object tracking beyond aiming at and traveling with a named object (`aimedAt`, `travelingWith`, checked in `test/camera.test.mjs`), shot delivery from Studio and MCP, loudness correction beyond one gain (`--loudness` brings a film to a level in LUFS with a single gain and a limiter of up to 6 dB under -1 dBFS, checked in `test/audio-bus.test.mjs`; there is no compressor or true-peak measurement), Rec.709 color qualification, generalized animation and lighting, independent footage-and-narration brief by a creator |
| R4 Playable games | Partial | Rally, grid, and 3D stage games, saves, input remapping, replay, takes, rebinds, native packaging on macOS, Windows and Linux x64; Rally gate times against the best finished run, kept across reloads (browser check in `test/game-input.test.mjs`); Rally speed gathers and sheds per tick, checked against hand-computed distances (`test/conformance.test.mjs`); Rally settings that pause the run and keep volumes across reloads, and an engine note that follows speed, checked as Web Audio calls, and an outline that replays the best run beside the current one in the chase and top views under WebGL and the software renderer (browser checks in `test/game-input.test.mjs`); Rally pages named after the declared game and worded from the project's locale files, with the language chosen from the browser, switched in Settings and remembered (`test/localize.test.mjs`) | Authored menus, full Rover Rally 2D and 3D loops with menus, scoring, pause, and best times; Rally driving has no laps, no opponents other than the best-run outline, and no music, nobody has listened to its engine note, the note is absent from takes and films, and no reader of another language has looked at a translated Rally page |
| R5 Authoring and distribution | Partial | CLI, locked packages, offline builds, a [browser playground](../playground.md) for models, films and games built as static files, with added source, image and GLB files kept across reloads and GLB and picture downloads (one browser test run in Chrome, Firefox and Playwright's WebKit; not hosted), Studio edits, a Studio Library of exported outputs with pictures (one browser test at two widths), LSP, MCP, recoverable jobs; a [fresh-agent run](agent-proof/README.md) in which one model given only the MCP server completed a model-and-film task in 10 of 10 runs, while two weaker models completed 1 of 19 | Browsing of unexported assets and imported files, an editable hierarchy and curve editing (the Inspector shows a read-only scene tree with world positions per frame and a read-only graph of one object’s keyed motion, for films only), quick fixes beyond a misspelled module-level or builtin name, registry, extension SDK, accessibility qualification, installers, independent creators’ projects |
| R6 Supported release | Partial | [Support matrix](support.md) of what CI and hand runs cover; [30 clean builds](clean-builds/linux-x64.json) of every template with takes and films, byte-identical on Linux x64, and a two-build check in [CI](../../test/clean-builds.test.mjs); [third-party notices](../../THIRD_PARTY_NOTICES.md) generated from the lockfile with an accepted-license check; [security notes](../../SECURITY.md); packed-archive install test | A license for Riffglass itself, codec decision, independent security review, a private reporting channel that is switched on, clean builds on macOS and Windows and across hosts, installers, npm release, performance budgets, support policy, creator trials |

## Requirements

### Language (L) and time and determinism (T)

| ID | Status | Evidence | Open |
| --- | --- | --- | --- |
| L01 | Partial | [language tests](../../test/language.test.mjs), [conformance](../../test/conformance.test.mjs) | Recursion is for `fn` and `asset` only and 64 calls deep. Type parameters cannot be limited to types with fields or operators; recipes and systems take none |
| L02 | Partial | Unit and control diagnostics in [conformance](../../test/conformance.test.mjs) and [controls](../../test/controls.test.mjs) | Typed transforms and pixel-to-world conversions are not specified as a whole |
| L03 | Partial | [controls](../../test/controls.test.mjs), [Studio](../../test/studio.test.mjs) | Scene templates with composable modules |
| L04 | Partial | Indirect host call and tick-context tests in [conformance](../../test/conformance.test.mjs) and [language](../../test/language.test.mjs) | Extension interfaces do not exist |
| L05 | Partial | Collision, audio, typography, masks; math, rounding, trigonometry and easing in [language](../../test/language.test.mjs) | Mesh operations, state machines, tilemaps, character controllers, camera packages |
| L06 | Partial | Save migrations with dry run in [game saves](../../test/game-saves.test.mjs); locked packages in [packages](../../test/packages.test.mjs); language and toolchain pinning, format check and `riffglass migrate` with dry run, diff and source locations in [migrate](../../test/migrate.test.mjs) | No shipped source rule yet; package, take and scene-data migration; deprecation warnings in the compiler |
| T01 | Partial | Repeatable geometry and dependent invalidation in [conformance](../../test/conformance.test.mjs) and [packages](../../test/packages.test.mjs) | Concurrency and job-order matrix |
| T02 | Verified (Linux) | Out-of-order checkpoint window, fractional-rate boundaries in [conformance](../../test/conformance.test.mjs) and [scene](../../test/scene.test.mjs) | — |
| T03 | Partial | Fixed-tick input and event ordering in [game input](../../test/game-input.test.mjs) | Render interpolation and stall behavior are not specified |
| T04 | Partial | Input replay with drift detection and baked takes in [conformance](../../test/conformance.test.mjs), [grid](../../test/grid.test.mjs), [scene](../../test/scene.test.mjs) | External events |
| T05 | Partial | Exact PCM and frame comparisons across tests | Published per-output reproducibility contract; GPU tolerances on real GPUs |
| T06 | Partial | Missing inputs, incompatible takes, cycles in [conformance](../../test/conformance.test.mjs) | Structured debug log with seeds and capabilities |

### Scenes (S) and assets (A)

| ID | Status | Evidence | Open |
| --- | --- | --- | --- |
| S01 | Partial | Parented motion, parent-cycle diagnostics in [scene](../../test/scene.test.mjs) | Templates, instances, overrides, save bindings |
| S02 | Partial | Both projections, depth, masks, instancing; authored sun and sky, sun shadows, metallic/roughness/emissive shading, fog, exposure and ACES or neutral tone curves, up to 8 point lamps and spots, shadows from up to four spots and two point lamps per scene, bloom, see-through parts (`mesh.opacity`), a ground color under the sky (`withGround`), a sky image that lights, is mirrored and can be shown behind the scene (`withSkyImage`), checked in software against hand-computed values and in WebGL against the software frame (SwiftShader, no physical GPU) | Compared with Three.js r187 renders of the same triangles, lights and materials in `test/three-picture.test.mjs` (twenty-three cases at 200×200 on SwiftShader, and one imported GLB read by both: at most 0.5% of pixels differ by more than 2 code values for matte, tone-mapped, emissive, lamp and spot-shadow cases, 1% with sun shadows, 1.5% for metal highlights, where the difference sits on the highlight and silhouette; the sky-image and sky-file cases are close but not matched; each case's limits are in the test); no comparison of bloom, and none of see-through shade, which Three.js does not draw this way; sky files above 1024 × 512 pixels, see-through parts that cast tinted shadows or take their amount from an image, software antialiasing; Rally and asset previews still use the fixed light; a lit game is drawn in a live browser for lamp shadows only ([scene](../../test/scene.test.mjs)) |
| S03 | Partial | Software and WebGL agreement in [masks](../../test/masks.test.mjs), [typography](../../test/typography.test.mjs) | Fallback diagnostics for unsupported features |
| S04 | Partial | Linear-light compositing, straight alpha, BT.709 delivery cache | Validated Rec.709 pipeline and reference suite |
| S05 | Partial | Hierarchical tracks shared by game takes and film | Blending, additive layers, rig tracks |
| A01 | Partial | Box and wheel generators, vector shapes; extrusion, revolution, rotation, scaling and crease-angle smoothing and Boolean operations with closed-surface and volume checks in [geometry](../../test/geometry.test.mjs) | Shipped prop and environment generators; scattering is a documented seeded recipe, not a built-in |
| A02 | Partial | UV projection, `unwrap()` packing of flat regions without overlap or stretch ([geometry](../../test/geometry.test.mjs)), imported UV layouts and images in [import](../../test/import.test.mjs), `simplify()` for lighter copies in [geometry](../../test/geometry.test.mjs), LODs, collision proxies in [assets](../../test/assets.test.mjs), [textures](../../test/textures.test.mjs), [collision](../../test/collision3d.test.mjs) | Tangents stored in an imported file (exported GLBs carry computed ones), UV charts that span curved surfaces (each flat region is its own chart), a second UV set, baking; budgets cover triangles, parts and textures ([geometry](../../test/geometry.test.mjs)) but not vertices or texture memory; degeneracy is reported for profiles only; collision proxies for rotated parts are axis-aligned boxes |
| A03 | Partial | Directional sprite atlases with pivots. GLB import with a checked round trip in [import](../../test/import.test.mjs): meshes, stored normals, UV layouts, base-color, normal, metallic-roughness, emissive and occlusion images, one skin with weights and translation, rotation and scale clips (played within 0.01 mm of Three.js on a hand-built rig), up to 8 morph targets with weight animations (read to the points Three.js gives), and cameras as views. The same file read by Three.js's `GLTFLoader` draws the same picture in [three-picture](../../test/three-picture.test.mjs). Authored joints, keyed rotations, blended bending and shapes in [geometry](../../test/geometry.test.mjs), exported as skins, clips and morph targets that Three.js plays to within 1 mm. Clips play per film frame in scene shots and per tick in 3D games, and takes record them ([scene](../../test/scene.test.mjs)) | A second skin, morph targets on a skinned mesh, stored tangents, a second UV set, images of one material placed by different texture transforms, lights, and any other required extension; images above 512 pixels are scaled down. Four Khronos rigs and the Damaged Helmet were checked by hand, not in CI. No browser test of a playing skinned object and no measurement of its frame cost |
| A04 | Partial | Named variants, part keys, hashes in [assets](../../test/assets.test.mjs) | Licenses in output metadata |
| A05 | Verified (Linux, macOS; Windows see recovery below) | Cache, batch, cancel, retry in [batch](../../test/batch.test.mjs), [recovery](../../test/recovery.test.mjs), [packages](../../test/packages.test.mjs) | AI-generated import provenance is untested |

### Film (V) and games (G)

| ID | Status | Evidence | Open |
| --- | --- | --- | --- |
| V01 | Partial | Cuts, dissolves, trims, retimes, nesting in [compositor](../../test/compositor.test.mjs), [conformance](../../test/conformance.test.mjs) | Markers, easing curves, shot templates, camera sequencing as tracks |
| V02 | Partial | Shaping, fallback fonts, safe areas, masks, captions in [typography](../../test/typography.test.mjs), [subtitles](../../test/subtitles.test.mjs), [masks](../../test/masks.test.mjs) | Parameterized landscape and portrait layouts for one composition |
| V03 | Partial | Buses, automation, stems, sample-peak, true-peak (dBTP) and programme-loudness (LUFS) metering, a loudness target whose limiter holds true peaks at -1 dBTP, in [audio bus](../../test/audio-bus.test.mjs), [long audio](../../test/long-audio.test.mjs) | Waveform editing; true peak after AAC encoding in an MP4 is not measured |
| V04 | Partial | Checkpoints, cancel, resume, MP4, PNG, WAV in [recovery](../../test/recovery.test.mjs), [media](../../test/media.test.mjs); one named shot delivered as its own MP4 and WAV in [camera](../../test/camera.test.mjs) | Certified encoder matrix; no minimum FFmpeg version is established |
| V05 | Verified (Linux) | [batch](../../test/batch.test.mjs) | — |
| V06 | Verified (Linux, macOS, Windows) | [render quality](../../test/render-quality.test.mjs) | — |
| G01 | Partial | Action input, sensors, typed rules; entity stores whose parts are records, with typed queries, checked against an independent model over seeded edits and played, saved and replayed in an example game (`test/entities.test.mjs`) | Scene loading, state machines, stores larger than a 64 KiB save, in-place edits for large stores |
| G02 | Partial | Grid game, 3D swept boxes, raycasts, non-rotating box bodies with gravity, bounce, friction and momentum exchange (`test/bodies.test.mjs`), walkers with steps, staircase ramps, and early and late jumps (`test/walker.test.mjs`), clip playback in 3D games, tilemaps with shortest-route queries and 3D colliders (`test/tilemap.test.mjs`) | Rotating bodies, sloped and other shapes, joints, a walker that pushes or rides bodies, tile images, navigation off the tile grid |
| G03 | Partial | Saves, remapping, positional sound, authored HUD text and meters in grid and 3D games (`test/grid.test.mjs`, browser check in `test/game-input.test.mjs`), a play, pause and restart menu with volume settings for effects, music and voice channels (`test/menu.test.mjs`), tunes from notes and looping adaptive music layers kept in takes and mixed into films at the recorded phase (`test/music.test.mjs`); typed messages with plural choices and locale number formats, locale files checked against the source messages, and a language picker in grid and 3D players (`test/localize.test.mjs`) | Authored menu entries, streamed or long-form music beyond the 4 MiB sound bank, music fades in films, translated toolbar, controls dialog and notices, a source language other than English, HUD and menu in Rally, HUD in takes |
| G04 | Partial | Web packages; native on macOS, Windows and Linux x64 in [desktop](../../test/desktop.test.mjs) | Profiling output; Linux arm64; a Linux package on a host that restricts user namespaces |
| G05 | Partial | Captures and take pinning | Capture permissions and inspector |
| G06 | Partial | Seeded maze, room and cave layouts at build time or during play, modules, seeded scattering, and reach, distance and connection checks; a tile example and a 3D example solved by an independent search (`test/generate.test.mjs`) | Time and memory of runtime generation are bounded by the tick allowance but not measured; no 3D module assembly beyond tile layouts |

### Authoring (D), packaging (P), and operations (N)

| ID | Status | Evidence | Open |
| --- | --- | --- | --- |
| D01 | Partial | Source, viewport, inspector, timeline, waveform, jobs in [Studio](../../test/studio.test.mjs) | Asset browser, hierarchy, curves, replay view |
| D02 | Partial | Literal edits with stale-revision rejection, undo and redo | Timeline edits as source changes |
| D03 | Partial | [LSP](../../test/lsp.test.mjs), VS Code extension; quick fixes for a misspelled name, method, field or enum variant for a match missing arms and for a call missing a plain argument, in the editor, Studio and MCP ([test](../../test/quick-fixes.test.mjs)) | Quick fixes for other diagnostics (a unit mismatch, a missing import); certified third-party editor |
| D04 | Partial | CLI check, format, build, render, package; games package before any take | `test` and `play` workflow equivalence statement |
| D05 | Partial | Cancellable, resumable jobs; last validated delivery preserved | Hot-reload state rules; recovery of unsaved Studio edits |
| D06 | Partial | Event and frame inspection | Tick stepping, state diffs, performance traces |
| D07 | Partial | `test/accessibility.test.mjs` runs axe-core 4.10 WCAG 2.2 A and AA rules on Studio, the playground and four packaged template games at the menu and in play with no failures, and tabs through each page: every visible control takes focus and shows a focus mark | axe leaves text over the game picture and two Studio hints for a person to judge contrast; no screen reader was tried; operating each control by keyboard is covered only where other tests do it; games have no reduced-motion setting; one viewport size, Chrome only |
| P01 | Partial | Lockfile, local packages, archives in [packages](../../test/packages.test.mjs) | Workspaces, registry |
| P02 | Partial | Delivery manifests with fingerprints | Storage and merge guidance |
| P03 | Partial | GLB, PNG, JPEG, WAV, MP4, WebVTT, SRT are tested; [what each format drops](../formats.md), on export and on GLB import, is published and checked by tests | Round trips through other tools (Blender, an editor) are untested; imported GLBs come from Riffglass and Three.js exports and two Khronos samples |
| P04 | Missing | — | Extension interfaces |
| P05 | Partial | Pins for media and fonts | License metadata, attribution checks, example extension |
| N01 | Missing | Host calls are rejected by the language | Trust decision and sandbox |
| N02 | Partial | Size limits, path checks, digest checks on archives and media | Security contact and patch process |
| N03 | Verified (Linux, macOS); Partial (Windows) | See job recovery below | Windows encoder-interruption case |
| N04 | Partial | Everything runs locally; there is no telemetry. `riffglass doctor --out` writes a [report](../../test/doctor.test.mjs) of versions and host with no source, environment or home path | Logs of a failed job in the report; run on macOS and Windows only by CI |
| N05 | Partial | Benchmarks under [docs/benchmarks](../benchmarks/README.md) | Per-stage profiles and budgets |

## Job recovery (N03, V04, A05, D05)

| Case | Test | Linux | macOS | Windows |
| --- | --- | --- | --- | --- |
| Accepted jobs are journaled; `riffglass.job/1` histories stay readable | [recovery](../../test/recovery.test.mjs) | Pass | Pass | Pass |
| Damaged journals, plans, and leases are ignored | [recovery](../../test/recovery.test.mjs) | Pass | Pass | Pass |
| A reused process ID is not treated as the owning session | [recovery](../../test/recovery.test.mjs) | Pass | Pass | Pass |
| Process start times are readable under the reduced environment an MCP host gives a server | [recovery](../../test/recovery.test.mjs) | Pass | Pass | Pass from `4df25a7`; before it the lookup timed out after 8 s with no answer, so reused-ID protection was off under MCP hosts |
| Concurrent submissions from separate sessions run one at a time | [recovery](../../test/recovery.test.mjs), [MCP](../../test/mcp.test.mjs) | Pass | Pass | Pass |
| Cancellation from another session | [MCP](../../test/mcp.test.mjs) | Pass | Pass | Pass |
| Session killed during frame generation; resume reuses verified frames; changed plan gives `RG411` | [recovery](../../test/recovery.test.mjs), [MCP](../../test/mcp.test.mjs) | Pass | Pass | Pass |
| Session killed during encoding; previous delivery is byte-identical | [recovery](../../test/recovery.test.mjs) | Pass | Pass | Not run: the test replaces the encoder with a shell script |
| Session killed during a batch; delivered variants are reused; edited spec is rejected | [recovery](../../test/recovery.test.mjs) | Pass | Pass | Pass |
| Studio Resume control starts a new attempt linked by `retryOf` | [Studio](../../test/studio.test.mjs) | Pass | Pass | Pass |

Results are from the workflow runs for commit `4df25a7`. On Windows the Studio browser test has timed out on its first page load in some earlier runs and the batch case once; neither cause is established. The packaged 3D game test timed out on Windows in several whole-suite runs: with a software GPU the page redrew an unchanged view every frame, which kept its main thread about three-quarters busy on Linux and left clicks waiting seconds on a loaded Windows runner. Grid and 3D players now skip a frame whose view and HUD are unchanged (`test/scene.test.mjs`); whether that ends the Windows timeouts is decided by later runs.

## Release metrics

None of the PRD section 14 metrics has been measured to its definition.

| Metric | Status | What exists |
| --- | --- | --- |
| Cross-output revision time against Three.js with 8–12 users | Missing | A scripted workflow benchmark exists; no people have been timed |
| First independent delivery within 45 minutes for 80% of participants | Missing | — |
| Edit feedback at or below 1 second at the 95th percentile | Partial | [Studio controls benchmark](../benchmarks/studio-controls.json) on one machine |
| 60 fps games with 95th-percentile frame time at or below 20 ms over five minutes | Partial | [Five-minute sessions](../benchmarks/game-session-t4.json) of the four template games meet it on one Linux machine with a Tesla T4, scripted keys, shipped canvas sizes. No laptop, phone, macOS or Windows run; no larger game |
| 1080p delivery on both Studio hosts and 4K on Linux | Partial | Presets are decoded in CI on all three hosts using small fixtures; the 30-second Rover Rally trailer is decoded at its default size only |
| Repeatability and sync | Partial | Exact PCM and frame tests; no published matrix |
| Thirty clean end-to-end builds | Partial | [30 clean builds](clean-builds/linux-x64.json) of every template with takes and films are byte-identical on Linux x64 only. One [install test](../../test/install.test.mjs) on Linux CI packs the npm archive, installs it into an empty directory without optional packages, and creates, checks and builds the game template with the installed command. It is not published to npm and builds no film |
