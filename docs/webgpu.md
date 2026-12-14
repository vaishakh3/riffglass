# WebGPU stages

Riffglass can render a `Scene3D` to an interactive canvas or a file with WebGPU. The same scene, mesh data, camera, material graphs and animation clock work in WebGL2 and software. A game can switch renderers without restarting its simulation.

## Try it

Create the stage template and build the game.

```sh
riffglass init docking-bay --template stage
cd docking-bay
riffglass build
```

On localhost or HTTPS, open the game page with `?renderer=webgpu` appended to its URL. Browsers that allow WebGPU on local files can also run the HTML directly. Without a query parameter, the stage player uses WebGL2 and can fall back to software. No renderer loads additional scripts or assets over the network.

Inspect `document.querySelector('canvas[data-renderer]').dataset`. An active WebGPU viewport has `renderer: "webgpu"`. If the adapter is unavailable, the device is lost or the current scene needs an unsupported effect, the player keeps drawing with the existing renderer. `rendererFallback` on the fallback canvas records the reason. A supported scene can use the same live WebGPU device again. The active camera, game state, controls and sound stay with the running game.

For a shot, use Playwright Chromium or pass a Chrome executable with `--chrome`.

```sh
riffglass render KineticSignal --renderer webgpu --frame 36 --size 640x360
riffglass render KineticSignal --renderer webgpu --preset 1080p --temporal 4
```

The second command includes the film’s sound and requires FFmpeg. Studio and MCP expose the same profile to hosts started with `--allow-jobs --allow-gpu`. Batch delivery also accepts `--renderer webgpu`. Ordinary display renders still use software by default.

## Scope

| Supported in the stage renderer | Details |
| --- | --- |
| Meshes and views | Indexed instancing with three-axis transforms, perspective or orthographic cameras, bank, frustum culling, up to 4× MSAA |
| Materials | Opaque and translucent matte and metallic-roughness surfaces, emission, clear coat, tinted glass with roughness and dispersion, five image slots, independent UVs, tangents, mip levels and [typed fields](fields.md) |
| Lighting | Hemisphere with a ground color, filtered HDR and sRGB panoramas, sun, up to three reusable sun shadow maps with translucent casters and eight local lights. Four spots and two point lights may cast shadows. Four rectangular lights support glossy and diffuse reflections without shadows |
| Water | A reflected camera, moving normal layers, Snell refraction, tinted depth falloff and focused lighting below waves |
| Atmosphere | [Height-dependent mist](mist.md), sun shafts, point and spot lights, colored sky and ground, translucent blockers |
| Output | Fog and haze, exposure, HDR bloom, ACES and neutral tone mapping, captions, lens and sub-frame sampling, checkpoints, PNGs and MP4 |

A requested WebGPU stage export reports `RG408` if the adapter or a required effect is unavailable. Path tracing, layered compositing and chase frames still use the software film renderer in this profile. An entirely traced range bypasses the browser. Use software explicitly for OpenEXR.

## Reproduction

