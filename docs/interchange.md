# Edit a Riffglass model in Blender or Three.js

Use `--editable` to turn part keys into selectable objects. On the [pocket radio](examples/radio.json), Blender gets a dial, a speaker and 22 other objects. You can move the dial 5 cm without selecting faces or splitting by material.

![The same red radio assembled on the left and separated into parts on the right](examples/radio-parts.jpg)

Blender Cycles rendered both radios from the same GLB. The [script](../benchmarks/interchange-radio.py) moves the imported objects by ID and adds studio lighting. The mesh data and materials come from Riffglass.

## Try it with a starter project

```sh
riffglass init bridge --template asset
riffglass build CreekCrossing --project bridge --editable
```

Open `bridge/build/assets/creek-crossing.glb`. The bridge has a deck and two groups, `west` and `east`. Each group holds a rail and its posts. Rotate a rail around its center or move an entire side.

A plain `riffglass build CreekCrossing --project bridge` writes the original single-mesh layout back to the same path. The build cache checks the selected layout, output hashes and credits. The collision and atlas files are unchanged. For both layouts at once, get the [GLB bytes in memory](javascript-api.md#model-glb) and choose separate filenames.

## Find a part by its stable ID

```js
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const { scene } = await new GLTFLoader().loadAsync('/assets/creek-crossing.glb');
const parts = new Map();
scene.traverse(node => {
  const id = node.userData.riffglassPart;
  if (id) parts.set(id, node);
});
parts.get('west/rail').rotation.y = Math.PI / 8;
```

Use `userData.riffglassPart` since Three.js may sanitize slashes or disambiguate object names. A part with several material slots can load as a Three.js group containing several meshes. Select the tagged group for a whole-part edit.

In Blender, enable **Custom Properties** when exporting the GLB. A named object carries `riffglassPart` and a group carries `riffglassNamespace`. For a skinned mesh with shape keys, Blender can move object properties to an empty. The mesh data also carries `riffglassMeshPart` in that case. Keep these IDs unique when duplicating objects. Riffglass rejects incompatible explicit IDs with `RG443`.

## What survives

- `.namedPart("west/rail")` produces one mesh node. A `.namespaceParts("west")` prefix produces the same grouping. Each distinct key and surface still contributes one primitive. All unnamed surfaces go into one additional mesh. Grouping follows the keys, independently of the original merge order or placement expressions.
- Rigid parts normally rotate about the center of their own axis-aligned bounds. Positions are local float32 values, so the reconstructed coordinates can round slightly. The writer keeps the original pivot if recentering would collapse or flip a triangle. Packed positions use the original quantization grid, with a pivot at the nearest grid point. A [quantized](formats.md#compact-glb-files) model that keeps float positions preserves its original origin.
- Skinned parts share one skeleton and stay at the scene root. They use bind coordinates. Animate the joints instead of moving a mesh's parent. Shape clips reuse the sampler across the affected nodes. The source keys, rig and material controls still live in the project.
- `meshFile` applies the edited transforms and flattens the objects into a Mesh. The same part ID can still cover several material slots. If an editor discards custom properties, names and material names are only a fallback. The [format reference](formats.md) lists other limits, including sparse morph data and triangle budgets.
- `--editable` applies to built models only. With no target it applies to all model exports, leaving any web game builds unchanged. For shots and game poses use [scene export](formats.md#editable-scenes).

## Measured round trip

The [recorded run](benchmarks/interchange.json) compares standard and editable exports in Three.js r187 and Blender 4.3.2. Counts are per model. "Draws" counts mesh primitives loaded by Three.js. File sizes are uncompressed GLB bytes.

| Source | Blender mesh objects | Three.js part nodes | Draws | Triangles | Standard → editable bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
| [Radio plan](examples/radio.json) | 1 → 24 | 0 → 24 | 24 | 9,096 | 181,760 → 195,040 |
| [CreekCrossing](../templates/asset/main.rg) | 1 → 5 | 0 → 5 | 5 | 180 | 12,624 → 15,024 |
| [Chime](../benchmarks/interchange-chime.rg) | 1 → 2 | 0 → 2 | 3 | 72 | 14,112 → 15,544 |
| [Jewel](examples/counterlight/bird.rg) | 1 → 5 | 0 → 5 | 37 | 54,248 | 2,731,244 → 2,735,284 |

The default layout already identifies named primitives and materials. Its shared position accessor gives each primitive the whole model's bounds. In the two static examples, 0 of 29 part bounds matched their indexed vertices before the split and 29 of 29 matched afterward. The extra nodes, local tables and any vertices shared across keys cost space. This test measures editability and geometric agreement. It does not measure frame rate.

Each importer compared **842,628 indexed triangle corners** between the layouts at one pose for static models and five sample times for each animation. Maximum world-space displacement was below 0.00000003 m for static models and zero at the sampled animated poses. The chime moved 0.26 m and the bird moved 1.21 m from their first samples. Each comparison is within the same importer. The Node benchmark supplies PNG decoding for Three.js. The comparison covers geometry, with no claim about rendered pixels.

Khronos glTF Validator reported **zero errors and zero warnings** on all eight source GLBs. Blender then moved the radio dial along X, saved each editable model with Custom Properties and returned the four files to Riffglass. All 36 part IDs and triangle counts survived. Every part's bounds matched the expected edit within 0.000001 m. The chime retained two joints, its `open` shape and the `ring` clip. Jewel retained seven joints, two paint maps and the `hover` clip. The validator reported no errors on the four Blender files. It warned about Blender parenting skinned meshes under an armature (`NODE_SKINNED_MESH_NON_ROOT`) twice for Chime and five times for Jewel. The return checks cover bind geometry and clip presence. An editor can still resample the curves or change shading.

## Reproduce

Run from a repository checkout with dependencies installed. The [benchmark](../benchmarks/interchange.mjs) uses Blender on PATH, or `RIFFGLASS_BLENDER` pointing to a Python executable with `bpy` and NumPy. Pass `--three-only` to omit Blender and its return checks.

```sh
node --test --test-concurrency=1 test/interchange*.test.mjs
node benchmarks/interchange.mjs --out interchange.json
```

To render the picture above, start with a fresh `receiver` directory. The compose command replaces the starter source with the radio plan.

```sh
node bin/riffglass.mjs init receiver --template asset
node bin/riffglass.mjs compose docs/examples/radio.json > receiver/main.rg
node bin/riffglass.mjs build Model --project receiver --editable
blender --factory-startup --background --threads 1 --python-exit-code 1 \
  --python benchmarks/interchange-radio.py -- receiver/build/model.glb radio.jpg 1280 72
```

The last two numbers set image width and maximum samples per pixel. For a quick layout check use `640 3`.

## Keep two rotations in sync

If a blade or lever drifts between keys while its parent rotates, try `--glb-subdivisions 4`. This samples the source at the quarter points between displayed poses, retaining the hold on the last frame. [Breeze](examples/breeze/) shows how to export the film and both static props. Its [measured rotation error](https://github.com/vaishakh3/riffglass/tree/main/docs/release/agent-proof/glb-subframes) fell by a factor of 16 in both Blender and Three.js with 2.35% more bytes. A four-second film with 96 frames used 381 scene evaluations instead of 96. The `subframes` budget counts these evaluations.

## Play tangent morphs in Three.js

A changing expression can rotate the fine detail from a normal map. Three.js r187 loads the base tangent and plays the position and normal offsets. Its stock GLTFLoader skips the target `TANGENT` offsets, so that detail can point the wrong way even when the face moves correctly.

Use [three-tangents.mjs](examples/three-tangents.mjs) with a trusted Riffglass GLB. Set it up once on the original load before rendering or cloning. Call the updater after every pose change, including a seek.

```js
import { AnimationMixer } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { morphTangents } from './three-tangents.mjs';

const gltf = await new GLTFLoader().loadAsync('/assets/shot.glb');
const updateTangents = await morphTangents(gltf);
const mixer = new AnimationMixer(gltf.scene);
mixer.clipAction(gltf.animations[0]).play();

function draw(seconds) {
  mixer.setTime(seconds);
  updateTangents();
  renderer.render(gltf.scene, gltf.cameras[0]);
}
```

The helper adds the signed offsets in bind space, normalizes once and leaves handedness and skinning to Three.js. A collapsed sum uses the rest tangent. A missing offset contributes zero. Meshes without tangent targets stay unchanged. Each changed mesh uploads a float tangent buffer. Actors sharing one geometry can have different weights, so the helper clones that geometry for extra instances. To inspect results without attaching them, pass `{ attach: false }` at setup. The updater returns a map from affected meshes to their tangent attributes.

This example expects up to eight relative targets per mesh and tightly packed float32 offsets in the embedded buffer. It allows 64 MiB of tangent offsets and output counted per draw, excluding geometry clones. It rejects invalid tangent data, missing weights and loaders that already expose tangent targets. Use the original loader only with trusted input. It runs before these checks.

Your viewer supplies [Three.js r187](https://github.com/mrdoob/three.js/tree/r187), © 2010–2026 three.js authors, under the [MIT license](https://github.com/mrdoob/three.js/blob/r187/LICENSE). The helper is Riffglass example code under the [project’s current license status](../README.md). The GLB and its asset credits stay unchanged.

## Play zoom and light cues in Three.js

![Daybreak at frame 83. The stock loader crops the upper and lower petals at left. All petals fit at right.](benchmarks/demos/crown/zoom.jpg)

Both views use the same [Daybreak scene](language.md#film-the-flower-at-daybreak) in Three.js r187. The stock GLTFLoader plays camera movement but keeps the opening 26.7° field of view. The right side also plays the exported zoom, ending at 34.7°. Both views have the same fill and rim lights to replace the sky and panels.

Copy [three-scene.mjs](examples/three-scene.mjs) beside your viewer. Use the camera and light nodes from the original load. Pass the same local time in seconds to the mixer and to `seek` before rendering. This example loops the shot with your existing Three.js renderer.

```js
import { AnimationMixer, Scene } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { scenePointers } from './three-scene.mjs';

const gltf = await new GLTFLoader().loadAsync('/assets/daybreak.glb');
const { seek, duration } = await scenePointers(gltf);
const scene = new Scene();
scene.add(gltf.scene);
const mixer = new AnimationMixer(gltf.scene);
const [clip] = gltf.animations;
if (clip?.tracks.length) mixer.clipAction(clip).play();
const start = performance.now();
renderer.setAnimationLoop(() => {
  const t = duration ? ((performance.now() - start) / 1000) % duration : 0;
  mixer.setTime(t);
  seek(t);
  renderer.render(scene, gltf.cameras[0]);
});
```

Keep the export aspect ratio. For a zoom without moving nodes the stock clip can have zero duration, so take the clock from the helper. `seek` supports scrubbing, interpolates the stored linear keys and holds the first and last poses outside the clip. The caller controls looping.

This example reads the [animation pointers](formats.md#animated-scenes) that Riffglass writes for perspective and orthographic cameras, directional lights, point lights and spotlights. It updates the camera projection and the lights’ linear colors, intensities, ranges and cones. It looks up root nodes by glTF index, so renaming a lamp is safe. Use stock GLTFLoader r187 with a trusted, unmodified Riffglass scene GLB. Run the helper before reparenting or cloning nodes. Skip it if your loader already plays these channels.

The helper expects one clip with a shared clock and embedded, tightly packed float32 data. It accepts up to 44 pointer tracks, 1,048,576 keys per track and 64 MiB of samples including the clock. Other targets and layouts raise an error. GLTFLoader reads the file first, so these checks cannot protect the loader from untrusted assets.

### Measure the framing

Over all 84 frames, the largest vertical field-of-view error against the authored camera was 8° with the stock loader and 0.000002° or less with the helper. At 540 pixels high, a point on the authored top edge missed that edge by up to 85.46 pixels and 0.000019 pixels respectively. This calculation tests the projection matrix. It does not measure pixel similarity between renderers. Blender 4.3.2 played the same GLB directly, within 0.00000006 radians of its stored lens values. [Measurements](benchmarks/demos/crown/zoom.json)

Start with the [two Daybreak sources in a project named sunrise](language.md#film-the-flower-at-daybreak). The GLB step works without encoding the film. Add `--capture zoom.jpg` to render the comparison in Chromium through Playwright, using a fresh output path.

```sh
node bin/riffglass.mjs render Daybreak --project sunrise --glb --size 960x540
node benchmarks/sweep-daybreak.mjs sunrise --pointers
blender --factory-startup --background --threads 1 --python-exit-code 1 \
  --python benchmarks/sweep-zoom.py -- sunrise/build/daybreak.scene/960x540/clip-000000-000084.glb
```
