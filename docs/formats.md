# Format losses and damaged inputs

This page lists what each delivery format drops from the source, and how the toolchain answers a file it cannot read. Every statement here is checked by a test or follows from the encoder named beside it.

## What a delivery does not carry

### GLB

By default a Mesh target produces one glTF mesh and a model node. A skin adds joint nodes. Use [`riffglass build Name --editable`](interchange.md) to export a model as separate part nodes. An [editable scene](#editable-scenes) can contain many named objects.

| Kept | Dropped or changed |
| --- | --- |
| By default, triangle positions and normals as 32-bit floats, in right-handed Y-up meters | Source values are 64-bit. Positions round to the nearest 32-bit float. |
| `mesh.doubleSided()` as glTF `material.doubleSided` | Keeps the original triangle count. |
| Flat normals, or shared normals after `mesh.smooth()`; tangents on a mesh with a normal map | |
| UVs on textured or unwrapped primitives, including a second set from `unwrapShade()` or an imported asset. Individual images can select a set and carry their own `KHR_texture_transform`. | |
| [Vertex colors](fields.md#vertex-colors) as linear `COLOR_0`, normalized 16-bit unsigned `VEC4` | RGB rounds to the nearest 1/65,535. Alpha is one. Colors travel with each corner, including at UV and normal seams. |
| Paint as a linear base-color factor | The paint string itself; sRGB hex becomes linear floats |
| `mesh.glass()` transmission and index in `KHR_materials_transmission` and `KHR_materials_ior` | Solids also write `KHR_materials_volume` with linear attenuation color. A positive dispersion writes `KHR_materials_dispersion`. Distance 0m omits the attenuation distance, giving glTF's default of infinity. |
| `mesh.brushed()` as `KHR_materials_anisotropy` | Writes strength and rotation in radians, with unit tangents, handedness and primary UVs even on untextured primitives. |
| `mesh.iridescence()` as `KHR_materials_iridescence` | Writes the film index and coverage with both thickness limits set to the same number of nanometers. |
| `mesh.clearcoat()` strength and roughness in `KHR_materials_clearcoat` | |
| `mesh.material()` emissive strength in `KHR_materials_emissive_strength` | Omitted for the default factor of 1. |
| `mesh.material()` metallic, roughness and emissive factors; normal, surface (metallic-roughness), glow (emissive) and shade (occlusion) maps as textures | |
| `mesh.opacity()` as the base-color factor's alpha with `alphaMode` `BLEND` | |
| Textures as embedded PNG, edge clamp or tiling, nearest filtering or trilinear after `smoothTextures()`, with `extras.riffglassFilter` on smoothed materials | Each reader makes its own mipmaps and may ignore the tap limit and interpolation space in extras |
| Part keys as `extras.riffglassPart` on primitives and materials. A part with no `material()` gets `extras.riffglassPlain` on its material, beside the default factors (metallic 0, roughness 0.8) the file must name. | The default layout puts all surfaces in one mesh. [Editable models](interchange.md) add part IDs to mesh nodes and group rigid parts by slash prefixes. Skin meshes share a skeleton and stay at the scene root. |
| `mesh.skinned()` joint nodes, inverse bind matrices and one rotation animation per `withClip()`. Automatic binding uses up to two joints per vertex. [Painted weights](fields.md#joint-weights) support up to four. | The weight expressions and the original rotation keys. Repeat mode is a Riffglass playback hint in animation extras. Authored rotations use adaptive linear quaternion keys by default. `withClip(..., gltf = "compact")` uses shorter tracks with cubic tangents on multi-axis channels. See [player compatibility](benchmarks/README.md#counterlight-motion). |
| Named morph targets with positions, normals and optional tangent directions from `withShape()`. Matching `withShapeClip()` and `withClip()` names produce one animation with both weights and joint channels. | Instance keys from `shaping()` belong to the animated scene export. |
| | Collision shapes and sockets. Collision is a separate JSON file. |
| | The source parameters. A GLB cannot be turned back into its recipe; rebuild from source instead. |

Rebuilding the same source with the same toolchain writes the same bytes.

#### Animated surface directions

A morph target can move positions, change normals, change tangents, or combine them. An omitted attribute contributes zero. A target needs a matching base attribute. Normals and tangents use three components per offset. The base tangent's fourth component sets the handedness for every frame.

Add the weighted offsets before normalizing a direction. Riffglass applies the inverse transpose to normal offsets and the forward transform to tangent offsets, with the same length correction as the base vector. This keeps a stretched or mirrored model editable. Smoothing replaces the stored frame. Unwrapping replaces the tangent frame. [See the test cases](../test/tangents.test.mjs) and [brightness measurements](benchmarks/README.md#animated-surface-directions).

During model export, all the shape tracks of a clip share one glTF sampler. Its key times must stay distinct in float32 and its weights and slopes must stay finite. Otherwise the exporter reports `RG308`.

#### Compact GLB files

Use `mesh.quantized(tolerance = 0.0001m, normalBits = 8)` on the final mesh. This controls the GLB writer. Game logic, collision shapes and `project.mesh()` keep the original coordinates.

```riffglass
const teal = box(1m, 0.3m, 0.4m).paint("#14978c")
const amber = sphere(0.13m).paint("#ffaf38").at(0m, 0.22m, 0m)
const Token = merge([teal, amber]).vertexColors().quantized()
export Token to "models/token.glb"
```

Check `asset.quantization` in the model’s `.mesh.manifest.json`. `positionBits` reports the actual choice. `maxPositionError` is the largest displacement in mesh-local meters after decoding, relative to the regular float32 GLB. Scaling an instance also scales that error.

- Rigid meshes can use signed 16-bit positions. The writer checks every vertex and triangle. Positions stay at 32 bits if rounding would exceed the tolerance, flatten a triangle or turn it over. Skin bind coordinates and morph target positions always stay at 32 bits.
- Normals and tangents use signed normalized 8- or 16-bit values. Use 16 for polished highlights. Each UV set entirely within [0, 1] uses normalized 16-bit values. Repeating layouts outside that range keep floats. Skin weights use 16-bit values that sum to 65,535. The position tolerance applies only to positions.
- The whole model shares a packing decision and, by default, an attribute table. Mark the mesh after merging parts, or mark all parts individually. When settings differ, the writer uses the tightest tolerance and highest normal precision. An unmarked part keeps the whole mesh on the standard path.
- A rigid instance in an exported scene can have a `-geometry` child for the position offset and scale. The original node still carries the animation and pivot. Readers need `KHR_mesh_quantization` support, built into the tested Three.js and Blender loaders. Importing a compact mesh restores decoded geometry. Repeat `.quantized()` to request compact storage on another export.

[See the measured cost and precision on Pip](benchmarks/README.md#vertex-paint-on-pip).

### Editable scenes

`riffglass render KineticSignal --frame 36 --glb` freezes the 3D shot at the start of frame 36. The output in `build/` contains one world-space node per object, shared meshes, the active perspective or orthographic camera and the current sun, points and spots using `KHR_lights_punctual`. Use `--portrait`, `--size` or `--preset` for the camera aspect. No rasterizer or video encoder runs. Add `--check --json` to see counts, camera name and losses without writing a file.

- The selected level of detail, skinned pose, shape weights and wave displacements are baked into the vertices. Rigid rotation and scale remain editable on each node. Groups flatten to world coordinates. Use the original Mesh target for skeletons and morph controls.
- The punctual light extension has no rectangular source. A scene using `.withPanel` lists `rectangular lights` among the omitted features. Keep the Riffglass source to restore the panel rig.
- Light strengths are multiplied by π to return lux or candela. Perfectly sharp spot cones get a 0.0001% feather to satisfy glTF. The name `Camera` gains a numeric suffix if an object already uses it.
- The scene's `extras.riffglass` and companion manifest describe the result. The background color is recorded in extras. Standard glTF omits the background, environment lighting, cast shadow settings, fog, water shader, underwater lighting, depth of field, grade, bloom, captions, sound and path tracer. A non-3D frame or visible picture layer gives `RG405`. The full scene can exceed the size and triangle limits for importing an individual model.
- [Tests](../test/scene-glb.test.mjs) compare world vertices and camera axes against GLTFLoader and check that a game and its take export identical frames. In Blender 4.3, Saffron Court frame 68 opened as 233 instances of six meshes, with 114,968 triangles in the scene and 2,512 triangles stored. The 168,024-byte GLB had zero Khronos validator errors or warnings.

#### GPU instances in a frozen scene

```sh
cd docs/examples/sunthread
node ../../../bin/riffglass.mjs capture Sunthread --input route.json --out takes/dash.take --compact
node ../../../bin/riffglass.mjs render LastLight --frame 29 --glb --glb-instances
```

Add `--glb-instances` to a single-frame export to combine repeated opaque meshes into [`EXT_mesh_gpu_instancing`](https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Vendor/EXT_mesh_gpu_instancing) batches. Share the mesh by using the same value in multiple placements. The `.instances.glb` and matching manifest live alongside the editable file. With `--check --json`, `scene.instancing` counts batches, grouped placements and remaining individual objects.

Each batch keeps the first object's name. `node.extras.riffglassInstanceIds` maps each zero-based row to its original ID. For a Three.js raycast hit, start at `hit.object`, look for `userData.riffglassInstanceIds` on it or its parent, then index with `hit.instanceId`. A mesh with several materials can have multiple draws sharing that list. The extension stores float32 world placements. Local quantization, when present, is folded into each transform. The precision of the world position depends on the distance from the origin.

The camera, lights, singletons, translucent or transmitting meshes and individually baked world-dependent surfaces stay separate. A file with batches requires an extension-aware reader such as Three.js r187 GLTFLoader. If your workflow relies on one editable node per object, or needs per-object culling, use the default export. An animated shot keeps its individual tracks. In the [CLI test](../test/instance-export.test.mjs) with 4,096 identical boxes, the editable GLB was 418,640 bytes and the instanced GLB was 100,028 bytes (76.1% smaller). Three.js r187 loaded a single `InstancedMesh`, and Riffglass read back all 49,152 triangles. The ratio depends on names, transforms and mesh reuse. Run `node --test test/instance-export.test.mjs` for the byte counts, a multi-material picking check and the world-space comparisons. See [import limits](#read-an-instanced-glb).

#### Animated scenes

Use `riffglass render Meridian --glb` for a whole single-shot film, `riffglass render Solstice --glb --shot blossom` for a named shot or `riffglass render Meridian --glb --range 12:36` for frames 12 to 35. A range starts its local clock at zero. By default the last pose holds for one frame. A static selection writes no animation tracks.

For a rotating part on a moving parent, try `riffglass render Breeze --glb --glb-subdivisions 4`. The writer evaluates three extra poses between each pair of displayed frames. This can reduce interpolation error in another viewer. The [Breeze replay](https://github.com/vaishakh3/riffglass/blob/main/docs/release/agent-proof/glb-subframes/README.md) measured 0.0154 mm or less at four subdivisions in both Three.js and Blender, down from about 0.245 mm at one.

Choose an integer from 1 to 8. Omit the flag or use 1 for the original output. Higher values add a suffix such as `.sub4.glb` and record `scene.animation.subdivisions` in the JSON report. Subdivisions alone leave the frame rate and final hold unchanged. Use the option with a whole clip, `--shot` or `--range`. A single `--frame` freezes the scene. Picture controls such as `--temporal` are separate.

```sh
riffglass render Breeze --glb --range 0:24 --glb-subdivisions 4 --budget subframes=93 --check --json
```

- By default the writer samples object and camera transforms, light poses, morph weights and local joint channels at the export frame rate. glTF interpolates between samples. A skeleton keeps its joints, fixed parents and bind matrices. Instances can share the buffers and play different motions. New recordings preserve joint channels. Older captures made of separate posed meshes cannot recover the original joints.
- A changing lens, light color, intensity, range or cone uses `KHR_animation_pointer`. Check `scene.animation.pointers` in the JSON report for the exact properties. Viewers without support, including Three.js r187's stock GLTFLoader, hold those values at the start. Core transform, joint and weight animation works without the extension. [Play the extra tracks in Three.js](interchange.md#play-zoom-and-light-cues-in-threejs)
- A cut, projection switch, changing object order, mesh change such as a level-of-detail swap, a change of light type or a simulated water grid requires a shorter selection or a static frame. The complete grid of candidate animation values is limited to 64 MiB of float32 samples. Riffglass stores only changing channels and one time accessor in the GLB.

#### Repeating a 3D shot

Use `riffglass render Breeze --glb --glb-loop --glb-subdivisions 4` for a turntable or another repeating action. Enable repeat in the viewer. Choose at least two complete frames inside one 3D shot without picture layers. A cut partway through the last frame requires a shorter range.

The writer samples through the final frame and closes every changing track on its first pose at the duration key. No frame at or after the end of the range is read. The loop uses `frames × subdivisions` scene evaluations, charged to `subframes`. It has a separate `.loop.glb` filename, `scene.animation.loop` in the report and `extras.riffglassLoop` on the glTF animation.

Match the beginning and end poses and speeds before export. The last step blends back to the start in `1 / (fps × subdivisions)` seconds. Increasing subdivisions shortens this blend, so a mismatch can look like a snap. Keep the default hold for a one-way move. See the [Breeze comparison](examples/breeze/README.md#repeat-the-turntable).

### Collision JSON

Per-part axis-aligned boxes and the mesh bounds. A rotated, extruded or revolved part is represented by the box around it, not by its shape.

### PNG frames, WAV and MP4

| Output | Loss |
| --- | --- |
| PNG frames | None relative to the renderer: straight-alpha RGBA, 8 bits per channel. |
| WAV master and stems | Signed 16-bit stereo at 48 kHz. The mix is clamped to that range; stems report the peak before clamping. |
| MP4 | H.264 in limited-range 4:2:0 and AAC-LC audio. Both are lossy. Alpha is dropped. The PNG frames and WAV are the lossless intermediates. Color management is not certified. |

### Imported media

Import normalizes the source and the film then reads only the normalized copy.

| Source | Loss |
| --- | --- |
| MP4 | Pictures are resampled to 30 fps RGBA. HDR, non-square pixels and unbaked rotation are refused, not converted. |
| WAV | Resampled to stereo 48 kHz signed 16-bit. Higher bit depths and extra channels are reduced. |
| JPEG | Decoded once; opaque. |
| PNG | Kept as straight RGBA. A texture input must be opaque and at most 1024 × 1024 pixels. |

### Imported GLB

`meshFile` reads binary glTF 2.0 with its geometry embedded, up to 16 MiB, 65,536 triangles and 512 parts, within 500 m of the origin.

Embedded PNG and JPEG images fit within 512 × 512 pixels by default and keep their aspect ratio. To request a 1024 × 1024 limit for a particular image, put `"extras": {"riffglassTexture": {"version": 1, "maxSide": 1024}}` on that entry of the GLB `images` array. Only those numeric values enable the larger size. A GLB exported by Riffglass keeps the request. Other tools may strip extras.

GIFs and other unsupported image formats are skipped. Before decoding, source images are limited to 16,384 pixels per axis. A 1024 request also limits the source to 16,777,216 pixels total. One 1024 × 1024 RGBA map takes 4 MiB.

When any embedded map exceeds 512 pixels on either side, all distinct embedded maps share the target's limit of 256 texture inputs and 8 MiB of decoded pixels with its other texture inputs. A color map and a normal map at 1024 × 1024 use the full allowance. Targets with only smaller embedded maps keep their previous per-file allowance.

For trusted models, set `"textureProfile": "32MiB"` at the top level of `riffglass.json` to allow up to 32 MiB combined on each target that uses a larger embedded map. Each decoded pixel costs four bytes. Three 1024 × 1024 maps use 12 MiB before any smaller maps or standalone inputs. Allow additional memory for decoding, mipmaps and GPU copies. The profile keeps the 256-input limit and the 8 MiB allowance for standalone textures, skies and baked fields. The per-image request in the GLB still controls its dimensions. The asset alone cannot select this profile.

The CLI and standalone game builder use the same project setting. `budgets.textures` remains a separate export count. Takes still have an 8 MiB combined limit. A game can build and play with maps that prevent capture. Riffglass refuses an oversized take before saving the take or its replay. Reduce the maps first if you need both.

| Read | Dropped or refused |
| --- | --- |
| [`KHR_mesh_quantization`](#compact-glb-files) signed and unsigned byte or short positions and UVs, signed normalized normals and tangents | Integer attribute storage is decoded at import. |
| Indexed and unindexed triangle lists with 32-bit float positions | Points, lines, strips and fans are refused. |
| Node hierarchy, with each node's transform applied to its geometry | The hierarchy itself. The import is one flat mesh. |
| Base-color, metallic, roughness and emissive factors | |
| `material.doubleSided` on each primitive | Omitted or false keeps back-face culling in raster views. |
| `KHR_materials_emissive_strength` | A multiplier of 0 to 65,504. Other values fail with RG443. |
| `KHR_materials_transmission`, `KHR_materials_ior`, `KHR_materials_volume`, `KHR_materials_dispersion` | Scalar factors for transmitting materials within the [glass ranges](path-tracing.md#glass-and-refraction). A thin pane ignores absorption and dispersion. Opaque materials use the default index. Optional transmission and thickness maps are ignored. Required maps or a required non-default index on opaque paint fail with RG443. |
| `KHR_materials_anisotropy` strength and rotation | Uses the scalar strength and angle. An optional anisotropy texture is ignored. A required map, strength outside 0–1, nonfinite rotation or combining brushing with transmission on one material gives RG443. |
| `KHR_materials_iridescence` factor, index and uniform thickness | Uses the maximum thickness (default 400 nm). Optional coverage and thickness maps are ignored. Required maps, indices outside 1–4, thickness outside 0–10,000 nm and combining an active film with transmission on one material give RG443. |
| `KHR_materials_clearcoat` scalar amount and roughness | Clear coat strength, roughness and normal images are ignored for optional extensions. A required clear coat with images is refused with RG443. |
| A `BLEND` material's base-color alpha, as the part's opacity | `MASK` materials and their cutoff, and alpha from a base-color image. Both import as solid. |
| Linear `COLOR_0` as `VEC3` or `VEC4`, float32 or normalized 8/16-bit unsigned | The opaque mode ignores alpha. In `BLEND` a uniform alpha multiplies the material opacity. Varying blend alpha is rejected. Extra color sets are ignored. |
| Up to two UV sets per material, stored as floats or normalized 8- or 16-bit values. A pair numbered 0 and 1 keeps its numbering. Other pairs follow the order of use by base color, metallic-roughness, normal, emissive and occlusion. | An absent coordinate set leaves out the affected map. More than two referenced sets give RG443. |
| Embedded PNG or JPEG images, up to 32 per file: base color, metallic-roughness (as `withSurfaceMap`), normal with its scale up to 4 (as `withNormalMap`), emissive (as `withGlowMap`) and occlusion (as `withShadeMap`, with its strength written into the image). Non-interlaced 8-bit RGB and RGBA PNG textures within their selected limit decode directly. JPEG, other PNG profiles and resizing larger images to fit require `ffmpeg` on PATH. A decoder timeout fails with RG409. | Image alpha and mirrored wrapping. An emissive image under a black emissive factor is skipped. Images stored outside the file or in another format are left out and the part keeps its factors. |
| `KHR_texture_transform` offset, rotation, scale and coordinate override per texture. A file can list it as required. A shared transform can be baked into the UVs. Independent placements preserve the original UVs and apply scale, rotation and translation in order. | When morph targets discard a supplied tangent, the normal image directions are adjusted for a rotated layout. This is approximate with nonuniform scaling. |
| The sampler of each image can clamp or repeat in both directions. A stored `riffglassFilter` restores the tap limit and blend space. Otherwise, parts whose mapped samplers all request LINEAR magnification and LINEAR_MIPMAP_LINEAR minification use `.smoothTextures(1, "linear")`. A repeating normal image can also have its own uniform scale up to 256, as written by `withNormalMap`. | Unspecified, mixed or other filter modes use nearest sampling. Single-axis repeats and mirrored wrapping use clamping. Stored UV components are limited to −64 through 65. On a single shared layout, tiled coordinates spanning up to 64 images are normalized to whole repeats. A greater span falls back to clamping. |
| [Editable mesh nodes](interchange.md) use `extras.riffglassPart` across all their material slots. Otherwise the reader tries primitive and material metadata, valid node, mesh or material names, then `part1`, `part2`, … | Duplicate or invalid explicit part node IDs give RG443. With no explicit node ID, distinct surfaces assigned the same key may be numbered. An imported Mesh flattens the scene hierarchy. |
| `extras.riffglassPlain` on a material: the part comes back with no `material()`, as it was authored | |
| Normals on rigid and skinned meshes. During playback the normals follow the weighted joint transforms, ignoring translation. A zero or backward normal gives way to the triangle's own. | Cuts and `simplify()` recompute flat normals. Use `.smooth()` to share them. |
| Authored float `TANGENT` with `NORMAL` on rigid and skinned primitives. The tangent follows node, mesh and joint transforms. Mirroring reverses its handedness. Rotating the texture leaves the tangent and pixels intact. Invalid directions or a fourth component other than +1 or −1 give RG443. | Surfaces without stored normals and meshes changed by smoothing, unwrapping or remeshing derive directions from their new geometry and UVs. |
| One skin with up to 256 joints after optional [compaction](#compact-a-skin), including their rest pose and inverse bind matrices, and up to four weighted joints per vertex. A mesh node without a skin follows the nearest joint above it. | A file that uses more than one skin is refused. |
| Up to 16 animations of joint translation, rotation and scale as clips for `.playing(name)`. STEP, LINEAR and CUBICSPLINE tracks survive re-export. For splines each tangent is a derivative per second. Rotation splines preserve the signs of all four components and normalize the result. Names are lowercased and other characters become `-`. Unnamed clips become `clip-1`, `clip-2`, … Joint clips loop unless the animation sets `extras.riffglassLoop` to false. | Animations after the sixteenth. Animation of nodes outside the skin. The limit of one million scalar values includes tangents. |
| Up to 8 morph targets (position, normal and tangent offsets), [selected by name](#select-morph-targets) or taken in source order, as shapes for `.shaped(name)`, named from the mesh's `extras.targetNames`, else `shape-1`, `shape-2`, … Up to 16 animations of the morph weights as shape clips for `.playing(name)`. | Unselected targets and the mesh's starting weights. Without a selection, each primitive keeps its first 8 targets. If that leaves more than 8 distinct shapes across the file, import fails. Weights outside −1 to 2 are clamped. STEP holds the earlier weight. CUBICSPLINE keeps derivatives and nonuniform key times. Equivalent straight or smooth curves can be simplified within float precision. Tracks longer than 4,096 keys are sampled down to that many, including both endpoints. An imported shape clip normally plays once and holds its last weights. When an animation also drives joints, its shapes follow the same loop as the joints. Override playback with `.loopClip(name, enabled)`. Riffglass reads the animation’s optional `extras.riffglassLoop` boolean and accepts `extras.riffglassPeriod` only for a repeating clip when it rounds to the same final float32 key time. Other players choose their own repeat mode. |
| Cameras via `viewFile` and directional, point and spot lights via `lightsFile` in the active scene ([lighting guide](scenes.md#importing-a-camera-and-lights)). | `meshFile` reads only the model. Camera and light inputs use the authored pose before animation. Lens shift, area lights and custom light profiles have no mapping. |
| | Zero-area triangles are removed. |
| [Meshopt compression](#read-a-meshopt-glb) via `meshFile` in Node | External buffers and unsupported stream formats are refused. |
| Draco-compressed triangle primitives (`KHR_draco_mesh_compression`), unpacked by Google's decoder, the `draco3d` package installed with Riffglass: positions, normals, UVs, joints and weights, each as its accessor declares it. | A packed primitive that is not a triangle list, or holds more than an imported mesh can, is refused. Not available where the importer runs without that package. |
| Sparse float32 `VEC3` morph offsets for position, normal and tangent. A sparse table replaces selected rows in a dense or all-zero base. Entries need strictly increasing unsigned indices. | The total expanded sparse data per import is limited to 16 MiB. Re-export writes dense offsets. Other sparse accessors, required extensions outside this table, external buffers and `.gltf` text files are refused. |

The regular writer rounds coordinates to float32. Compact export and vertex colors use the precision described above. Supported images, layouts and stored normals survive a round trip. The importer restores the resulting normals. It cannot reconstruct the original crease-angle operation.

#### Read a meshopt GLB

Use `input tree: Mesh = meshFile("tree.glb")` in a Node project. Riffglass decodes compressed views with [meshoptimizer](https://github.com/zeux/meshoptimizer) before reading geometry, instance transforms or animation tracks. The browser player and exported GLBs use ordinary geometry. Loading the source GLB directly in the browser playground requires embedded fallback data.

- [`EXT_meshopt_compression`](https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Vendor/EXT_meshopt_compression) supports `ATTRIBUTES`, `TRIANGLES` and `INDICES`, including octahedral, quaternion and exponential attribute filters.
- [`KHR_meshopt_compression`](https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Khronos/KHR_meshopt_compression) also accepts version 1 attribute streams and the `COLOR` filter. The implementation targets the release candidate.

Keep the compressed bytes in the GLB binary chunk. A required extension can reserve one URI-free placeholder buffer. For example, use `gltfpack -i tree.glb -o packed.glb -cc -ce ext` or substitute `khr`. Avoid `-cf` when it writes an external fallback file. Riffglass rejects external buffers and reports a damaged compressed stream with `RG443` even when fallback bytes are present.

Rotation and morph weight animation tracks can use normalized signed or unsigned bytes and shorts as well as floats. Translation and scale tracks require floats. For skinned models, use `gltfpack -cc -ce ext -noq` to keep positions and morph offsets in meters. Meshopt compression can still store compact rotation and weight tracks. Quantized skins with large integer positions or morph offsets can exceed the importer's 500 m bound before inverse bind matrices apply.

Each import supports 4,096 compressed views of up to 196,608 elements each. Compressed ranges and expanded views each share a separate 16 MiB allowance. Repeated compressed ranges count each time. Expanded sizes include four-byte alignment. The usual geometry and animation limits still apply.

#### Read an instanced GLB

Use `input grove: Mesh = meshFile("grove.glb")` to load the mesh.

For a static [`EXT_mesh_gpu_instancing`](https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Vendor/EXT_mesh_gpu_instancing) node, `meshFile` expands each primitive into the editable corners of one flat mesh. Instance rows are applied in order. Each row uses the node’s world transform times translation, rotation and scale. Child nodes inherit the original node transform once. Reflections reverse winding and tangent handedness. The ordinary inverse-transpose normal transform, UVs, material grouping and part key rules still apply.

A batch needs at least one of `TRANSLATION` or `SCALE` (float32 triples), or `ROTATION` (XYZW float32 or normalized signed byte/short quaternions). All supplied tables need the same positive row count. Missing channels use identity values. The reader corrects quaternion rounding error and rejects invalid rotations. Both required and optional batches follow these rules.

The result keeps the batch’s part keys. Object names in `node.extras.riffglassInstanceIds` stay in the original GLB for scene tools. They do not become mesh part keys. Re-exporting this flat mesh writes ordinary triangles. Keep the original scene when you need individually editable instances.

The file limits still apply to the expanded mesh. Instanced primitives together can reference up to 196,608 expanded position rows and 65,536 expanded triangles, counting each use before removing degenerate faces. The whole mesh must fit 512 parts and the usual 500 m bounds. Unsupported custom channels such as `_COLOR_0` or `_ID`, sparse instance accessors, singular transforms, instanced skins or morphs, and animation targeting the batch or its ancestors give `RG443`.

The [import test](../test/glb-instancing.test.mjs) compares nested, mirrored and nonuniform transforms against Three.js r187 GLTFLoader. It covers per-corner normals, winding, tangent handedness, UVs, two materials, a non-instanced child, shared primitives, singletons and malformed files.

#### Compact a skin

When a character file contains hundreds of unused joints, opt in to removing
unused branches during import. The source file stays intact.

```riffglass
input actor: Mesh = meshFile("actor.glb", compactSkin = true)
export actor to "actor-small.glb"
```

Riffglass keeps every joint with positive weight on any active primitive, every
ancestor and the joints needed by rigid attachments. It remaps vertex weights,
inverse binds and animation tracks together. Omitted joints are absent from
re-exports. Keep the original if a later edit needs those joints.

- The final rig still fits 256 joints, including one fixed joint per unskinned
  mesh node. Without `compactSkin`, the original 256-joint input limit applies.
- The file may contain up to 4,096 nodes. Its active scene must contain all
  joints of one skin. The scan accepts a single set of four weights per vertex
  and up to 196,608 vertices across 512 distinct skinned primitives.
- Import fails with `RG443` if a removed joint is animated, a fixed transform on a
  retained branch is animated, or the retained rig exceeds the budget.
- Combine with `shapes` for named facial controls. Run `riffglass check actor --json`
  and inspect `meshImports[].skin` for the source, kept, dropped and fixed counts.

#### Select morph targets

An artist's file can store a jaw or eyelid after the first eight shapes.
Ask for the controls the scene uses in the order you need them.

```riffglass
input face: Mesh = meshFile("face.glb", shapes = ["jawOpen", "eyeBlinkLeft", "eyeBlinkRight"])
const Speaking = face.shaped("jawopen", 0.35)
export Speaking to "speaking.glb"
```

- Use a `List<String>` of 1–8 exact, case-sensitive names from `mesh.extras.targetNames`. A name can contain up to 128 characters. Omit `shapes` for the original first-eight behavior. An explicit empty list is an error.
- Each matching mesh keeps those targets in request order. Other geometry stays in place. A shared shape drives all matching parts. Each selected name must appear on a visible triangle mesh in the active scene and be unique within each matching mesh. Missing or ambiguous names and conflicting animation tracks give `RG443`.
- Use the imported name for `.shaped()` and `.shaping()`. Riffglass lowercases names, replaces runs outside `a–z`, `0–9`, `_` and `-` with `-`, strips everything before the first letter and keeps the first 56 characters. Selected names must still be distinct and contain an ASCII letter.
- Animation uses the original sampler columns, including both spline derivatives. Only selected deltas count toward the 16 MiB sparse expansion budget. Selection keeps the existing rig and file limits. Different lists or orders for one GLB count as separate imports against the target's 32-mesh limit.

Run `riffglass check Speaking --json` to see `meshImports` for explicit selections and automatic truncation. Each entry records the path and `requested` list (`null` for default selection). Up to eight mesh summaries list `sourceCount`, `dropped` and the `kept` source names, zero-based slots and imported names. The `available` arrays show up to 64 source labels total per import, indexed from slot zero on each mesh. A missing or oversized label shows as `null`. Compare `meshCount` and `sourceCount` with the reported array lengths to spot truncation.

[Build a wink from nine facial targets](../benchmarks/presenter/wink/). The shot uses
two runtime controls and checks each eyelid independently in rendered frames.

### Recording a stage

By default the recorder chooses the first format that fits. Add `--compact` to `riffglass capture` to request version 3 for an authored 3D game, even on a short run. This changes the file hash and storage cost. It preserves the replay commands, mesh coordinates, animation, events, textures and sound samples. Tiny scenes may grow slightly. The loader restores the same ordered list of full [transform channels](#stage-take-transforms) on every tick. It keeps clip clocks, shape weights, blends and local turns intact. Use the project loader before sampling.

| File format | How poses are stored | Scene assets |
| --- | --- | --- |
| `riffglass.stage-take/1` | Every row is explicit | Up to 256 meshes in plain JSON |
| `riffglass.stage-take/2` | A `null` row holds the same draw slot from the preceding tick | Up to 256 meshes in `deflate-json` |
| `riffglass.stage-take/3` | Also accepts a zero-based slot number from the preceding tick | Up to 8,192 meshes in `br-json` |

For example, two objects trade places between frames. After `[a, b]`, version 3 can store `[1, 0]` to draw `[b, a]`. Both poses still advance on their own animation clocks. Only the preceding frame is addressable. A new object, a changed mesh or a return after a gap requires a full row. The first frame has no references. This lets a camera move through a large level without charging a pose every time scenery shifts by one slot.

Versions 1 and 2 allow 256 visible objects per frame. A frame with 257–4,096 objects selects version 3 automatically, even on a short capture. At most 256 of those objects can have shape weights, skeletal animation, rig bindings, waves, mirrors or extra motion channels. The others use rigid placements with optional fixed tilt.

Every version allows 2,048 input ticks plus the initial frame, 85,000 explicit poses, 8,192 mesh parts across the take and a 32 MiB file. The full track can hold 524,544 object rows, including held and reordered slots. At a constant 4,096 visible objects that fits 128 frames including tick zero. A changing strip of ski tracks can contribute one new mesh per tick. The per-frame drawing limits still apply.

The compressed `scene` has four fields. The `codec` identifies zlib in version 2 or Brotli in version 3. `bytes` is the uncompressed UTF-8 length of the JSON assets array, `digest` is the lowercase SHA-256 of those bytes and `data` is the padded base64 stream. The reader limits expansion to the declared size, up to 96 MiB, rejects trailing data and checks the digest. Textures, sound, events and cameras remain separate. The immutable take name hashes the exact file bytes, including compression. Replays hash the logical draw inputs before storage. [Round-trip and damage tests](../test/stage-take.test.mjs)

### Stage take transforms

The `riffglass.stage-take/1` camera may include a `roll` in degrees from −180 inclusive to 180 exclusive. An omitted roll means zero. Each object starts with `[id, meshIndex, x, y, z, yaw, scale]`. Index 7 holds shape weights or a skeletal action when present. A ninth field stores extra turns. In a nine-field row use `null` at index 7 for an object without either channel.

A two-clip action stores an optional `blend` alongside the primary `clip` and `from`. For example, `{"clip":"cruise","from":"0","blend":{"clip":"glide","from":"1/4","duration":"3/4"}}` starts gliding at 250 ms and finishes the fade at one second. Use exactly one of `duration` (a positive rational number of seconds) or `amount` (a number from 0 to 1). During a timed fade the weight follows `t²(3 − 2t)` for normalized progress clamped to [0, 1]. During an interpolated take, explicit weights change linearly between adjacent ticks only if the mesh, both clip names and both origins match and the placement passes the movement limit.

A skeletal action looks like `{"clip":"wave","from":"9/50"}`. Its exact start in seconds is relative to game time. Resolve the named clip on the rest mesh. Later parts can use `"skin":0` to share the first part's joints and clips while retaining their own corner weights. A take window with `interpolated()` samples the held clip at the requested time, even across a loop or a switch to another clip on the next tick. A rigid rebind to another skeleton requires every recorded clip by name. A static replacement follows just the recorded transform.

An action can include `"shapes":[["smile",0.6]]` for an explicit shape override. Use one through eight distinct names on the original mesh with finite weights from −1 through 2. During interpolation, compatible successive actions interpolate those weights. Shapes driven by the action itself use the stored clip and its clock, so a fade or a loop can be sampled between ticks without storing a mesh per frame. A replacement mesh uses its own clips and drops the explicit overrides. Older readers may reject actions with `shapes`.

The [game recording test](../test/scene.test.mjs) captured over 500 distinct poses in a 720-tick game using one mesh and 132,792 bytes. A second [round trip](../test/scene-glb.test.mjs) plays two independent instances of an imported rig through Three.js after capture and animated GLB export. Its largest world-space vertex difference across 24 frames was 0.00036 mm rounded up.

| Field at index 8 | Value |
| --- | --- |
| `tumble` | Pitch and roll rates in degrees per second, each between −3600 and 3600 |
| `lean` | Pitch and roll in degrees from the sampled water slope |
| `tilt` | Unit quaternion `[x, y, z, w]` for the remaining world orientation before yaw |
| `sweep` | A [rolling sphere](collision.md#rolling-spheres) path ending on this tick, with one to 64 segments |

Each segment stores `[endFraction, x, y, z, rx, ry, rz]`. Fractions increase strictly from above zero through exactly one. Start at the preceding tick's center and `tilt`. Interpolate each center in meters and rotate about the world axis of the final three numbers by their vector length in radians. Multiply this rotation on the left. The final center and orientation must agree with this tick's pose. Both ticks need the same ID, mesh, zero yaw and `tilt`, with no other motion channels. The recorder omits a single straight segment with less than half a turn. A take may contain up to 85,000 segments, counting repeats. [Tests](../test/sphere-take.test.mjs) cover both storage modes, camera lag and playback at one eighth speed.

For a character, apply shape weights before joint transforms. Then apply spin, lean, tilt, yaw, scale and translation. The extended reader accepts old seven- and eight-field rows. Old readers may reject the extended rows. Existing takes which omitted a spin or lean need a fresh capture to show it.

### Game sound timing

Game recordings use `riffglass.game-audio/1` when all sounds play at tick boundaries. A cue inside a tick selects `riffglass.game-audio/2`, so older readers can reject unsupported timing. Both formats keep integer ticks and the same 48 kHz stereo PCM. Music layers still start on tick boundaries.

Version 2 adds an optional `fraction` to each sound cue. Its default is 1. Cues are ordered by tick, then fraction. Seconds from the beginning of the recording are `(tick − 1 + fraction) / tickRate`. Capture rounds fractions to the nearest billionth of a tick before converting to rational time. Events retain their authored order and time. `e.timeAt(e.fraction)` uses the same conversion for an authored `fraction` field. [Timing tests](../test/impact-audio.test.mjs) check the PCM and a real Web Audio schedule.

## Through Blender and back

A [test](../test/blender.test.mjs) builds three GLBs, opens each in Blender 4.2 and saves it again with Blender's default settings, then reads the result with `meshFile`. The Linux CI job installs Blender's Python module to run it.

| Sent | Comes back the same | Changes |
| --- | --- | --- |
| A model of three parts: a paint image with a normal image, a metal part, a see-through part | Bounds, triangle counts, colors, metallic and roughness values, opacity, both images, part keys | Part keys return as material names, which `meshFile` reads where a mesh has several materials. Blender's default export leaves out `extras`, so a part with no `material()` comes back with the roughness 0.8 the file named |
| A skinned sleeve with three joints and a clip | The skin, its joints, the clip by name | The clip gains translation and scale channels for every joint. A single unnamed part takes the object's name as its key |
| A ball with a named shape and a shape clip | The shape by name, the clip by name | Vertex counts differ (264 sent, 328 returned) |

The elbow's turn and the shape's weight are compared at times between the keys and agree within 0.01. Not checked: the skin weights and the shape's own points, a model edited in Blender, Blender's other export settings, and other versions of Blender.

## Damaged inputs

A file that is empty, cut short, filled with random bytes, or carrying a real header followed by random bytes is refused with one diagnostic and exit status 1. The command never reaches the unexpected-error code `RG499`.

| Input | Command | Diagnostic |
| --- | --- | --- |
| PNG, JPEG, MP4, WAV | `riffglass ingest` | `RG409` |
| TTF, OTF | `riffglass ingest-font` | `RG438` |
| WebVTT, SRT | `riffglass ingest-subtitles` | `RG439` |
| `riffglass.json`, `riffglass.lock.json` | `riffglass check` | `RG403` |
| Batch specification | `riffglass render-batch --check` | `RG403` |
| Source module | `riffglass check` | `RG100`–`RG199` |
| Take | `riffglass check <video>` | `RG403` when it is not JSON, `RG305` when a field is invalid |
| Input replay | `riffglass replay` | `RG403` when it is not JSON, `RG405` or `RG406` when a field is invalid or the run diverges |
| Save | `riffglass migrate-save` | `RG423` |
| GLB model | `riffglass check <target>` | `RG443` |
| Locale file | `riffglass check <game>` | `RG444` |

Two empty files are accepted because they are valid: an empty source module exports nothing, and an empty SRT file is a track with no cues.

The take and replay rows are also tested by changing one field at a time (removing it, repeating it, or replacing it with a wrong type or an out-of-range value). Each change is either still a valid file or is refused with the code above.

Not covered yet: package archives given to `riffglass deps`, job journals edited by hand beyond the cases in the recovery tests, and inputs larger than the documented size limits.
