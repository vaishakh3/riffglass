# JavaScript interface

Tools built on Riffglass, such as an exporter to another format, a build script or a check in CI, use the package's one supported module:

```js
import { openProject, checkSource, formatSource, version } from 'riffglass';

const project = openProject('path/to/project');
project.targets();              // [{ name: 'CreekCrossing', kind: 'model', path: 'assets/creek-crossing.glb' }, ...]
const mesh = project.mesh('CreekCrossing');
project.build('CreekCrossing'); // writes build/assets/creek-crossing.glb, as `riffglass build` does
```

- `openProject(folder)` reads and checks the project. A source error is thrown as a `Diagnostic` with `code`, `message`, `location` and `notes`.
- `mesh(name)` returns a model target's finished triangles: `positions` and `normals` (and `uvs` where the model has images) as `Float32Array`, in meters with +y up, `bounds`, and `groups`, one per surface, each with its sRGB `color`, `part` key, `metallic`, `roughness`, optional `clearcoat` and `clearcoatRoughness`, optional `glass` with the six [glass parameters](path-tracing.md#glass-and-refraction) in meters and sRGB hex, `emissive` (sRGB hex), optional `emissiveStrength`, `plain` (no `material()` in the source), `opacity` and triangle `indices`. These are the triangles the GLB export writes.
- A textured mesh group includes `maps` with any of `texture`, `normalMap`, `surfaceMap`, `glowMap`, `shadeMap`. An image has `id`, `width`, `height` and `pixels` as a top-down RGBA8 `Uint8Array`. Color and emission use sRGB. Data maps are linear. Groups in the same mesh share images by ID. Changing these copies leaves future exports alone. `soft` selects filtered sampling. `repeat` selects wrapping and the scale is already in `uvs`. A normal map also has `normalScale` and `normalRepeat` on the group. `placements` describes per-slot UV sets, transforms and wrapping. A mesh with [field materials](fields.md) includes a `surfaceBake` report and its exported textures.
- `film(name)` returns a film target's `frames`, `fps` and `seconds`, and draws any frame with the software renderer: `frame(index, width, height)` gives straight RGBA pixels, rows from the top, and `framePng(...)` the same picture as PNG bytes. These are the pictures the MCP and Studio previews show. There is no WebGL renderer here.
- `film(name).frameGlb(index, width = 640, height = 360)` and `game(name).start().frameGlb(width = 640, height = 360)` return an [editable GLB scene](formats.md#editable-scenes) as bytes. Step the game before exporting to select a later pose. The size sets the aspect ratio.
- `film(name).animationGlb(first = 0, last = frames, width = 640, height = 360)` returns [animated GLB bytes](formats.md#animated-scenes) for one 3D clip. The frame range includes `first` and excludes `last`.
- `film(name).frameExr(index, width, height, { passes, spatial, temporal, shutter })` returns scene-linear [OpenEXR bytes](path-tracing.md#linear-openexr-plates) from one traced 3D shot. The fourth argument is optional. Set `passes: true` for normals, albedo, depth and Cryptomatte. The sample grid can contain up to nine million pixels.
- `game(name).start()` plays a grid or stage game without a browser, with the same rules a capture uses: `step(keys)` advances one tick with keys from `up`, `down`, `left`, `right`, `action` held, and returns `tick`, a copy of `state`, the tick's `events`, the `hud` items and a grid game's `tiles`. `framePng(width, height)` draws a stage game's view, without its HUD. Use it to test a game's rules from your own test runner.
- `film(name).sound(sampleRate = 48000)` returns the film's whole mix as `left` and `right` `Float32Array`s from -1 to 1, the samples the WAV delivery holds.
- `film(name).deliver(options)` writes the film into the project's `build` folder as `riffglass render` does and returns its paths: an MP4 and WAV (FFmpeg required), or with `audioOnly: true` the sound alone. Other options: `size`, `portrait`, `shot`, `loudness`, `stems`.
- `checkSource(text)` checks one module without a project folder and returns the first error as plain data, or an empty list. It cannot read other modules.
- `formatSource(text)` returns the text as `riffglass format` writes it.

Types are in `src/api.d.ts`. [`docs/examples/tools/to-obj.mjs`](examples/tools/to-obj.mjs) is a complete exporter to Wavefront OBJ in 40 lines; a test runs it and reads the file back.

Only what `riffglass` exports is supported, and it follows the package version. Importing any other file of the package is refused by Node.js.

Not offered yet: WebGL film delivery, a single frame or frame range written to disk, rally games, a game's sound, saves and browser page, Studio panels, and hooks that run inside a build. A tool runs your own code with your own permissions; it is not sandboxed the way `.rg` source is.
