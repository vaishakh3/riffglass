# Engineering decisions

This documents the 0.1 prototype decisions against the 1.0 PRD. Public syntax and serialized formats remain provisional.

| Decision | Alternatives and evidence | Reopen when |
| --- | --- | --- |
| A small typed language parsed and checked in Node.js, lowered to an inspectable expression plan | A JavaScript DSL would simplify tooling but would give host code access by default. A native frontend adds a bootstrap toolchain. The Node implementation can check units and report transitive host calls while running the same rule evaluator in headless and browser targets. | Module growth, edit latency or execution budgets justify another IR or runtime. |
| Exact fractions for time and fixed integer millimeters for simulation | Integer integration gives the checkpoint fixture an exact tick and portable input replay. Docking Bay uses exact contact ordering and derives its static blockers from the visible meshes. The finite-ray comparison checks parity and warm batch latency against Three.js. [Collision benchmark](benchmarks/README.md#static-box-raycasts) | Evaluate a reusable physics backend for dynamic bodies, rotational collision, and joints. |
| Batched WebGL2 game previews, optional GPU film delivery, and system FFmpeg | The chase preview uses depth, MSAA, shader lighting and a shared camera contract. The top-down preview batches a nearest-sampled atlas. Both fall back to Canvas. Offline delivery supports deterministic software output and opt-in WebGL capture. The benchmark matches WebGL2 shaders and geometry against Three.js. | Qualify GPU color, alpha, device recovery and performance across profiles before selecting a default delivery backend. |
| Stable module-path and declaration IDs, content digests for builds and takes | Generated UUIDs complicate clean generation. A path/name ID is easy to inspect, and versioned take snapshots preserve assets across rebuilds. Renames require an explicit migration when format compatibility is promised. | The public project schema introduces an identity migration or rename protocol. |

## Remaining 1.0 gates

| Gate | Present in 0.1 | Outstanding evidence and capability |
| --- | --- | --- |
| R1 Language | Typed recipes, functions, records, payload enums, exhaustive matching, Option and Result, imports, events, units, effect diagnostics, syntax-aware formatting, typed save upgrades and dry runs, and checkpoint conformance | User-defined generics, richer control flow, source and package version migrations, full effects and package checking |
| R2 Assets | Procedural box and wheel meshes, named LODs, GLB materials, collision AABBs, directional PNG atlas | Texture workflows, rig import, rich geometry operations, GPU/profile validation and independent bridge brief |
| R3 Film | Seekable gameplay and MP4 clips, WAV narration, stills and numbered alpha image sequences at exact rates, hierarchical 3D motion, nested sequences, linear-light overlays, stereo dissolves, exact trimming and retiming, captions, mixed-media landscape and portrait playback checks, and a 30-minute fractional-rate WAV sync fixture | Color-managed media qualification, masks, generalized animation and lighting, audio buses, and creator-authored motion brief on both Studio hosts |
| R4 Games | Fixed-tick rally, grid and 3D games, swept 3D box movement, sensors and raycasts, instanced WebGL2, software fallback, standalone web packaging, portable desktop builds with debug and release profiles, recoverable saves, typed capture and input replay, spatial sound and baked audio cues, Switchyard and Docking Bay game-to-film fixtures | General ECS, dynamic and rotational physics, music and game audio buses, settings and input rebinding, certified native distribution, appearance rebinding and independently authored puzzle |
| R5 Authoring | Source templates, CLI, locked packages and offline builds, Studio with typed source controls, candidate frame and source diff, undo and redo, layered preview timeline, stereo waveform, synchronized audio and jobs, stdio and authenticated loopback HTTP MCP, LSP and VS Code extension | Structured timeline edits, waveform editing and interactive scene inspection, persistent in-flight queue, hosted MCP identity and isolation, extension boundaries, registry, installers and accessibility qualification |
| R6 Release | Prototype smoke tests and a reproducible Rover Rally browser benchmark | Certified platforms, production benchmarks, codec/licensing and distribution decisions, security review, and creator trials |

## Interchange and reproducibility

The GLB profile uses static triangle meshes, positions and normals, and solid base-color materials in right-handed Y-up meters. Collision is separate JSON. PNG is straight-alpha RGBA8. MP4 uses H.264 and AAC when the system FFmpeg provides them. The prototype does not certify a color-managed delivery pipeline. Geometry, frame and sample artifacts can be compared before encoding. Content hashes cover bytes, independent of filenames or job timestamps. A take embeds the captured mesh variants and track so authoring changes leave old captures usable; incompatible event schemas fail preflight.

[glTF 2.0 specification](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html) · [FFmpeg documentation](https://ffmpeg.org/ffmpeg.html)
