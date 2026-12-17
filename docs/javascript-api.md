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
- [`inspect(name, options)`](inspection.md) returns a PNG contact sheet and measurements for a model or video. Try `project.inspect('CreekCrossing', { views: ['front', 'quarter', 'back'] })`. For a [named mesh part](inspection.md#check-a-named-part), add `part: 'deck'` and read `report.tiles[i].subject` for visibility and blockers. The call works in memory without writing files.
- `mesh(name)` returns a model target's finished triangles: `positions` and `normals` (and `uvs` for mapped or brushed surfaces) as `Float32Array`, in meters with +y up, `bounds`, and `groups`, one per surface, each with its sRGB `color`, `part` key, `metallic`, `roughness`, optional `doubleSided` (default false), optional `clearcoat` and `clearcoatRoughness`, optional `anisotropy` with `strength` in [0, 1] and `rotation` in radians, optional `iridescence` with numeric `thicknessNm`, `ior` and `amount`, optional `glass` with the six [glass parameters](path-tracing.md#glass-and-refraction) in meters and sRGB hex, `emissive` (sRGB hex), optional `emissiveStrength`, `plain` (no `material()` in the source), `opacity` and triangle `indices`. These are the triangles the GLB export writes.
- A [compact GLB](formats.md#compact-glb-files) stores quantized attributes in the file. `mesh(name)` returns the geometry before that step. See `asset.quantization` in the exported model manifest for actual precision.
- For [vertex paint](fields.md#vertex-colors), `mesh.colors` holds four normalized unsigned shorts per position in a `Uint16Array`. Divide each channel by 65,535 to get its linear value. Multiply the group's linear base color by the interpolated RGB. The fourth channel is 65,535. In Three.js, use `geometry.setAttribute('color', new THREE.BufferAttribute(mesh.colors, 4, true))` and enable `material.vertexColors`. Meshes without vertex paint omit this array.
- A textured mesh group includes `maps` with any of `texture`, `normalMap`, `surfaceMap`, `glowMap`, `shadeMap`. An image has `id`, `width`, `height` and `pixels` as a top-down RGBA8 `Uint8Array`. Color and emission use sRGB. Data maps are linear. Groups in the same mesh share images by ID. Changing these copies leaves future exports alone. `soft` selects filtered sampling. `repeat` selects wrapping and the scale is already in `uvs`. A normal map also has `normalScale` and `normalRepeat` on the group. `placements` describes per-slot UV sets, transforms and wrapping. A mesh with [field materials](fields.md) includes a `surfaceBake` report and its exported textures.
- `film(name)` returns a film target's `frames`, `fps` and `seconds`. The software renderer gives you straight RGBA pixels in top-to-bottom rows with `frame(index, width, height)` and PNG bytes with `framePng(...)`. Both default to a single instant. Pass `{ spatial: 2, temporal: 4, shutter: 108 }` as the fourth argument to match a sampled delivery. A [shutter on the clip](render-quality.md#shutter-angle-by-shot) takes precedence over the fallback angle when `temporal` exceeds one.
- `film(name).framing({ subject: 'guide', shot: 'passage', clearance: 0.25, stride: 1 })` returns a [framing report](render-quality.md#check-the-framing). Pass `margin: 0.05` with a subject for a five percent inset and projected `subject.extent` bounds. Use `margin: 0` to flag any crop. Supply `part` for a [named part of the subject](#check-lettering-in-a-shot) in framing or film inspection. Select one of `frame`, `shot` or `range: [first, last]` (end excluded). Supply `size`, `portrait` or `preset` as in `deliver`. Inspect `flagged` or filter `samples` by object, depth and visibility.
- `film(name).frameGlb(index, width = 640, height = 360)` and `game(name).start().frameGlb(width = 640, height = 360)` return an [editable GLB scene](formats.md#editable-scenes) as bytes. Step the game before exporting to select a later pose. The size sets the aspect ratio. Supply `{ instancing: true }` after the height for [hardware instancing](formats.md#gpu-instances-in-a-frozen-scene). For example, `film.frameGlb(29, 1280, 720, { instancing: true })` returns the grouped frame.
- `film(name).animationGlb(first = 0, last = frames, width = 640, height = 360)` returns [animated GLB bytes](formats.md#animated-scenes) for one 3D clip. The frame range includes `first` and excludes `last`.
- `film(name).animationGlb({ range: [12, 36], subdivisions: 4 })` adds keys between displayed poses. The fields `range`, `width`, `height`, `subdivisions`, `motionKeys` and `loop` are optional. The default of 1 matches positional calls. Choose 1–8 subdivisions. By default the last frame holds its pose.
- `film(name).animationGlb({ motionKeys: true })` adds authored node pose, joint and linear shape keys between displayed poses. Use this to keep a blink or lip closure that starts or ends between frames. The last frame still holds. The writer samples all channels at the extra times and records the count in `scene.extras.riffglass.animation.addedKeys`. Viewers interpolate between samples, so compound turns can still differ slightly.
- Use `motionKeys` with an authored 3D shot, linear shape tracks and unblended, non-looping source clips. Takes and imported joint tracks require regular sampling. You can combine the option with `subdivisions`. The writer checks up to 65,536 source keys, adds at most 4,096 samples and keeps the total within the cost of eight subdivisions and the 64 MiB channel budget.
- `film(name).animationGlb({ loop: true, subdivisions: 4 })` samples the final frame and closes on the opening pose. Choose [a repeating shot](formats.md#repeating-a-3d-shot) with at least two complete frames and matching motion across the seam. The viewer controls repeat playback.
- `film(name).frameExr(index, width, height, { passes, spatial, temporal, shutter })` returns scene-linear [OpenEXR bytes](path-tracing.md#linear-openexr-plates) from one traced 3D shot. The fourth argument is optional. Set `passes: true` for normals, albedo, depth and Cryptomatte. The sample grid can contain up to nine million pixels.
- `game(name).start()` plays a grid or stage game without a browser, with the same rules a capture uses: `step(keys)` advances one tick with keys from `up`, `down`, `left`, `right`, `action` held, and returns `tick`, a copy of `state`, the tick's `events`, the `hud` items and a grid game's `tiles`. `framePng(width, height)` draws a stage game's view, without its HUD. Use it to test a game's rules from your own test runner.
- `run.step(["action"], [-0.35, 0.8])` adds partial stick movement for one tick. The optional second argument is `[right, up]` in the range −1 to 1. The game rounds to the nearest thousandth. Digital directions override the respective axis. A nonzero axis without a digital override sets the corresponding direction flag.
- `run.step([], undefined, { x: 0.5, y: 0.25, phase: "press" })` taps halfway across the picture and a quarter of the way down. The optional third argument is a `GamePointer`. Use `"hold"` on the following ticks to drag, `"hover"` to move without pressing and omit it to stop pointing. See [pointer input](language.md#pointer-input).
- `film(name).sound(sampleRate = 48000)` returns the film's whole mix as `left` and `right` `Float32Array`s from -1 to 1, the samples the WAV delivery holds.
- `film(name).estimate(options)` checks [render budgets](render-quality.md#set-a-render-budget) without writing files. It returns the exact selected duration and a `usage` object. Estimates and in-memory frames share the inputs loaded by `film(name)`. Delivery with `deliver` or `deliverBrowser` reads assets again and checks its own budget. Reopen the project and film after edits to keep previews and delivery in sync. Try `{ range: [12, 18], budget: { frames: 6 } }` with `estimate`, then the same settings with `deliver` or `deliverBrowser`. A single `frame` returns a PNG path in `output`. A half-open `range` returns a PNG directory in `sequence`. With `audioOnly: true`, `deliver` writes the matching WAV instead.
- `film(name).deliver(options)` renders in software and returns the paths of the MP4 and WAV. Use `audioOnly: true` for just the mix or `pngOnly: true` for a PNG sequence and WAV. Options include `size` or `preset`, `portrait`, `shot`, `spatial`, `temporal`, `shutter`, `loudness` and `stems`.
- `await film(name).deliverBrowser(options)` accepts the same picture and mix controls, a `renderer` of `"webgl"` (default) or `"webgpu"` and an optional `chrome` executable path. Fully traced shots stay in software. Both film methods use the [CLI sampling rules](render-quality.md) and save checksummed frames.
- `await verifyFilm(directory, manifest, options)` checks an MP4 and its siblings without reading the source. Set `compare: true` to measure picture loss and pass an optional `signal` from an AbortController. See [decoded verification](render-quality.md#check-the-finished-movie).
- `checkSource(text)` checks one module without a project folder and returns the first error as plain data, or an empty list. It cannot read other modules. Diagnostics can include a [structured context](specification.md#diagnostics). For example, `checkSource('const k = poseKey(0s, 60deg)')[0].context` identifies parameter `at`, type `Point3` and supplied type `Angle`.
- `formatSource(text)` returns the text as `riffglass format` writes it.

Types are in `src/api.d.ts`. [`docs/examples/tools/to-obj.mjs`](examples/tools/to-obj.mjs) is a complete exporter to Wavefront OBJ in 40 lines; a test runs it and reads the file back.

Only what `riffglass` exports is supported, and it follows the package version. Importing any other file of the package is refused by Node.js.

The interface still omits rally games, a game's sound, saves and browser page, Studio panels and hooks that run inside a build. A tool runs your own code with your own permissions, outside the sandbox for `.rg` source.

## Check lettering in a shot

Give each 3D text mesh a stable part key before merging it into its prop. For example, use `title.namedPart("face/letters")` on an object named `post`. Check a push-in and a closing reveal over their own windows. This example requires the letters to clear the edges by 2%, cover at least 24 pixels vertically and be visible on every sampled ray. The height is a production choice for this example.

```js
const film = project.film('Film');
for (const requirement of [
  { subject: 'post', part: 'face/letters', shot: 'push' },
  { subject: 'slate', part: 'credits', range: [96, 120] }
]) {
  const report = film.framing({ ...requirement, size: '1920x1080', margin: 0.02, clearance: 0 });
  for (const { frame, flags, subject } of report.samples) {
    const rect = subject?.extent?.rect;
    const height = rect && (rect[3] - rect[1]) * report.height;
    if (flags.length || subject?.visibility !== 1 || !rect || height < 24) {
      console.warn(frame, requirement.part, flags, height, subject?.blockers);
      process.exitCode = 1;
    }
  }
}
```

The second check starts on frame 96 and ends on 119. An earlier hidden slate is fine. `missing` means the object is absent and `missing-part` means it lacks the exact key. The [framing flags](render-quality.md#check-the-framing) distinguish obstruction from too few hits to judge. The height measures the full projected rectangle including all letters in the part. Inspect the flagged frames at delivery size for individual glyphs, contrast and readability. This checks mesh lettering on the base track. A screen caption or overlay needs a rendered review.

## Propose one control change

Start with `riffglass init bridges --template asset`. The two bridge exports share one deck color. Changing the span of the creek bridge affects only that bridge.

```js
import { openProject } from 'riffglass';

const project = openProject('bridges');
const target = 'CreekCrossing';
for (const control of project.controls(target)) {
  console.log(control.id, control.label, control.value, control.unit);
}
const edit = project.proposeControl(target, 'Set deck finish to #233748');
if (edit.status === 'proposed') {
  console.log(edit.before, '→', edit.after, edit.affectedTargets);
  // "#4da98d" → "#233748" [ 'CreekCrossing', 'CanalCrossing' ]
} else {
  console.log(edit.reason, edit.candidates);
}
```

Both methods use the checked source at `openProject` time. They do no rendering or writing. Reopen after editing. Each control includes its location, module `path` and `sha256`. Look for `readOnly` on locked imports. Authors can add [aliases, presets and a color format](language.md#author-inspector-controls).

Give a short, direct instruction in English. Use a control's label, alias, source name or module-qualified ID. The local parser accepts one absolute value. It uses no model or API key.

| Request | Result |
| --- | --- |
| `Set creek span to 625cm` | Proposes `6.25m` in the source unit. |
| `Creek posts per side: 7` | Proposes the integer `7`. |
| `Set deck finish to #233748, leave CanalCrossing unchanged` | Declines because the deck finish is shared. |
| `Make it a little darker` | Declines because both the control and the value are ambiguous. |

In your own projects, try `Turn shadows off`, `Set title to "Sea and Sky"` or `Use Jade for pot color` when the author exposes those names. Quote literal text to preserve capitalization and spaces. Numeric quantities need units. Lengths accept m, cm or mm, time accepts s or ms, angles accept deg or ° and pixels accept px. A Float bounded by 0 and 1 also accepts percentages. Colors use six hex digits after `#` or a supplied preset. Unknown, unchanged, ambiguous or out-of-range requests can yield `declined`. Empty input or more than 512 UTF-16 code units raises `RG429`.

The editor checks the source for `Change title from "Here" to "There"`. If the value has moved on, the proposal is declined. You can also say `Set title to "Tea". Actually, use "Coffee".` A correction can change the value of one named control. Give a separate instruction for a second control.

A preservation condition can include a value, as in `Keep creek width at 2m and set creek span to 625cm`. Riffglass checks the current literal. If the width differs or the control is ambiguous the proposal is declined. An excluded alternative such as `Set creek span to 6m, not 7m` must be a distinct value for that control. If a preset also names an export, say `the Summer preset`. Shorthand such as `leave width alone` can still be ambiguous. Prefer the complete label.

You can put the subject first (`For the lamp enamel, try #b04820`) or lead with a named preset (`Use Ocean for the finish on the body`). These work when the project exposes those controls. Short color names require a unique object. A separate `Frame width` means you need to name `Frame color` in full. A project can expose a `Duration` control of type `Time` for requests like `Can the film run for 6s?`

Put an exclusive scope first, as in `Only in CreekCrossing, set creek width to 230cm`. The same request for a shared deck finish will be declined. Use `to` before a signed absolute value. The parser declines bare `+2mm`, `-2mm` and `−2mm` because each could mean a relative movement. The parser also checks dimension words like `wide` against the named property.

When two names overlap, give a complete label and separate the value with `to`. A missing value after `Change background color` can otherwise resemble selecting the `Color` preset for `Background`. Spell out each switch state, as in `keep date off and status on`. The editor declines if splitting a list at `and` could hide a control or export. Use the source ID or the exact export name to disambiguate it.

You can ask to preserve a named control or a separate export, for example `Leave CanalCrossing unchanged, but set creek span to 625cm`. The editor uses declared dependencies and compares current control values. It cannot infer that an arbitrary description of a visible object refers to a particular control. A shared setting can still change several outputs. [See which directions were understood](benchmarks/authoring/directions/).

A proposal is a candidate edit. Inspect its source fragment and picture before saving. `offset` is a zero-based UTF-16 index into the original file. `before` and `after` include any quotes or units. `expectedSha256` identifies that module, and `revision` binds the target, control and value to the manifest and all loaded source modules. `affectedTargets` follows source dependencies, including unused branches and frame-rate expressions. It cannot tell whether a change is visible, respects every preservation instruction or even renders successfully. Use a checked preview for that.

### Preview before saving

Use `previewControl` with the same request or selection as `proposeControl`. It evaluates the edit in memory. A refusal has the same shape as the proposal and does no rendering. By default an accepted edit adds a single [inspection](inspection.md) of the proposed model or film.

```js
const draft = project.previewControl('CreekCrossing', 'Set deck finish to #233748', {
  compare: true, size: '200x160', views: ['front', 'quarter', 'high', 'back']
});
if (draft.status === 'proposed' && draft.comparison) {
  const { saved, changedPixels } = draft.comparison;
  console.log(draft.affectedTargets);
  // [ 'CreekCrossing', 'CanalCrossing' ]
  console.log(changedPixels);
  // [ 964, 3788, 5288, 964 ]
  // Display saved.png and draft.inspection.png side by side.
}
```

`compare: true` adds the saved sheet at the same angles or absolute frame numbers. For automatic selection the draft picks the frames. If the saved timeline or named shot does not include a requested frame, RG405 asks for a valid range. Choose explicit frames in both cuts or preview the draft alone. Changing the frame rate can put the same frame number at a different time.

When comparing several edits to a mesh, keep the same open project, tile size and view order. The SDK can [reuse the saved sheet](benchmarks/preview-control/#keeping-one-saved-sheet) while still checking the inputs and drawing the new draft. It keeps one eligible sheet per project, with a 2 MiB limit on stored pixels, PNG, report and key together. Requesting part visibility or contacts, comparing films or passing custom array methods bypasses reuse. Reopen the project after a save.

`changedPixels` counts each picture pixel whose RGBA differs, once per pixel. Labels, warnings and unused tiles are excluded. Check the reports too. A fitted view can hide a change of scale, a rear detail can be invisible from the front, and two different programs can render the same images. An affected export needs its own review.

The SDK reuses the checked program for the saved sheet and evaluates its assets afresh. Both programs must fit 512 modules and 4 MiB of source when comparing. Preview checks the loaded modules, manifest, lock and loaded package archives against the project you opened. It also checks the assets read for either sheet before returning. Reopen and repeat after RG411. The SDK does no saving and takes no write lock. For a checked write, use the [MCP edit workflow](mcp.md#local-source-edits).

### Give an agent the available controls

Use the sheet when the agent needs to discover names, units or presets. Keep the revision and preservation rules in your app. Give the agent the user’s request and the remaining sheet as data. Ask for one JSON pair `[id, value]` or `null` if the request is ambiguous, relative or needs multiple changes.

```js
const { sheetRevision, ...sheet } = project.controlSheet('CreekCrossing');
console.log(JSON.stringify(sheet));

// Example answer for a span of 6.25 metres
const selection = JSON.parse('["main.rg#creekSpan",6.25]');
const result = openProject('bridges').proposeControl(sheet.target, {
  sheetRevision, selection, preserveTargets: ['CanalCrossing']
});
if (result.status === 'proposed') {
  console.log(result.before, result.after, result.affectedTargets);
} else {
  console.log(result.reason);
}
```

Each row gives the **full ID, type and current value**, followed by optional settings. Labels and aliases are for discovery. Select by full ID. Send numbers in the row’s `unit`, inside its inclusive `range`. The displayed `step` guides interactive adjustments. Choose the value from each `[label, value]` preset. Other strings stay literal. A declared hex format or current six-digit hex color requires `#RRGGBB`. The `also` list names other exports using that control.

The app can protect exact export names with `preserveTargets`. Unknown or affected exports, unknown IDs, read-only controls, unchanged values and invalid literals yield `declined`. Malformed input raises `RG429`. Reopen before proposing to catch changed sources, aliases and consumers with `RG411`. Refresh the sheet and review the request again. A valid tuple can still misunderstand the user. Check the patch and preview before applying.

For Campaign’s nine controls, the sheet costs 513 tokens including its revision, versus 1,372 for `controls()` using o200k_base. These counts cover one compact JSON serialization and exclude prompts and previews. For a known ID, a [filtered MCP lookup](mcp.md#find-a-control-without-reading-the-entire-target) can be smaller. See the [five-project measurements](benchmarks/README.md#finding-the-right-control) or [compare payload sizes](../benchmarks/control-sheet.mjs) with `node benchmarks/control-sheet.mjs`. Add `--tokens DIR` for token counts with `js-tiktoken@1.0.21` installed in that directory.

### Edit one named part with a measurement

A designer asks for a **120 mm dial**. The project stores a radius in metres. A part sheet lets you refer to the dial and give its diameter directly, without looking up the control name or calculating the conversion.

Use the [tabletop synth](https://github.com/vaishakh3/riffglass/blob/main/benchmarks/authoring/literal/synth.rg) as `main.rg` in a new asset project.

```js
import { openProject } from 'riffglass';

const project = openProject('synth');
const { sheetRevision, rows } = project.partSheet('Model');
console.log(rows.find(([name, field]) => name === 'dial_right' && field === 'radius'));
// ['dial_right', 'radius', 0.09, [0.05, 0.13], ['Film']]

const request = { sheetRevision, part: ['dial_right', 'diameter', '120mm'] };
const result = project.previewControl('Model', request, {
  compare: true, views: ['front', 'quarter'], size: '160x96'
});
if (result.status === 'proposed') {
  console.log(result.before, result.after, result.comparison.changedPixels);
  // 0.09m 0.06m and the number of changed pixels per view
}
```

| To change | Send as `part` | Result on the original synth |
| --- | --- | --- |
| Absolute position | `["dial_right","z","+0.21m"]` | Set Z to 0.21 m |
| Relative position | `["dial_left","z","by","-9 cm"]` | 0.14 m → 0.05 m |
| Diameter | `["dial_right","diameter","by","-60mm"]` | Radius 0.09 m → 0.06 m |
| Swatch | `["pad_left","color","#ff6552"]` | Repaint the left pad |
| Decline | `null` | No proposed edit |

Each row gives **part, field, value, range and other affected exports**. For length fields use short decimal strings in `m`, `cm` or `mm`, up to 64 characters. Use `by` and an explicit sign for a relative change. The SDK computes the result in decimal and declines it if the numeric literal would lose digits. A radius row also accepts diameter. Dimensions must remain positive. Bounds refer to the stored field. A bevel can impose a tighter limit than the authored range, so check the preview. Colors take one absolute `#rrggbb` value.

Rows require a uniquely named primitive in this mesh export. The control must be local and used directly in one field. Other exports can reuse the same primitive under different names. Check `also` and use `preserveTargets` to protect them. A box exposes controlled width, height and depth. Spheres, cylinders and cones can expose radius, and cylinders and cones also expose height. Look for `x`, `y` and `z` on `.at` and `color` on `.paint`. These are authored dimensions and coordinates before any scene placement. A repeated use, expression or ambiguous key can hide a field. A single unsupported construction, such as a rotated sibling, returns an empty sheet for the whole assembly. Use [the full list](#give-an-agent-the-available-controls) for those projects.

Keep the part sheet revision in the host. It differs from the ID sheet revision. The same `preserveTargets`, preview and stale-input checks apply. Inspect the picture and actual patch before saving. A valid choice can still address the wrong part.

### See which fields affect a protected export

If the right grille is also sold separately, protect that export before choosing a field. In the [stereo example](#change-all-matching-parts-in-one-preview), the right grille shares its colour with `Orrin`. You can still repaint the left grille.

```js
import { openProject } from 'riffglass';

const project = openProject('stereo');
const { rows, sheetRevision, preserveTargets } =
  project.partSheet('FieldStereo', { preserveTargets: ['Orrin'] });
console.log(rows.filter(row => row[1] === 'color'));
// ['calvo', 'color', '#19344c', null, true]    right, locked
// ['zefin', 'color', '#19344c', null, false]   left, available
const draft = project.previewControl('FieldStereo', {
  sheetRevision, preserveTargets, part: ['zefin', 'color', '#ae365e']
});
```

Use `riffglass check FieldStereo --sheet parts --preserve Orrin --json` in the project folder. Repeat `--preserve` for up to 32 distinct export names. This also works with `--sheet spatial`. Unknown names fail with `RG429`.

The last column changes from `also` to `locked`. A true value means at least one protected export depends on the field, including through a dormant branch. A false value still requires the usual measurement, range and preview checks. For the full consumer lists, omit `preserveTargets`.

Keep both `sheetRevision` and `preserveTargets` in the host. Send them together on a proposal or preview, including a set edit. Dropping or changing the protected names invalidates that review with `RG411`. Reordering them is fine. The protection is scoped to this request. It does not lock files on disk.

### Change all matching parts in one preview

To repaint **both** grilles on the [published stereo](release/agent-proof/space/), use the `FieldStereo` model’s `source` from [bundle.json](release/agent-proof/space/bundle.json) as `main.rg` in a new asset project named `stereo`. Have the designer confirm the current shape, paint, count and intended change.

```js
import { openProject } from 'riffglass';

const stereo = openProject('stereo');
const { sheetRevision } = stereo.partSheet('FieldStereo');
const draft = stereo.previewPartSet('FieldStereo', {
  sheetRevision, shape: 'box', paint: '#19344c', count: 2,
  change: ['color', '#8743c5'],
}, { compare: true, views: ['front', 'quarter'], size: '256x200' });

if (draft.status === 'proposed') {
  console.log(draft.edits.map(edit => edit.part)); // ['zefin', 'calvo']
  console.log(draft.affectedTargets); // ['FieldStereo', 'Orrin']
  console.log(draft.comparison.changedPixels); // [8432, 4131]
  // Display draft.comparison.saved.png and draft.inspection.png together.
} else {
  console.log(draft.reason);
}
```

`previewPartSet` matches **every** [spatial row](#find-a-part-by-position) with that shape and current paint, including fixed pieces. Use a six-digit hex color or `null` for no explicit paint. Supply an exact count from 2 to 8. Each match must expose its own editable field in the same local module. A different count, missing field, unchanged value, invalid measurement or lock on any member declines the whole set. Here `preserveTargets: ['Orrin']` would protect the right grille. Malformed requests raise `RG429`. For `RG411`, reopen the project and review the current sheet.

Use [the same measurements](#edit-one-named-part-with-a-measurement) as for one part. For example, `change: ['width', 'by', '+5cm']` adds 5 cm to **each** saved width. The edits report stored fields, so a diameter change reports radii in metres. The one-part API still requires a unique match for `requirePart`.

This SDK preview writes no files. Inspect the pictures and every affected export. To review a [local MCP patch](mcp.md#local-source-edits), use one `replace` with `also` for the remaining edits. Each `declaration` must contain the corresponding `before` fragment exactly once. Use it as `find` and `after` as `text`. Keep the original `path` and `expectedSha256`. The patch tool checks the file revision. It cannot recheck the set or export locks. If any input changed, repeat the SDK preview before saving.

### Move a named part

In [the train](https://github.com/vaishakh3/riffglass/blob/main/docs/release/agent-proof/spatial/assets/recheck-t4a.rg), the lamp sits behind the wagon. Move the wagon to the engine’s right and the lamp follows. Keep them connected by changing just `"back"` to `"right"` in the wagon’s `.place(...)` call.

```js
const { sheetRevision, parts } = project.placementSheet('Model');
console.table(parts);
const preview = project.previewPlacement('Model', {
  sheetRevision, move: 'Could the wagon go to the right of the engine?',
}, { compare: true, views: ['front', 'quarter', 'right', 'back'] });
if (preview.status === 'proposed') {
  console.log(preview.child, preview.support, preview.side);
  console.log(preview.followers, preview.affectedTargets, preview.audit.moved);
  console.log(preview.comparison.changedPixels, preview.edits);
} else {
  console.log(preview.reason, preview.audit?.risk);
}
```

Check that the question resolves to `{ child: 'wagon', support: 'engine', side: 'right' }`. You can supply those three fields in place of `move`. Both forms require the current `sheetRevision` from this model’s placement sheet. After an edit or `RG411`, reopen the project and read the sheet again.

Use `move` for one English instruction or question of up to 512 UTF-16 code units. A key such as `lampRear` can match “rear lamp”. If the names are ambiguous, use the typed fields with exact keys.

Choose an existing child with a `support`, a single support key and one face (`left`, `right`, `below`, `above`, `back` or `front`). The support can change too. The child and its followers must translate together. A cycle, changed size, new secondary contact, overlap or inconclusive geometry declines the move. Use `preserveTargets` to protect up to 32 distinct exports. Protecting `Film` here would refuse the move because the film uses this model.

Use a `merge` of named primitive constants from one local module, optionally followed by `fitSize`. Give each child an explicit `.place(anchor, "face")` without offsets, gap or alignment. Repeated rows can stay fixed as `passive` pieces. Both meshes must fit 24 named pieces and 65,536 triangles. The contact check is conservative. Some curved joints or high-detail meshes cannot be verified.

The SDK draws the draft, focusing visibility measurements on the child unless you select another `part`. A regular move substitutes one or two tokens at ascending UTF-16 offsets in the original source. No files change. Check all affected exports separately, especially animation and camera framing. The audit covers the selected mesh. English is for preview only. To save the resolved move, use the [MCP review flow](mcp.md#move-a-named-part).

### Keep part sizes

Try moving the train’s lamp below its engine. With the original `fitSize(0.8m)`, the extra height would shrink every piece. The default preview declines that move.

```js
const lamp = project.previewPlacement('Model', {
  sheetRevision, move: 'Put the lamp below the engine.', keepPartSizes: true,
}, { compare: true, views: ['front', 'quarter', 'right', 'back'] });
if (lamp.status === 'proposed') console.log(lamp.fit, lamp.edits);
```

Here `fit` reports a height change from 0.8 m to about 1.067 m. The draft changes the lamp’s support and face, plus the model’s height literal. The engine, wagon and stack keep their positions and dimensions. Compare the affected shots before saving.

Use `keepPartSizes: true` only when the overall dimension may change. On fitted models this requires the outer `fitSize` to have a literal metre size and a default or literal axis in the child’s module. A new fit must stay within 0.001–1000 m. The host projects the moved pieces onto the fitted axis, recompiles and checks the entire assembly. There is no `fit` entry when the original dimension still works.

### Edit a portable amplifier

![Mellow in cream and teal with a close view of the two knobs](examples/mellow.png)

[Open the model](examples/mellow.rg) to see how 18 controls map to a cabinet, knobs, fader and trim. Each control affects both the GLB and its six-second orbit. Use these four requests in order, refreshing `sheetRevision` after each accepted change.

| Part request | Result |
| --- | --- |
| `["tone","diameter","22mm"]` | Shrink the ivory dial from 32 to 22 mm |
| `["volume","diameter","44mm"]` | Enlarge the black dial from 34 to 44 mm |
| `["fader","y","by","+24mm"]` | Raise the slider from 81 to 105 mm |
| `["cabinet","color","#277880"]` | Replace cream with teal |

In a repository checkout, run `node benchmarks/authoring/mellow.mjs comparison.png` to repeat the edits on a temporary copy. The floor and studio lights appear only in the comparison. The test in `test/mellow.test.mjs` checks each edit against all 139 other pieces.

### Try it at the command line

```sh
riffglass init bridges --template asset
printf 'Set deck finish to #233748\n' > bridges/direction.txt
riffglass propose CreekCrossing --project bridges --input direction.txt
printf 'Set creek span to 625cm' | riffglass propose CreekCrossing --project bridges --input - --json
```

### Find a part by position

When two knobs look alike, ask for their coordinates before choosing a field. On the same synth, the rightmost cylinder sits 35 cm along +X. The fixed chassis helps orient the other parts.

```js
const detail = project.partSheet('Model', { spatial: true });
if ('rows' in detail.spatial) {
  const knobs = detail.spatial.rows.filter(([, shape]) => shape === 'cylinder');
  console.log(knobs.sort((a, b) => b[2][0] - a[2][0])[0]);
  // ['dial_right', 'cylinder', [0.35, 0.26, 0.14], { radius: 0.09, height: 0.12 }, '#fff1cb']
}
```

Run `riffglass check Model --project synth --sheet spatial --json` for the same result. `exports` pairs the target and affected export names with their output paths. `spatial.rows` lists up to 128 named primitives, including fixed ones. It gives the local origin [x, y, z], authored dimensions in metres and paint before lighting. A null paint means no explicit paint. These inputs can differ from the bounds of the tessellated mesh.

Use only the outer `rows` to edit. They have the same `sheetRevision` as `--sheet parts`. If a construction cannot be described in full, `spatial.reason` explains why. The sheet skips spatial rows for that assembly and keeps any available fields.

### Check a part selection

If a user picked the rightmost ivory cylinder, keep that choice separate from the proposed tuple. Supply `requirePart` from a trusted UI or an explicit user selection. A model that supplies both could repeat its own mistake.

```js
const request = {
  sheetRevision: detail.sheetRevision,
  part: ['dial_left', 'diameter', '120mm'],
  requirePart: { shape: 'cylinder', paint: '#FFF1CB', extreme: 'rightmost' },
};
project.proposeControl('Model', request).status; // 'declined'
```

The SDK checks all saved parts, including fixed ones, and never substitutes another key. Filter by exact `shape`, current `paint` or both. Paint is case-insensitive hex6, or `null` for no explicit paint. Without `extreme`, exactly one part must match. An extreme needs at least two matches and can also be used alone. Compare local origins using `leftmost` / `rightmost` (−X / +X), `lowest` / `highest` (−Y / +Y) or `backmost` / `frontmost` (−Z / +Z). The SDK declines ties within a nanometre plus rounding error and assemblies with incomplete spatial rows. Empty or malformed requirements raise `RG429`.

This checks the selected key before the edit. It cannot verify the intended amount, screen position or visibility. Pass the same request to `previewControl` or save it as `synth/request.json` and run `riffglass propose Model --project synth --input request.json --json`.

### Check the field and measurement

If the app already knows the whole tuple, submit it directly. Use `requireChange` when a designer chooses a field or measurement and delegates finding the part. Keep the requirement in the host. A model that supplies both the proposal and its constraints could repeat the same mistake.

```js
const checked = project.proposeControl('Model', {
  sheetRevision: detail.sheetRevision,
  part: ['dial_right', 'radius', '6cm'], // candidate
  requireChange: ['diameter', '120mm'], // designer's measurement
});
```

Use `['width']` for the field alone, `['x', '-4cm']` for a final position, or `['width', 'by', '+5cm']` for a change from the selected part’s saved width. Equivalent absolute and relative edits pass when the [exact measurement](#edit-one-named-part-with-a-measurement) gives the same stored value. Diameter and radius share a field. `['color', '#338ad6']` checks the new paint case-insensitively.

This check alone allows any editable part with that field. Combine it with `requirePart` to check the key and current paint, and `preserveTargets` for locked exports. A mismatch declines without suggesting a control. A malformed tuple raises `RG429`. Invalid or inexact measurements decline. The same JSON works for `previewControl` and CLI `propose` or `inspect` with `--input`.

### Use sheets in the CLI

The CLI prints the SDK result, indented by default or one line with `--json`. For English requests use a project-relative UTF-8 `.txt` file or stdin up to 2,048 bytes. For a control or part sheet use `riffglass check <target> --sheet controls` or `--sheet parts`, then pass a project-relative `.json` request to `propose` or `inspect` with `--input`. Both `declined` and `proposed` exit successfully. Inspect `status`. A malformed request or project exits with code 1, an invalid invocation with code 2. To inspect it, add `--input` to [`inspect`](inspection.md#look-at-an-unsaved-change). For a checked write, use [MCP](mcp.md#preview-a-direction).

## Model GLB

`project.modelGlb(name)` returns the model's GLB bytes in memory. The default matches the corresponding `project.build(name)` file. To move, rotate or replace parts in a 3D editor, pass `{ editable: true }`.

```js
import { openProject } from 'riffglass';
import { writeFileSync } from 'node:fs';

const project = openProject('path/to/project');
const bytes = project.modelGlb('CreekCrossing', { editable: true });
writeFileSync('bridge-for-blender.glb', bytes);
```

`project.build('CreekCrossing', { editable: true })` writes the same GLB to the declared build path with the regular atlas, collision data and a `glb-editable` manifest. Both methods require a model target for editable export. See [part IDs, pivots and animation](interchange.md).

## Sketch a prop from words

For a first pass, give each piece a primitive and a six-digit color. A line like `two small ivory spheres above the deck` creates a row and makes its position depend on the deck. Ivory must already have a swatch. No account, inference, file access or random seed is involved in `draftModel`.

```js
import { draftModel, composeModel } from 'riffglass';

const brief = 'A flat teal box deck (#137a80), two small ivory spheres (#f6d691) above it ' +
  'and a pair of dark cylinders (#2d3445) below the deck. Overall height 80 cm.';
const { inventory, plan } = draftModel(brief);
console.log(inventory.map(p => [brief.slice(p.start, p.end), p.count, p.color]));
console.log(composeModel(plan));
```

This yields five pieces, three color controls, a model and a two-second turntable. To edit a group before generating any source, change `plan.parts[1].color` or replace its `place`. Use `riffglass draft parts.txt --json` for the inventory and plan, `riffglass draft parts.txt` for the plan alone. Pipe it through `riffglass compose -` for source. Both commands accept stdin as `-`. A brief file must be project-relative UTF-8 with a `.txt` extension. Neither command writes to the project.

- Specify one to 24 pieces in English with `box`, `cylinder`, `cone`, `sphere` or `torus`. Put counts before the shape and a single-word name after it. For example, `two #f1772e spheres (bulbs)` and `two #f1772e spheres named bulbs` both give you the group `bulbs`. In parentheses use a distinct name starting with an ASCII letter, with at most 28 letters and digits in total. Names become lowercase. Avoid direction and size words. The reader can take an unfamiliar one-word comment beside the shape or its color as a name. Give repeated pieces a count in digits, in words through twenty or as a pair. Each repeated group uses one color. Rows run along X by default. Two pieces on explicitly opposite faces instead get two names and two controls. Both point to the same phrase and swatch. Use a newline, a semicolon or a sentence per group for the clearest boundaries.
- Provide a `#RRGGBB` before or just after each shape. When a color name uniquely identifies a swatch, later parts can reuse it. `inventory` gives half-open UTF-16 offsets for each phrase. `swatch` points to the original `#`. `reused` flags inferred colors. A reused color still has its own editable control.
- Use size hints such as `small`, `wide`, `flat` or `tall`. `above`, `below`, `left`, `right`, `in front of` and `behind` can refer to parts by name. For example `A #e15555 sphere bead above a #997744 box tray` places the tray first. The plan and inventory follow dependency order, so use the stored offsets to highlight the text. The first support starts at the origin. Unspecified placement usually stacks above the preceding group and sets `defaultSide`. After a split pair it stacks on their support. For direct contact use `above the tray, no gap` or `under the tray, without overlap`. This uses bounding boxes. Use [contact checks](part-contacts.md) to test the resulting surfaces. You can introduce a support after the part it carries. Try `A sphere named jewel in #823725. Put it directly above a flat #3244ff box tray.` Keep the command next to its subject. For a named root, try `A #aabbcc torus trim below lintel. The root is lintel, a wide box in #123456.`
- Specify the height of the whole assembly in m, cm or mm from 1 mm to 100 m. Try `overall height 75 cm`, `75 cm high overall`, `0.75 metres tall from bottom to top` or `make the whole model 75 cm high`. The optional `height` range is in metres. The plan fits to its midpoint, or 1 m when absent. Write `height between 1 and 2 m` for a range. For the dimensions of an individual part, use an explicit model plan. A measurement such as `4 cm wide` can now raise `RG448` to avoid returning an unrelated default width.
- For three rungs, try `A tall #225599 box mast. Three small #ffba12 boxes rungs in a vertical row on its right face.` On a box wall, a vertical row runs along Y. A horizontal row runs along Z on the left or right wall, and along X on the front or back. A mounted row uses 88% of the available span. With no orientation, a side wall uses its longer axis. The front and back keep a free X row if it fits. A cylinder wall supports a vertical row. Use [contact checks](part-contacts.md#check-a-mounted-row) on each copy.
- A row's direction is separate from the face it touches. Try `A broad #264353 box rack. Three small #d0b848 boxes tabs in a line from back to front below the rack.` Here the copies vary along Z. You can also write `below the rack, aligned along the Z axis`. Two groups can share a support while using different axes. Name the support to attach a later group to a particular part.
- A left or right edge qualifies an explicit face. Try `On the rear face put a small #11bbdd cylinder hinge near the left end and a tiny #cc3311 box label near the right edge.` Left remains negative X on the back. For a named pair on one face, `with the hinge left of the label` sets their order. The [placement replay](release/agent-proof/face-trials/recheck.md) covers known successes, conflicts and limits.
- For a single piece, try `above the tray, shifted left` or `on the front of the panel, shifted right`. On the top, bottom, front and back, the shift is 30% of the added part’s width. To separate two individual pieces on one box, name the same support and face for both, with `shifted left` on one and `shifted right` on the other. This works above, below, on the front and on the back. The two widths must add up to less than the support width. Each keeps its own color control.
- For two feet under a panel, try `A wide #1366bb box panel rests on two narrow #a63a12 cylinders feet.` You can also say `Two narrow #a63a12 cylinders feet support the panel.` This makes one row with a shared color, centered under the box. “On the underside” means below. If several pieces could be the support, use a name. For separate controls put a pair on opposite faces, such as “left and right of the panel”.
- This is a bounded draft of a parts list. Use `the tray` or `the blue box` for references, and name the support if there is more than one possible match. Name a specific face. Use `on the right of the panel` in place of `beside the panel`. Unknown anchors, unresolved plural references and circular dependencies can stop the draft. A later mention like `both cylinders` does not declare a new group. It can miss modifiers, material instructions and references. Repeated groups can overlap other geometry. Inspect the plan, [check the surfaces](part-contacts.md) and view the turntable before saving. Use an explicit plan for exact dimensions, measured gaps, individual copy positions or other layouts. Ambiguity, unsupported forms and input over 8192 UTF-8 bytes or 1024 lexical tokens can raise `RG448`. When available, `context.start` and `context.end` give offsets as decimal strings.

### Revise a row without measuring the gaps

Use `draftLayout` to turn a short description into [named proportions](#arrange-parts-by-name). Here the bulbs come first in the text. The layout lists their support first, so the row is the second group. Double the count and the row still fits the column.

```js
import { draftLayout, layoutModel, composeModel } from 'riffglass';

const layout = draftLayout(
  'Put a vertical row of 4 tiny #d85240 spheres (bulbs) on the front of the column. ' +
  'The root is column, a tall box in #192a36. Make the whole model 84cm high.'
);
layout.parts[1].count = 8;
const source = composeModel(layoutModel(layout));
```

To keep an editable intermediate file, run the following from a project with your description in `parts.txt`.

```sh
riffglass draft parts.txt --layout > layout.json
riffglass layout layout.json | riffglass compose -
```

`--layout --json` wraps the layout in `{ "layout": … }`. Leave off `--json` when piping. A layout needs a single root, explicit faces and centered attachments. Each row must sit on one box. A shelf spanning two posts, an implicit stack or a shifted part can still work in the numeric draft. Use `draftModel` or omit `--layout` for those cases.

The conversion checks that both forms generate identical source before returning a layout. `RG446` or `RG448` can mean a layout would lose a placement or change the spacing. The check compares two readings of the same description. Inspect the result against what you meant.

## Arrange parts by name

Use `layoutModel` when you know the pieces and their relative proportions. Name each support once, in any order. The result is an ordinary [model plan](#start-from-a-model-plan). Replace any computed dimensions or add shots before generating source.

```js
import { layoutModel, composeModel } from 'riffglass';

const plan = layoutModel({
  height: 0.3,
  parts: [
    { id: 'lamp', shape: 'sphere', color: '#fcab42', proportion: 'small',
      on: 'panel', side: 'front', count: 4, axis: 'x' },
    { id: 'panel', shape: 'box', color: '#304465', proportion: 'wide' }
  ]
});
console.log(plan.parts.map(part => part.id)); // ['panel', 'lamp']
const source = composeModel(plan);
```

The four lamps share one color control. In the model they have separate keys, `copy1/lamp` to `copy4/lamp`. A change to the row count recalculates size and spacing when you run `layoutModel` again on the layout.

- Give every part a unique `id` (a lowercase ASCII letter followed by up to 39 lowercase letters, digits or underscores), a `shape`, a `#rrggbb` color and a `proportion`. Use one root without `on` or `side`. Attach each remaining part to a single piece. Faces are `left` and `right` (X), `below` and `above` (Y), `back` and `front` (Z, positive toward the front).
- A repeated group needs `count` and an `axis` along a box face. A row uses at most 88% of that span before rounding. The other axes can overhang. Limit the whole layout to 24 pieces including copies.
- `height` fits the entire model in metres, from 0.001 to 100, default 1. The function evaluates the generated model and default turntable in memory. Some combinations of size and proportion exceed the mesh or camera limits even within the height range. Adjust the layout or use a numeric plan if you get `RG446` or `RG448`.

| Proportion | X × Y × Z | Proportion | X × Y × Z | Proportion | X × Y × Z |
| --- | --- | --- | --- | --- | --- |
| tiny | 1 × 1 × 1 | narrow | 2 × 5 × 3 | broad | 10 × 5 × 8 |
| small | 2 × 2 × 2 | thin | 1 × 7 × 1 | flat | 12 × 1 × 5 |
| medium | 6 × 4 × 4 | short | 4 × 2 × 4 | tall | 2 × 12 × 2 |
| large | 10 × 10 × 10 | deep | 3 × 4 × 10 | wide | 12 × 3 × 5 |

These relative lengths apply to boxes before row spacing and fitting. Cylinders and cones take X as diameter and Y as height. Spheres and horizontal tori use X for the outer diameter. A torus tube is one fifth as wide.

Placement aligns bounding boxes. A sphere can float over the hole of a ring, and siblings on one face can coincide. [Check the surfaces](part-contacts.md) and inspect the views. For explicit positions, gaps or independent colors per copy use [numeric parts](#start-from-a-model-plan).

At the command line, save the layout as JSON and pipe `riffglass layout parts.json | riffglass compose -`. See [eight pictured assemblies](https://github.com/vaishakh3/riffglass/tree/main/docs/release/agent-proof/layout) and [draft review over MCP](mcp.md).

### Link a reviewed parts list

When the parts list is settled, ask a person or a model for just the attachments. Keep the overall height, IDs, shapes, proportions, colors and counts in a separate `inventory`. For example, a designer wants five keys across the front of a panel, a mast on top of the panel and a knob on top of the mast.

```js
import { linkLayout, composeModel } from 'riffglass';

const inventory = {
  height: 0.32,
  parts: [
    { id: 'keys', shape: 'box', proportion: 'tiny', color: '#E87A66', count: 5 },
    { id: 'knob', shape: 'cylinder', proportion: 'small', color: '#876943' },
    { id: 'mast', shape: 'box', proportion: 'narrow', color: '#2c5435' },
    { id: 'panel', shape: 'box', proportion: 'broad', color: '#233041' }
  ]
};
const links = `keys front panel x
knob above mast
panel root
mast above panel`;

const result = linkLayout(inventory, links);
if (result.status === 'invalid') console.warn(result.diagnostic);
else if (result.status !== 'clear' || result.otherTouches) console.warn(result);
else console.log(composeModel(result.plan));
```

Give one line per inventory ID in any order. Use `id root` for one single piece and `id face support` for each other single piece. For a row append its axis as in `keys front panel x`. Use the [same faces and row rules](#arrange-parts-by-name) as `layoutModel`. Use spaces or tabs between words and LF or CRLF between lines. Blank lines are fine. The entire reply can use up to 4,096 UTF-8 bytes. Extra text, comments, duplicate or missing groups and placement fields in the inventory are errors.

The example reply uses 62 UTF-8 bytes. The complete `JSON.stringify(result.layout)` uses 403. The separate `JSON.stringify(inventory)` uses 309. These are byte counts for this example only.

Invalid input returns a diagnostic without a partial layout. For a malformed line, `context.line` gives its one-based number as a string. Layout errors retain the [usual diagnostics](#check-a-layout-before-generating-source), including legal row axes and cycles.

Otherwise you get the contact report, a fresh `layout` in inventory order and its evaluated `plan` with supports first. All seven mounts in this example are verified. Check `otherTouches` if every other pair must stay apart. Run `preflightLayout` again after editing the layout.

Compare the links with the request even when the report is clear. This function reads no prose. If you start from a [draft](#sketch-a-prop-from-words), review its groups and assumptions first. Keep a [numeric plan](#start-from-a-model-plan) if the design needs offsets, specific gaps or other details these links cannot express.

### Check a layout before generating source

Use `preflightLayout` on the parsed layout to get a short list of joints to inspect. It runs in memory and leaves the input unchanged. Two controls can have different names and colors yet occupy the same space.

```js
import { preflightLayout } from 'riffglass';

const plate = { id: 'plate', shape: 'box', color: '#145577', proportion: 'small' };
const knob = { ...plate, id: 'knob', shape: 'cylinder', on: 'plate', side: 'above' };
const cap = { ...knob, id: 'cap', color: '#9ff816' };
const check = preflightLayout({ parts: [plate, knob, cap] });

if (check.status === 'invalid') console.log(check.diagnostic);
else console.log(check.issues, check.hint);
```

The example reports `shared-center` with `contact: 'coincident'`. Both cylinders touch the plate. If the cap belongs on top of the knob, give it `on: 'knob'` and check the revised layout. If the two controls belong alongside each other, use a numeric plan with explicit offsets.

| Status | What to do |
| --- | --- |
| `invalid` | Correct the first `layoutModel` error and retry. The diagnostic includes its original code and context. For a row axis error, `context.axes` lists legal axes. An empty list means omit the axis. A cycle lists only the IDs in the loop. |
| `review` | Check the indicated supports or shapes against the design. A shared bounding-box center can be intentional, such as a button inside an open ring. Read the measured `contact` before assuming an overlap. |
| `incomplete` | Resolve uncertain or unmeasured pairs before relying on the result. A report can include confirmed problems as well. Use a [focused contact query](part-contacts.md) on the two exact keys for more detail. |
| `clear` | Every declared mount was verified and no issue was found under these checks. Confirm the intended support, proportion, axis and look separately. Two plausible arrangements can both be clear. |

For a valid layout, `attachments` counts physical mounts and verified contacts on the requested face. `otherTouches` counts external contact between other neighbors, including legal shared edges. Each issue carries both layout IDs and exact mesh keys, such as `copy2/stud`, with the authored support, face and row axis where present. Use the ID to edit a group and the key to inspect one copy. The optional hint never changes the layout. The report shows up to six issues and gives the full count in `totalIssues`.

A `support-gap` means the mounted surfaces are apart. A `support-axis` means a measured touch did not verify the requested face. An `overlap` flags a crossing, a coincident patch or an inside witness. An `unverified` pair has no reliable classification. A shared center takes priority over other labels for the same pair. Measured distances and centers use metres.

This opt-in call evaluates the fitted assembly and turntable once, then runs one bounded [surface check](part-contacts.md) across the pieces. It renders no frames and writes no files. At 24 pieces there are 276 pairs, with at most 128 pair measurements and 120,000 triangle tests across the model. `contacts` separates measured pairs, separations proven by bounds, and unchecked pairs. Dense or curved assemblies can exhaust the budget.

## Repaint one group

`repaintModel(plan, request)` selects one primitive in a valid model plan. It returns a new plan plus the group ID and both swatches. The original plan stays unchanged. A plan is required because the editor uses group IDs and attachments to identify the control.

```js
import { composeModel, draftModel, repaintModel } from 'riffglass';

const { plan } = draftModel('A #314562 box panel. Two #ff9836 spheres lamps on the front and back of the panel.');
const change = repaintModel(plan, 'Repaint the front lamp (+Z) #55bbff. Keep the rear lamp #ff9836.');
console.log(change.id, change.before, change.after);
console.log(composeModel(change.plan));
```

```sh
printf '%s\n' 'A #314562 box panel. Two #ff9836 spheres lamps on the front and back of the panel.' | riffglass draft - > panel.json
printf '%s\n' 'Repaint id lamps_front #55bbff.' | riffglass repaint panel.json --input - | riffglass compose -
```

Use `--json` on `repaint` to see the diff and plan. Either input can use stdin. For files use project-relative `.json` (32 KiB) and `.txt` (8 KiB). The command only prints its result.

- Use `id lamps_front` or `named "lamps_front"` for an exact ID. A unique name, primitive, attachment face or old swatch also works. For example, `Change #314562 to #223050.` requires exactly one matching group. A direction identifies the group's `place.side` in the plan, before any camera movement. `front` points along +Z.
- A row or radial pattern shares one control. Write `Paint all three cylinders #1144cc.` or supply the exact ID. To edit just one, first make it a separate part. Recipe parameters and backdrop changes use ordinary plan edits.
- Always include the new `#RRGGBB`. Words like `sky blue` can describe the swatch. Check the ID and literal value before saving. A keep clause can assert another group's current swatch or preserve geometry and other settings. Use `Leave the rest of the model unchanged.` to preserve the whole assembly apart from the selected color. Specify one change at a time. A missing, ambiguous, unsupported or contradictory request can raise `RG448`. Invalid plans use `RG446`.

## Start from a model plan

A client can describe a prop as JSON, then use `composeModel(plan)` or `riffglass compose` to get a single editable module. [Try a pocket radio](examples/radio.json) from the repository root in a new directory.

```sh
riffglass init receiver --template asset
riffglass compose docs/examples/radio.json > receiver/main.rg
cd receiver
riffglass check
riffglass build Model
riffglass render Film --frame 10 --size 640x360
riffglass render Film --size 640x360
```

The redirection replaces the new template's `main.rg`. For an existing project, inspect stdout first. The command reads one project-relative JSON file up to 32 KiB or `-` for stdin, and prints source. Add `--json` for `{"source":"…"}`. It writes no files itself and needs no model or credentials.

```js
import { composeModel, checkSource } from 'riffglass';

const source = composeModel({
  parts: [
    { id: 'shell', shape: 'roundedBox', size: [0.8, 0.5, 0.3, 0.05], at: [0, 0.25, 0], color: '#ba5038' },
    { id: 'button', shape: 'sphere', size: [0.09], at: [0.2, 0.25, 0.14], color: '#c4da92' }
  ],
  duration: 3,
  background: '#152936'
});
console.log(checkSource(source));
```

For [assembled props](#start-from-an-editable-prop), see the seven bundled recipes below. Give each of 1–24 parts a unique `id` of up to 40 lowercase letters, digits or underscores, starting with a letter. `color` is a six-digit sRGB hex string. `at` locates the primitive center in metres, XYZ within ±100, Y up. Optional `rotate` angles in degrees from −360 to 360 apply in XYZ order before translation. `metallic` and `roughness` run from 0 to 1 and default to 0 and 0.36. Round solids use smooth normals.

For relative positioning, replace a part's `at` with e.g. `"place":{"part":"shell","side":"above","align":[0.8,0,0],"gap":-0.01}`. Name an earlier part. This keeps the relationship in the generated source, so resizing `part_shell` also moves the button. Optional `offset` adds an XYZ translation after alignment. Use ±100 m for each offset or gap. See [mesh placement](language.md) for all seven sides and edge alignment. An optional top-level `height` from 0.001 to 100 m scales the **whole assembled model** uniformly. The individual declarations keep their original dimensions.

To repeat one design, give its part either `"row":{"count":2,"gap":0.6}` or `"radial":{"count":6,"radius":0.35}`. Set `axis` to `"x"`, `"y"` or `"z"` in that object to change direction. Rows default to X and a zero gap. Radial copies start on +Z and turn about Y by default. Give a positive integer count and keep the **expanded** model within 24 parts. Gaps range from −100 to 100 m and require positive spacing. Radii range from 0 to 100 m. Each primitive design has one color control. The copies get individual keys like `copy2/leg` for overrides in the generated source.

The order is rotate, repeat, then place the whole group. Later parts can use the group's original `id` as a reference. For example, these two legs touch the underside of the bench, even after the seat thickness changes.

```json
{
  "parts": [
    {"id":"seat","shape":"box","size":[1.2,0.12,0.5],"at":[0,0.6,0],"color":"#cb5422"},
    {"id":"leg","shape":"box","size":[0.1,0.54,0.44],"row":{"count":2,"gap":0.78},"place":{"part":"seat","side":"below"},"color":"#2f4259"}
  ]
}
```

| `shape` | `size` in metres |
| --- | --- |
| `box` | width, height, depth |
| `roundedBox` | width, height, depth, corner radius up to half the shortest side |
| `cylinder` or `cone` | radius, height along Y |
| `sphere` | radius |
| `torus` | ring radius, smaller tube radius |

Write `size` as an array, including for a sphere. Use 0.001–100 m per dimension, up to six decimal places for all numbers. Cone radius times height must reach 0.000002 m². The optional `duration` is 0.1–60 seconds (default 2), `fps` a whole number from 1 to 120 (default 24), `yaw` from −3600 to 3600 degrees (default 360). `elevation`, `aspect`, `padding` and `background` follow [turntable defaults](scenes.md#fit-a-rotating-model). Unknown fields and invalid data raise `RG446` with the field in `context.parameter`. Normal project limits and evaluation checks still apply.

Keep the resulting `.rg` as the source of truth. `part_shell` and `part_button` are individually reusable meshes. The corresponding keys travel with `Model`. Studio and MCP discover the color controls, backdrop, duration, elevation and padding. Changing a control edits one literal. The plan has no import, output-path or code fields and does not attempt to express the full language. To add sound, further shots or an interactive scene, edit the source.

### Start from an editable prop

Use `recipe` and optional `args` in place of a primitive's `shape`, `size`, `color`, `metallic` and `roughness`. This puts a reading lamp on a drawer unit. Change `cfg_files_drawers` after generating the scene and the lamp follows the new top.

```json
{
  "parts": [
    {"id":"files","recipe":"FlatFile","args":{"drawers":2,"color":"#136664"},"at":[0,0,0]},
    {"id":"lamp","recipe":"ArcLamp","args":{"reach":0.18,"tilt":-14},"place":{"part":"files","side":"above","align":[0.9,0,0]}}
  ]
}
```

Run `riffglass reference recipes` for the catalogue or `riffglass reference ArcLamp` for one example with every default and range. Inputs are JSON numbers in metres or degrees, whole numbers for `Int`, booleans and six-digit hex colors. Use `fine: false` where available for fewer faces.

| Recipe | Origin and key controls |
| --- | --- |
| [ArcLamp](examples/workshop/lib/lamp.rg) | Base under the foot. The shade reaches toward −X. Height locates the hinge. Tilt aims the shade. Glow controls the bulb material. |
| [DeskFan](examples/workshop/lib/fan.rg) | Base on the table, facing +Z. Set the hinge `height` and `tilt`, then turn the wheel with `phase`. Choose 3–6 `blades` and a separate `vane` color. [Animate the axle](workshop.md#animate-a-desk-fan) in a scene. |
| [DeskPlant](examples/workshop/lib/plant.rg) | Place by the foot. Omit `pot` for indigo and terracotta, or pass a hex color for an editable glaze. Both detail levels keep twelve leaves. [Turn the plant](workshop.md#turn-a-desk-plant). |
| [FlatFile](examples/workshop/lib/file.rg) | Feet on the floor. Choose 1–5 drawers. `open` moves the top drawer toward +Z from shut (0) to full travel (1). The GLB includes an opening clip. |
| [Sketchbook](examples/workshop/lib/book.rg) | Flat on the table, spine on −X. Choose the page dimensions, cover, stamped motif and ribbon colors. |
| [CedarPencil](examples/workshop/lib/pencils.rg) | Flat end at the origin, tip up. Rotate 90° around Z to lay the pencil down, then use `place` to rest it on a surface. |
| [PencilCup](examples/workshop/lib/pencils.rg) | Base on the table. `seed` varies the tilted pencils. `count` can be zero. `grouped: true` combines their keys and packs their colors into vertices. |

`at` moves each recipe's authored origin. `place` aligns its actual bounding box. Rotation, repetition, overall scale and turntable settings work for both primitives and recipes. A recipe occupies one of the 24 plan slots per copy. Its internal pieces count toward the 512-piece merge limit and your [project budget](formats.md). An open drawer also affects the measured center. Use `offset` for a deliberate overhang.

The compiler copies just the needed declarations from the installed library, once each. No generated import or external texture is required. The resulting module can move to another project. Each supplied argument becomes a typed `cfg_<id>_<argument>` control. Part names include the instance ID, such as `lamp/arm`. A row of two pencils shares controls and exposes individual keys such as `copy2/pencil/lead`.

[Try five props on a desk](examples/desk.json) · [Watch the four-second turn](benchmarks/demos/desk/Desk.mp4) · [Reproduce the measurements](benchmarks/demos/desk/README.md)

## Cut between views of the same model

This example turns the [radio](examples/radio.json) into a three-second film. Cut from the front to the dial, then circle the vents on the back. The middle shot moves the camera around the dial while leaving its pointer and the rest of the radio in place.

```js
import { readFileSync } from 'node:fs';
import { composeModel } from 'riffglass';

const { parts, background } = JSON.parse(readFileSync('docs/examples/radio.json', 'utf8'));
const source = composeModel({
  parts, background, fps: 8,
  shots: [
    { id: 'wide', duration: 1, start: -36, yaw: 40 },
    { id: 'tune-in', duration: 1, part: 'dial', start: -18, yaw: 36, elevation: 8 },
    { id: 'back', duration: 1, start: 155, yaw: 35 }
  ]
});
process.stdout.write(source);
```

In a checkout, save that script as `views.mjs` in the repository root. Start with a new `radio-cuts` directory.

```sh
riffglass init radio-cuts --template asset
node views.mjs > radio-cuts/main.rg
cd radio-cuts
riffglass check
riffglass inspect Film --shot tune-in --subject product --part dial
riffglass render Film --size 320x180
```

For a model plan in JSON use the same `shots` field with [`riffglass compose`](#start-from-a-model-plan) or an MCP plan preview. Omit it for the original single turntable.

- Supply 1–8 shots in order. Give each a unique `id` starting with a lowercase letter. Use up to 32 lowercase letters, digits or hyphens. Generated controls use underscores for hyphens. For example, `elevation_tune_in` changes only the middle camera. Its label is `tune-in elevation`.
- `part` is optional. Use an exact key such as `dial`, `copy2/leg` or `fan/badge`. A recipe can change its parts with its settings. The planner checks the prefix and evaluating the shot checks the leaf. [Inspect the result](scenes.md#frame-one-part-of-a-model) for obstruction.
- `start` is the initial bearing, `yaw` the signed sweep. They default to 0° and 360° and each accepts −3600 to 3600 degrees. A zero sweep holds still. `elevation` runs from −89 to 89 degrees (default 12) and `padding` from 0 to 0.45 per edge (default 0.1).
- `duration` is 0.1–60 seconds per shot (default 2). The plan accepts at most 60 seconds total and requires at least one frame start inside every cut. At 8 fps the three cuts above begin at frames 0, 8 and 16. Check durations again after editing the generated source.
- Use `duration`, `yaw`, `elevation` and `padding` inside the shots only. `fps`, `aspect` and `background` stay on the plan. Each shot has five numeric controls. The exported model depends on none of them.

After a camera edit, render the full film again in the same project. On the software renderer, `reusedFromRevision` counts [verified pictures from earlier edits](render-quality.md#reuse-frames-after-a-cut-changes). This optional count is part of `reusedFrames`.

### Reveal a hidden detail

A fitted shot can frame the right part from the wrong side. To try the radio example, replace `start: -18` in `tune-in` with `start: 162` before generating `main.rg`. Run this from the checkout. The method returns a normal [control preview](#preview-before-saving) when it finds a better angle. It never saves the change.

```js
import { openProject } from 'riffglass';

const radio = openProject('radio-cuts');
const result = radio.previewOrbit('Film', {
  sheetRevision: radio.controlSheet('Film').sheetRevision,
  shot: 'tune-in', part: 'dial', control: 'main.rg#start_tune_in',
  size: '256x144', limit: 180
});
if (result.status === 'proposed') {
  const { trials, winner } = result.search;
  console.log(result.before, result.after, trials[winner].samples.map(s => s.subject.visible));
  // Inspect result.comparison.saved.png and result.inspection.png before applying.
} else {
  console.log(result.reason);
}
```

- Use a direct, named `Model.orbit(…).shot(…)` in a single sequence like the generated source above. The fixed product must be opaque, with at most 128 pieces and 65,536 triangles. The shot must focus on the exact part. The angle must control only its start. Match the authored aspect with even tile dimensions of 64–320 pixels. Choose a whole-degree `limit` from 0 to 180.
- Trial zero checks the saved shot at every frame start (1–48 frames). An already clear shot, clipping, an unsafe margin, missing samples or fewer than four potential hits can stop the search. `search` is absent for an invalid request or unsupported source.
- Candidates refit the camera in alternating 30° steps out to the limit, leaving the signed sweep and timing in place. Each frame needs at least eight visible hits and half the part's potential hits. Both the worst and median hit count must improve. The [ranking and examples](benchmarks/angle-recovery/) show how ties work.
- Read the samples and both pictures. Only eight frames fit on a sheet. The ray grid treats faces as solid and says nothing about contrast, depth of field or motion between frames. Reopen and recheck the current revision before saving.

To try the same preview in a terminal, run this from the checkout root with the 162° version of `radio-cuts`. Read the revision from the film’s control sheet.

```sh
revision=$(riffglass check Film --project radio-cuts --sheet controls --json |
  node -p 'JSON.parse(require("node:fs").readFileSync(0, "utf8")).sheetRevision')
riffglass preview-orbit Film --project radio-cuts \
  --shot tune-in --part dial --control 'main.rg#start_tune_in' \
  --sheet-revision "$revision" --size 256x144 --limit 180 --json
```

The radio example tests 12 bearings at frames 8–15 for 96 checks. Trial 11 proposes `-18deg` in place of `162deg`. On the 65 × 37 ray grid, the dial’s minimum visible hit count rises from 0 to 395. At the lowest visible fraction in the draft, 395 of the 416 rays intersecting the dial reach it first.

A proposal leaves the source unchanged. Open `images[0].output` for the saved shot and `images[1].output` for the draft. Both paths are relative to the project under `build/_inspection/`. Their names depend on the proposal revision and the two PNGs. A repeat can reuse identical files. A link or conflicting file at either destination stops both writes (`RG401`). A decline writes nothing. [Preview the same shot over MCP](mcp.md#preview-an-orbit-start).

## Archive a stage capture

```js
import { readFileSync, writeFileSync } from 'node:fs';
import { packTakeStorage, unpackTakeStorage } from 'riffglass';

const take = readFileSync('takes/evening.take');
const archive = packTakeStorage(take);
writeFileSync('evening.rgta', archive, { flag: 'wx' });
const restored = unpackTakeStorage(archive);
writeFileSync('restored.take', restored, { flag: 'wx' });
```

Both functions accept and return `Uint8Array` bytes. They validate the data synchronously without loading a game. A restored stage capture retains its original SHA-256. See [take storage](take-storage.md) for supported versions, limits and measurements.

## Render and verify a film

```js
import { openProject, verifyFilm } from 'riffglass';

const studio = openProject('exposure-study');
const cut = await studio.film('KineticSignal').deliverBrowser({
  renderer: 'webgl', preset: 'proxy', temporal: 2, shutter: 180, stems: true,
});
const result = await verifyFilm(studio.root, cut.manifest, { compare: true });
console.log(result.comparison.worstSSIM, result.audio.decoded.truePeakDbtp);
for (const warning of result.warnings) console.warn(warning);
```

## Supply pictures from your own renderer

Use `film.deliverWith` to send a film through a custom shader, a renderer that reads `frameGlb` or an existing image-processing tool. For example, this renders the two alternating sets of frames separately, then assembles them in their original order. It gives the picture a red monochrome tint.

```js
import { openProject } from 'riffglass';

const film = openProject('.').film('SaffronCourt');
const frames = Array.from({ length: film.frames }, (_, i) => i);
const delivery = await film.deliverWith({
  size: '640x360',
  key: 'scarlet/1',
  order: frames.filter(i => i % 2 === 0).concat(frames.filter(i => i % 2 === 1)),
  frame({ index, width, height }) {
    const image = film.frame(index, width, height);
    const p = image.pixels;
    for (let i = 0; i < p.length; i += 4) {
      const grey = (p[i] + 2 * p[i + 1] + p[i + 2]) / 4;
      p[i] = grey * 1.3;
      p[i + 1] = grey * 0.55;
      p[i + 2] = grey * 0.52;
    }
    return image;
  },
  progress({ completed, total, reused }) {
    console.log(completed, '/', total, reused ? 'cached' : 'drawn');
  },
});
console.log(delivery.output, delivery.audio, delivery.frameDigest);
```

The callback runs once per missing picture. It receives a zero-based absolute `index`, `width`, `height`, exact seconds in `time` (such as `"1/30"`) and a number in `seconds`. Return a promise or the finished picture directly. It can be an object like the one returned by `film.frame` with top-down, straight RGBA bytes, or a `Uint8Array` containing one non-interlaced 8-bit RGB or RGBA PNG of the requested size. Images are interpreted as sRGB. The encoder composites transparency onto black in linear light. The callback owns the whole picture, including any text that must appear in the image.

`key` identifies your renderer, its version and any external inputs that change the picture. It is recorded in the manifest, so use a public identifier. Change it when you change those inputs. The Riffglass program, its dependencies and size already participate in the cache. Verified frames remain usable after interruption. Caller-provided frame order must include every selected frame exactly once. With `shot`, the indices are still absolute. The default order is chronological.

Use `size`, `portrait`, `shot`, `loudness` and `stems` as in `deliver`. The result includes the frame folder in `sequence`, the WAV and manifest paths, a digest of the ordered frame checksums, `reusedFrames` and `reusedDelivery`. Without FFmpeg use `pngOnly: true` for pictures and sound without an MP4. For a full film the usual timed subtitle sidecars are written too. Pass an `AbortSignal` as `signal` to stop between callbacks or before the final synchronous mix and encode. A running callback can observe the same signal in its own code.
