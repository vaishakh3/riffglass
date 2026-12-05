# Action plan

This is the working plan toward 1.0. [evidence.md](evidence.md) records what is proven; this file records what is built next and why. A phase is done only when its rows in the evidence file are **Verified**.

## Goal

A solo creator installs Riffglass with one command and, from one typed source, ships a playable game, a film cut from that game's recorded play, and the assets both use, in less time and with fewer failure modes than the same work in Three.js plus a video toolchain.

## Where Riffglass stands against Three.js today

| Area | Riffglass today | Three.js | Verdict |
| --- | --- | --- | --- |
| One source for assets, game and film | Yes, with typed events kept through takes and edits | Assembled by hand from separate tools | Ahead; this is the reason to exist |
| Deterministic replay, seekable frames, recoverable renders | Yes, tested on three operating systems | Not provided | Ahead |
| Type, unit and effect checking | Yes | TypeScript types only, no units or effects | Ahead |
| Picture quality | Sun and sky, sun shadows on up to three grids, metallic and rough surfaces, normal and surface maps, 8 lamps and spots of which four spots and two lamps cast shadows, fog, tone curves, bloom, see-through parts that shade by their opacity, a two-color sky, and a sky image or Radiance `.hdr` file for light and reflections with rough shine blurred by angle | The same, plus reflections of the scene itself, shadows from more lamps, colored shade from see-through parts (with a custom shadow material), clearcoat, transmission and other material layers, more post-processing | Behind on reflections of the scene and material layers; level on the cases compared in `test/three-picture.test.mjs` |
| Game framework | Rally, grid and scripted 3D stage games with bodies and walkers, tilemaps with generators and paths, HUD text and bars, a pause menu with settings, translated messages and saved state | None built in, large ecosystem | Ahead on what is built in; behind on ecosystem and on physics beyond boxes and walkers |
| Models from other tools | GLB with stored normals, base-color, normal, metallic-roughness, emissive and occlusion images, one skin and its clips, up to 8 morph targets, texture transforms, and cameras read as views; see the read and dropped lists in `docs/formats.md` | Full glTF with extensions | Behind: lights, other extensions, a second UV set and morph targets on skinned files are dropped on import |
| Authoring tools | Studio with source, viewport, timeline; LSP; MCP | Editor plus ecosystem | Behind on browsing, hierarchy and curves |
| Reach | Not published; no installer | npm, millions of users | Not started |

## Phases, in order

Each phase ends in something a creator can see or use. Order follows the size of the gap above.

1. **Picture.** Lights (sun, point, ambient sky), shadows, and physically based shading from the `material()` values, with smooth normals, in the film renderer, the stage and game views, identically enough to pass a pixel tolerance. Then tone mapping, fog and bloom. Measure: reference scenes compared against Three.js renders of the exported GLB.
2. **Models.** Import of skins, clips, UVs and textures from GLB; morph targets; tangents and normal maps; simplification into levels of detail; texture baking. Measure: Khronos sample models round-trip and play.
3. **Games.** Components and queries, rigid bodies and character movement, tilemaps, HUD and menus, game audio buses, localization, seeded level generation. Measure: Rover Rally complete in 2D and 3D with menus, scoring, pause and best times.
4. **Film.** Tracks with easing curves, markers, camera sequencing, shot templates, shot-range delivery, loudness metering, validated Rec.709. Measure: a 30-second Rover Rally trailer built from a recorded take in CI.
5. **Authoring.** Studio asset browser, scene hierarchy, curve editor, replay view, tick stepping, quick fixes, timeline edits written back to source, keyboard and contrast pass. Fresh-agent proof that an MCP client can build a project from the published docs alone.
6. **Proof and release.** Matched Three.js builds of the same game and trailer with raw timings published; performance budgets; one-command install from npm; starter gallery; licence, codec and security review; 30 clean builds; release candidate.

Open language items from R1 (generic records and enums, deprecation warnings, remaining migrations) are taken when a phase needs them.

## What "better than Three.js" means here

It is not measurable as a single multiple. The claims the release will make, each with its measurement:

- Revision time: a change to an asset, rule or camera reaches game, film and files from one edit (PRD target: half the paired median time of an experienced Three.js workflow).
- Edit feedback at or below one second at the 95th percentile in a loaded preview.
- Every delivered frame and take is reproducible and seekable.
- Picture quality within a stated tolerance of a Three.js render of the same exported scene.
- Frame time at or below Three.js on the published benchmark scenes.

## What cannot be produced from this repository alone

Timed studies with 8–12 creators, first-time-user trials, physical GPU and controller runs, screen-reader qualification, signing certificates for installers, and the npm publishing account. These rows stay unmeasured until someone supplies them.
