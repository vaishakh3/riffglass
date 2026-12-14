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
| Lighting | Hemisphere with a ground color, filtered HDR and sRGB panoramas, sun, up to three reusable sun shadow maps with translucent casters and eight local lights. Four spots and two point lights may cast shadows |
| Water | A reflected camera, moving normal layers, Snell refraction, tinted depth falloff and focused lighting below waves |
| Output | Fog and haze, exposure, HDR bloom, ACES and neutral tone mapping, captions, lens and sub-frame sampling, checkpoints, PNGs and MP4 |

A requested WebGPU stage export reports `RG408` if the adapter or a required effect is unavailable. Path tracing, layered compositing and chase frames still use the software film renderer in this profile. An entirely traced range bypasses the browser. Use software explicitly for OpenEXR.

## Reproduction

The offline renderer uses a local, empty page with external requests blocked. On Linux the default headless configuration uses Chromium’s software Vulkan implementation. Set `RIFFGLASS_GPU=1` to request hardware and check the reported device. Each browser profile records the Chrome version, adapter description, canvas format and sample count. Frame cache keys include that profile. A WebGPU MP4 gets a `.webgpu` suffix.

A spotlight uses one shadow view, a point light six. The depth textures are allocated in layers of 1024 × 1024 for the views actually requested. A translucent caster adds a second depth and transmission layer. Static shadow maps are retained per view. Changing a lamp's tint or strength leaves its map intact. Changing a lamp projection refreshes its own views. Moving a caster refreshes all affected maps, including when the caster is out of frame.

With `.withBloom(strength, threshold)`, the stage first draws to a half-float target. Compute shaders select highlights in exposed linear light, filter them at five scales and combine them before tone mapping. The visible sky is filled after the highlight extraction, so a bright backdrop cannot flood a foreground silhouette.

A level mirror adds a reflected camera pass. Clear water adds a second view for submerged objects. These passes keep one half-float sample per pixel and clip on opposite sides of the surface. They share the first mirror object's level, skip other mirror objects and use the same wave curvature as the software renderer. The main view uses both layers to bend the image and glint in the sunlight. Drifting normals follow the simulation time even when frames are rendered out of order.

Glass bends rays through a slab of the specified thickness. All panes sample one resolved copy of the opaque image, including its environment. With bloom the copy retains the highlights in half-float linear light. This screen-space method cannot recover a hidden object, resolve nested volumes or follow a ray beyond the screen. Use [path tracing](path-tracing.md#glass-and-refraction) for those shots.

During capture, the renderer resolves into its own RGBA texture and copies padded rows to a mapped buffer before exposing the pixels to the shutter and caption compositor. The game presents straight to the browser canvas. A comparison must include the cost of readback on both sides or on neither.

```sh
RIFFGLASS_CHROME=/path/to/chrome RIFFGLASS_WEBGPU_TEST=1 node --test test/webgpu.test.mjs
```

The [conformance tests](../test/webgpu.test.mjs) compare complete frames, check shadow invalidation and resource reuse, damage and recover a frame, and destroy a running player's device. On Chromium 159 with SwiftShader, six single-sample pictures had mean absolute RGB differences of 0.014–0.279 on the 0–255 scale against software. A five-map 4× MSAA picture measured 0.645 against single-sample software. The four-sample shutter with a four-point lens and 2× spatial sampling measured 0.119. In the [glass tests](../test/glass.test.mjs), eight views including a mirrored floor measured at most 0.23 at pixel centers and 1.26 with 4× MSAA against software at matching sample positions. See the [courtyard comparison](benchmarks/README.md#webgpu-courtyard) for completed-frame timings against Three.js. These are software-adapter picture tests. Hardware timing and browser coverage require separate runs.
