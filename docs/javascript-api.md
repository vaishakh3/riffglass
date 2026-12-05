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
- `mesh(name)` returns a model target's finished triangles: `positions` and `normals` (and `uvs` where the model has images) as `Float32Array`, in meters with +y up, `bounds`, and `groups`, one per surface, each with its sRGB `color`, `part` key, `metallic`, `roughness`, `emissive` (sRGB hex), `plain` (no `material()` in the source), `opacity` and triangle `indices`. These are the triangles the GLB export writes.
- `film(name)` returns a film target's `frames`, `fps` and `seconds`, and draws any frame with the software renderer: `frame(index, width, height)` gives straight RGBA pixels, rows from the top, and `framePng(...)` the same picture as PNG bytes. These are the pictures the MCP and Studio previews show. There is no sound, and no WebGL renderer here.
- `checkSource(text)` checks one module without a project folder and returns the first error as plain data, or an empty list. It cannot read other modules.
- `formatSource(text)` returns the text as `riffglass format` writes it.

Types are in `src/api.d.ts`. [`docs/examples/tools/to-obj.mjs`](examples/tools/to-obj.mjs) is a complete exporter to Wavefront OBJ in 40 lines; a test runs it and reads the file back.

Only what `riffglass` exports is supported, and it follows the package version. Importing any other file of the package is refused by Node.js.

Not offered yet: film sound and encoded delivery, games, Studio panels, and hooks that run inside a build. A tool runs your own code with your own permissions; it is not sandboxed the way `.rg` source is.