The offline renderer uses a local, empty page with external requests blocked. On Linux the default headless configuration uses Chromium’s software Vulkan implementation. Set `RIFFGLASS_GPU=1` to request hardware and check the reported device. Each browser profile records the Chrome version, adapter description, canvas format and sample count. Frame cache keys include that profile. A WebGPU MP4 gets a `.webgpu` suffix. The [Mesa software option](render-quality.md#choose-a-linux-webgl-driver) applies to WebGL2 only.

A spotlight uses one shadow view, a point light six. The depth textures are allocated in layers of 1024 × 1024 for the views actually requested. A translucent caster adds a second depth and transmission layer. Static shadow maps are retained per view. Changing a lamp's tint or strength leaves its map intact. Changing a lamp projection refreshes its own views. Moving a caster refreshes all affected maps, including when the caster is out of frame. [Sun map budgets](scenes.md) can differ per game and film clip. WebGL2, WebGPU and software test the oriented bounds of casters against each local light view and the finer sun grids. Only the whole sun grid needs every caster. A [nine-view test](../test/webgpu.test.mjs) with mixed translucent and solid geometry submitted 1,752–1,764 shadow triangles instead of 9,180 with pixel-identical output for three poses on Chromium 159 SwiftShader. This is a geometry count. Throughput also depends on buffer uploads, draws and affected pixels.

With four-sample antialiasing the lit stage resolves coverage in linear light. A single display pass fills uncovered samples from the background and encodes sRGB. A white edge over black at 25%, 50% and 75% coverage reads about 137, 188 and 225 out of 255. The renderer counts this pass in `resolvePasses` separately from geometry `draws`. Unlit scenes and single-sample scenes without bloom draw directly to the canvas.

The `resolveMode` statistic reports which targets the stage used.

- `opaque` stores the square root of one quarter of each sample’s light in `rgb10a2unorm`. Squaring and summing the four samples recovers their mean, with precision concentrated in the shadows. A single sample at four times display white already saturates that channel at 25% coverage. Color storage is 16 bytes per pixel, including coverage. No intermediate resolved image is needed.
- `linear` uses half-float color for opacity and glass. With four samples and a resolved image, the color targets total 40 bytes per pixel. The opaque picture is tone mapped before glass refracts it.
- `bloom` keeps the wider light range for the filters below.

Those figures count color attachments only and exclude the canvas, depth, auxiliary passes and any driver padding. [The precision test](../test/webgpu.test.mjs) compares opaque and half-float resolves on an emissive ramp, shadowed objects in fog and two sky images.

With `.withBloom(strength, threshold)`, the stage keeps the half-float image in exposed light until the display pass. Compute shaders select highlights in exposed linear light, filter them at five scales and combine them before tone mapping. The visible sky is filled after the highlight extraction, so a bright backdrop cannot flood a foreground silhouette.

A level mirror adds a reflected camera pass. Clear water adds a second view for submerged objects. These passes keep one half-float sample per pixel and clip on opposite sides of the surface. They share the first mirror object's level, skip other mirror objects and use the same wave curvature as the software renderer. The main view uses both layers to bend the image and glint in the sunlight. Drifting normals follow the simulation time even when frames are rendered out of order.

### Animated characters

Both WebGPU and WebGL2 skin meshes from [`object3d(...).playing(...)`](examples/arm.rg) in their vertex shaders. The browser receives each rest mesh once and uses up to four weighted joints per corner. Normals and tangents rotate with the skin. Different clip times can share a draw. Instances at the same time can share a palette. The renderer uses the transformed extents of each joint’s points for culling, including a limb that reaches into frame from outside. It updates shadow maps even for motion outside the camera view.

The packed buffer uses 48 bytes per joint, at most 3 MiB for 256 different poses with 256 joints each. The renderer uploads the range from the first changed joint through the last. The frame counters `actors`, `jointPoses`, `joints`, `jointBytes` and `geometryBytes` distinguish a moving pose from a mesh upload. Software, path tracing and mesh exports can request the actual bent triangles. A character that is itself a reflecting surface also uses CPU deformation to find the shape of the surface.

A skinned mesh with a single paint can keep the tint and material settings once per mesh. Its compact position, normal, UV, joint and weight attributes use 52 bytes per vertex with 8-bit joint indices, four float32 weights and no explicit tangents. A distant [detail level](scenes.md) can reuse the main character's motion on fewer vertices. See the [72-character comparison](benchmarks/README.md#animating-72-mantas-on-the-gpu) for frame times, first draws and picture errors.

In the [animated stage test](../test/skin-stage.test.mjs), three sleeves with two clip times took one color draw together. The floor took one more. The first six joints used 288 bytes. The next frame uploaded 240 joint bytes and zero geometry bytes. Repeating that frame required neither upload and reused the sun and spot maps. At 194 × 146 on Chromium 159 with SwiftShader, single-sample frames differed from software by at most 0.332/255 in mean RGB across interactive and offline captures. A four-weight fixture crosses WebGL's 256-joint row boundary and repeats the comparison after a buffer resize.

### Animating shapes

A character can blink, turn its head and smile in the same draw. Apply shape displacements to the rest positions, normals and tangents, then skin the result. Light and camera passes read the same vertex data. The offline renderer sends each eligible model once per page while cached, even for shuffled frames. Focus blur evaluates the same moved corners for its depth probes.

```riffglass
const petal = box(0.5m, 0.08m, 0.2m)
const opening = petal.withShape("lift", petal.rotate(0deg, 0deg, 55deg)).morphNormals()
const bud = object3d("bud", opening, point3(0m, 0.3m, 0m))
    .shaping("lift", [shapeKey(0s, 0), shapeKey(2s, 1)], "smooth")
```

Use `morphNormals()` for procedural geometry when you want to blend the lighting directions between endpoint poses. GLB assets with explicit directions and fixed texture coordinates already qualify. Automatic relighting or moving UVs, deformed mirrors, wave simulation and unusually large targets use the CPU path. This preserves the original geometry and material behavior. Negative weights expand the visibility bounds in the opposite direction.

One position, normal and tangent offset together occupy at most 48 bytes per distinct corner and target. With three or more targets, the stage can store each affected attribute as a matrix mapping four weights to one XYZ displacement. It chooses this layout only when it reduces the table size, leaving unused lanes at zero. For example, the [moon moth](examples/vesper/) has four targets with positions and normals. Its 2,191 distinct vertices take 210,336 bytes for all offsets. The ungrouped table would take 420,672 bytes.

Coincident corners can share an index only if their attributes **and** every offset agree. Before sharing, the frame budget is 262,144 corner–target pairs, or at most 12 MiB. Each distinct set of weights takes another 48 bytes. Shapes without skeletal motion skip joint indices, weights and matrix uploads. For example, a single paint with UVs and a blended normal uses 32 bytes per vertex (position, normal and UV). `jointBytes` counts the entire uploaded range, including `morphBytes` for the target tables. `morphMeshes`, `morphActors`, `morphPoses` and `morphTargets` count the resident models, instances, distinct combined poses and named shapes in the current frame.

The [mixed shadow test](../test/skin-stage.test.mjs) draws three morphing instances from two meshes alongside an animated arm and a floor. Both backends uploaded 3,456 target bytes on the first frame, zero on the next, and reused the sun and spot shadow maps when the frame repeated. [A change in one expression](../test/morph-stage.test.mjs) with the skeleton held still required one 48-byte update.

### Simulating water

The WebGPU renderer can deform horizontal sheets directly in a vertex buffer. It uploads each distinct corner once. Matching positions with different UVs, colors or normals stay separate. Gerstner waves and spreading rings use the authored time. For `.stepped()`, two grids carry the latest height and its predecessor. One compute dispatch advances the whole pool by one time step. The GPU and [software solver](../src/waves.mjs) share the time grid, the pulse schedule and the rule for a drop on a step boundary. Wakes can follow a recorded path. A splash balances the displaced volume across the pool.

Seeking restores the closest earlier GPU checkpoint, if available, and advances from there. Each sheet keeps at most 32 checkpoints using at most 8 MiB for that history. A repeated timestamp needs no new deformation. A mirror can reuse the shadow maps of everything except the surface across water updates. If those additional maps need more than 64 MiB, both views use one set in turn.

A clear, axis-aligned stepped sheet can also compute its 128 × 128 curvature grid and its highest point on the device. It sums the slope changes contributed by each overlapping quad, with no CPU readback. The focused lighting remains a curvature approximation. Rotated clear pools, clear waves with horizontal displacement, mixed geometry, more than 128 wave terms, and pools needing more than 8,192 simulation steps use the software deformation path and continue drawing on WebGPU. Floaters, collisions, replays and geometry exports still use the CPU simulation. WebGPU computes in 32-bit floats. Test the visual tolerance on the intended device, especially for long simulations and small waves far from the origin.

On Chromium 159 with SwiftShader the [vertex readback test](../test/webgpu.test.mjs) measured at most 0.065 mm difference from CPU coordinates across two pool rules and a Gerstner wave with a spreading ring. Revisited timestamps produced identical values on the same device. A 48 × 36 quad surface moved 1,813 shared vertices per update, down from 6,912 corners. In five clear-pool pictures, including one rotated fallback, full-frame mean RGB error stayed below 0.059/255.

### Glass and capture

Glass bends rays through a slab of the specified thickness. All panes sample one resolved copy of the opaque image, including its environment. With bloom the copy retains the highlights in half-float linear light. This screen-space method cannot recover a hidden object, resolve nested volumes or follow a ray beyond the screen. Use [path tracing](path-tracing.md#glass-and-refraction) for those shots.

During capture, the renderer resolves into its own RGBA texture and copies padded rows to a mapped buffer before exposing the pixels to the shutter and caption compositor. The game presents straight to the browser canvas. A comparison must include the cost of readback on both sides or on neither.

```sh
RIFFGLASS_CHROME=/path/to/chrome RIFFGLASS_WEBGPU_TEST=1 node --test test/webgpu.test.mjs test/skin-stage.test.mjs
```

The [conformance tests](../test/webgpu.test.mjs) compare complete frames, check shadow invalidation and resource reuse, damage and recover a frame, and destroy a running player's device. On Chromium 159 with SwiftShader, six single-sample pictures had mean absolute RGB differences of 0.014–0.279 on the 0–255 scale against software. A five-map 4× MSAA picture measured 0.645 against single-sample software. The four-sample shutter with a four-point lens and 2× spatial sampling measured 0.119. In the [glass tests](../test/glass.test.mjs), eight views including a mirrored floor measured at most 0.23 at pixel centers and 1.26 with 4× MSAA against software at matching sample positions. See the [courtyard comparison](benchmarks/README.md#webgpu-courtyard) for completed-frame timings against Three.js. These are software-adapter picture tests. Hardware timing and browser coverage require separate runs.
