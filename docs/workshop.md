# Workshop

![A vermilion desk lamp casts a long shadow above a blue pencil cup, a teal flat file and a clothbound sketchbook.](examples/workshop/workshop.jpg)

[Watch After Hours with sound](benchmarks/demos/workshop/AfterHours.mp4) · [Explore the source](examples/workshop/main.rg) · [Browse the recipes](examples/workshop/lib/) · [See the numbers](#measurements)

Start with the gallery of five objects, [animate the desk fan](#animate-a-desk-fan), [turn a desk plant](#turn-a-desk-plant) or [fly a letter](examples/zephyr/) past them. The lamp, flat file, sketchbook, pencil cup and cedar pencil appear in this path-traced still and a four-second film. Each object also exports as its own GLB.

## Start with the gallery

<img src="benchmarks/demos/workshop/gallery.jpg" alt="An orange lamp on a white turntable. Six buttons select the objects and start or pause the spin." width="648">

From the repository root, use Node.js 22 or newer with dependencies installed.

```sh
project=docs/examples/workshop
node bin/riffglass.mjs check --project "$project"
node bin/riffglass.mjs build --project "$project"
```

Open `docs/examples/workshop/build/play/gallery.html` offline. Choose one of the five objects with the buttons, keys **1–5** or **↑ ↓**. Drag left or right, use **← →** or move a controller stick to turn the object. Press **6** or **Space** with the view focused to toggle **Spin**. Choose the same object again to reset it. Small objects are enlarged on the pedestal. The captions give their original measurements.

[Gallery source](examples/workshop/gallery.rg) · [Five-second tour](examples/workshop/tour.json) · [Input and framing tests](../test/workshop-gallery.test.mjs)

Capture a tour and check all 150 ticks. The recording stores the 3D view without the caption.

```sh
take=$(node bin/riffglass.mjs capture Gallery --project "$project" \
  --input tour.json --out takes/tour.take --compact --json)
replay=$(node -e 'console.log(JSON.parse(process.argv[1]).replay)' "$take")
node bin/riffglass.mjs replay Gallery "$replay" --project "$project"
```

## Make an organizer from JSON

The [organizer plan](examples/workshop/organizer.json) places two ochre cups on a flat file. `compose` checks recipe arguments and writes a self-contained module with editable controls. Change the drawer count from two to four and compose again. The cups rise 92 mm and keep their 24 mm gap. Use a separate asset project as shown here. The assembly grows from 95 to 126 pieces, above Workshop’s per-prop limit of 96.

```sh
node bin/riffglass.mjs reference recipes
node bin/riffglass.mjs init organizer --template asset
node bin/riffglass.mjs compose "$project/organizer.json" > organizer/main.rg
node bin/riffglass.mjs build Model --project organizer
node bin/riffglass.mjs render Film --project organizer --size 480x480 --spatial 2 --frame 8
```

<img src="benchmarks/demos/workshop/organizer.jpg" alt="Two ochre cups on a flat file, composed from the JSON plan" width="320">

## Reuse an object

Copy [`lib/`](examples/workshop/lib/) into any Riffglass project, keeping its relative paths. For example, put these lines in `main.rg` to make a lamp with adjustable lacquer and curve detail.

```riffglass excerpt=examples/workshop/main.rg
use "lib/lamp.rg"
const fine: Bool = control(true, label = "Fine curves")
const lacquer: String = control("#df4923", label = "Lamp enamel")
input Lamp: Mesh = ArcLamp(height = 0.366m, reach = 0.208m, tilt = -25deg, color = lacquer, fine = fine)
export Lamp to "lamp.glb"
```

Each object recipe returns a `Mesh` with its base at Y = 0. Lengths use metres, angles use degrees and paint uses six-digit sRGB hex. Direct calls clamp dimensions and counts to these ranges. `compose` checks them before writing source. Open the modules for the exact signatures and part names.

| Recipe | Defaults and limits | Placement and edits |
| --- | --- | --- |
| [ArcLamp](examples/workshop/lib/lamp.rg) | Hinge height 306 mm (190–600), reach 214 mm (160–360), tilt −15° (±30°), glow 3 | Place by the foot. The arm reaches toward −X. The shade pivots around the axle. The daylight version above has a taller hinge. |
| [FlatFile](examples/workshop/lib/file.rg) | Width 348 mm (250–600), depth 248 mm (150–450), three drawers (1–5), open 0 (0–1) | Front faces +Z. Height is 22 mm plus 46 mm per drawer. Count drawers from the bottom. Change the labels with `ink`. |
| [PencilCup](examples/workshop/lib/pencils.rg) | Radius 44 mm (37–56), height 96 mm (78–120), eight pencils (0–10), seed 21 | Set `count = 0` for a hollow pot. The seed varies each pencil’s lean, length and position. Change `accent` for the first and sixth pencils. |
| [CedarPencil](examples/workshop/lib/pencils.rg) | Length 177 mm (48–220), 9 mm corner to corner | The flat end is at the origin and the tip points up. Choose separate `color`, `core` and `tail` paints. |
| [Sketchbook](examples/workshop/lib/book.rg) | Width 156 mm (98–280), depth 214 mm (140–360), thickness 19 mm (12–40) | Spine on −X. The ribbon extends another 20 mm along +Z. Choose the stamp’s `print` and the `ribbon` color. |

For an individual repaint use `Cup.paintPart("pencil1/body", "#503489")`. Before merging two copies, give each a distinct prefix with `.namespaceParts("west")` or use `.row(2, 0.04m)` to space and name the copies automatically.

[Finishes](examples/workshop/lib/finishes.rg) wrap an existing mesh. Try `brass(cylinder(0.04m, 0.03m))`, `enamel(box(0.2m, 0.01m, 0.1m))`, `stoneware(sphere(0.04m))` or `ash(box(1m, 0.05m, 0.6m))`. The ash grain uses a baked 512 × 512 texture and the mesh’s UV layout. The cup has carved flutes and a vertex tint under a clear coat.

## Animate a desk fan

[South Wind](examples/breeze/) pairs the fan with the desk plant in a four-second showroom loop. Change the motor finish or the planter glaze from the same scene in Studio.

<img src="examples/workshop/sunny.jpg" alt="A jade enamel fan with brass ribs beside a vermilion notebook in late sunlight" width="560">

To build [DeskFan](examples/workshop/lib/fan.rg) on its own, run these commands in a checkout. Choose an unused directory for `fan-study`.

```sh
mkdir fan-study
cp -R docs/examples/workshop/lib fan-study/
cp docs/examples/workshop/riffglass*.json fan-study/
cp docs/examples/workshop/rotor.rg fan-study/main.rg
node bin/riffglass.mjs build --project fan-study
node bin/riffglass.mjs render Spin --project fan-study --size 720x720 --glb
node bin/riffglass.mjs render Sunny --project fan-study --size 840x720 --frame 0
```

The project builds `fan.glb` with 16,204 triangles and `travel.glb` with 5,116. They have the same selectable names, including the dial, motor, pivot and individual vanes. The light model uses fewer wires and omits the seven dial marks. The last command path traces the still above. For a quick check, use `--size 280x240`.

In a [model plan](javascript-api.md#start-from-an-editable-prop), `{"parts":[{"id":"fan","recipe":"DeskFan","at":[0,0,0]}]}` gives you seven controls. The base rests at Y = 0. Height measures to the pivot, default 218 mm (198–360). Tilt runs from −24° to +8°, with positive angles aiming down. Phase sets the starting rotation. Choose 3–6 blades and set `color` for the enamel and `vane` for the blades. Change `fine` to switch detail.

To animate the wheel, the [example](examples/workshop/rotor.rg) separates three pivots and reuses the meshes.

```riffglass excerpt=examples/workshop/rotor.rg
input Stand: Mesh = FanStand()
input Head: Mesh = FanHead()
input Rotor: Mesh = FanRotor()
const wheel = fanNodes("fan", Stand, Head, Rotor, spin = 360deg)
```

Pass the same `height` to `FanStand` and `fanNodes`. The head pitches at the hinge and the wheel turns around its axle 81 mm in front of that hinge. `spin` sets degrees per second for a film. For a game, leave `spin` at zero and set `phase` from simulation time. A scene GLB bakes the parent transforms into world-space nodes. In the one-second clip the final key holds frame 23 through 1 s. Use continuous phase for a seamless loop.

[The playback test](../test/workshop-fan.test.mjs) imports the models and animation in Three.js, checks all 1,215,300 indexed triangle corners at 24 frames and the final key, and verifies clearance through a full rotation. The parts describe the visible assembly. They do not model mechanical loads or airflow.

## Turn a desk plant

<img src="examples/workshop/botanical.jpg" alt="A jade succulent with coral tips in a blue pot beside a smaller plant in ochre glaze" width="448">

[DeskPlant](examples/workshop/lib/plant.rg) stands 269 mm tall. A flat clay foot rests at Y = 0. Allow a 130 mm radius for the leaves as the plant turns. The [scene](examples/workshop/botanical.rg) uses the same recipe twice and scales the ochre plant to 64% of its original size.

```riffglass excerpt=examples/workshop/botanical.rg
use "lib/plant.rg"
input Plant: Mesh = DeskPlant()
input Sprout: Mesh = DeskPlant(fine = false)
input Ochre: Mesh = DeskPlant(fine = false, pot = "#e88820")
```

Omit `pot` for indigo glaze with a terracotta foot and lip. A hex color covers the whole pot with a lightly mottled finish. The ivory rings stay separate. Six names select the `pot`, `rings`, `soil` and three layers of leaves (`rosette`, `crown`, `bud`). The leaves use vertex colors and a clear coat. No image files are needed.

In a [model plan](javascript-api.md#start-from-an-editable-prop), `{"parts":[{"id":"jade","recipe":"DeskPlant","args":{"pot":"#e88820"},"at":[0,0,0]}]}` adds a glaze control named `cfg_jade_pot`. Omit `pot` to keep the original finish without that control.

To export both detail levels, turn the plant and render the still, use a fresh directory from the repository root.

```sh
mkdir plant-study
cp -R docs/examples/workshop/lib plant-study/
cp docs/examples/workshop/riffglass*.json plant-study/
cp docs/examples/workshop/botanical.rg plant-study/main.rg
node bin/riffglass.mjs build --project plant-study
node bin/riffglass.mjs render Turntable --project plant-study --size 448x448 --glb
node bin/riffglass.mjs render Botanical --project plant-study --size 448x384 --frame 0
```

The two models in `plant-study/build/` have six glTF primitives each. `plant.glb` uses 5,728 triangles and `sprout.glb` uses 2,336. Open `turntable.scene/448x448/clip-000000-000096.glb` in a glTF viewer to play the four-second turn. The plant rotates 3.75° per frame and holds its last displayed pose through the final key. The GLB includes the camera and sun. The environment, panel lights and display grading are specific to the Riffglass render.

The [tests](../test/workshop-plant.test.mjs) check playback and colors in Three.js, contact between each leaf and the soil, and clearance between all 66 pairs of leaves.

## Render the desk

```sh
node bin/riffglass.mjs render Workshop --project "$project" --size 1104x828 --frame 0
node bin/riffglass.mjs render Workshop --project "$project" --size 1104x828 --frame 0 --glb
node bin/riffglass.mjs render AfterHours --project "$project" --size 768x432 --glb
```

The first command prints the PNG path for the daylight still. It uses 32 samples per pixel, two bounces, a fixed seed and denoising. On the shared test machine that took 28 min 52 s with one CPU worker. Try `--size 256x192` for a faster draft. [`catalogueView` and `workshopLight`](examples/workshop/lib/set.rg) set a perspective camera around a target and add the warm sun, sky and softboxes.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="examples/workshop/after-hours.jpg">
  <img src="benchmarks/demos/workshop/after-hours.webp" width="512" alt="At dusk a drawer slides open under the lamp. The camera arcs over a blue celestial chart.">
</picture>

[Watch the film with sound](benchmarks/demos/workshop/AfterHours.mp4) · [Scene, camera and score](examples/workshop/night.rg) · [Verification](benchmarks/demos/workshop/verification.json)

A print on `drawer2/sheets` moves into the beam of the desk lamp. Synthesized clicks mark frames 30 and 54 as the drawer starts and stops. The 12 fps preview above is silent. To render the 24 fps film, install FFmpeg and set `RIFFGLASS_CHROME` to the path to Chromium.

```sh
node bin/riffglass.mjs render AfterHours --project "$project" --size 768x432 \
  --renderer webgl --chrome "$RIFFGLASS_CHROME" --spatial 2 --temporal 2 --shutter 144
node bin/riffglass.mjs verify-film build/after-hours.768x432.aa2.t2-s144.webgl.video.manifest.json \
  --project "$project" --compare --json
```

Match the visible lamp’s foot position, yaw and dimensions to `withArcLight` on a lit scene. For a unit-scale lamp it places a shadow-casting spotlight 4 mm below the diffuser. In raster views the glowing material alone lights only its own surface.

## Choose a GLB profile

The build writes the five GLBs, collision boxes, sprite atlases and manifests under `build/`. Set `fine = false` on the four curved recipes for fewer segments. Set `grouped = true` on the cup to share the four pencil finishes using vertex colors. This replaces individual pencil keys with one `pencils` key. The table compares the shipped settings with both changes applied. Compact curves can show facets in close-ups. Primitive counts describe the GLB structure. Actual draw calls depend on the viewer and render passes.

| File | Triangles | glTF primitives | GLB bytes |
| --- | ---: | ---: | ---: |
| `lamp.glb` | 10,500 → 3,100 | 10 → 10 | 229,448 → 73,956 |
| `cabinet.glb` | 5,188 → 1,908 | 25 → 25 | 237,544 → 123,960 |
| `cup.glb` | 4,192 → 2,528 | 41 → 5 | 153,620 → 96,388 |
| `book.glb` | 2,740 → 1,012 | 5 → 5 | 97,224 → 38,664 |
| `pencil.glb` | 108 → 108 | 5 → 5 | 7,364 → 7,364 |
| **Total** | **22,728 → 8,656** | **86 → 50** | **725,200 → 340,332** |

For separate editable groups run `node bin/riffglass.mjs build Cabinet --editable --project "$project"`. This replaces `cabinet.glb`. Play its 600 ms `open` action once or set the `slide` shape weight. Weight 0 starts at the authored opening. Weight 1 extends the top drawer by two thirds of its tray depth from closed. Merged cabinets share the same shape weight. Use separate scene objects for independent control. The seven `drawer3/*` parts travel together. A regular rebuild restores the single-mesh version.

Components have closed edges and outward winding in the tested builds. Assemblies contain touching or overlapping pieces. Collision files approximate each piece with a box and keep the initial pose. GLB retains the geometry and finishes but loses recipe controls. Scene GLBs include the camera and punctual lights. Recreate audio, rectangle lights, environment, shadows and display effects in the receiving application. [Format limits](formats.md)

## Measurements

On a shared AMD EPYC 7763 running Linux x64 and Node.js 24.22.3, [three trials](benchmarks/demos/workshop/metrics.json) gave median wall times of **4.42 s** to build all five full models with atlases and collision data and **2.34 s** for compact models. Rechecking cached outputs took 0.71 s and 0.49 s respectively. The 1,278,031-byte offline gallery took 2.37 s to package. Browser frame rates were outside this test.

Three.js r187 and Blender 4.3.2 matched the part and triangle counts of all ten models. Imported bounds agreed within 1 µm. Blender stored the cup colors as 8-bit face-corner data. The grouped pencil palette survived that conversion. Khronos glTF Validator reported zero errors, warnings or informational messages.

**Film delivery** took 37 min 10 s on Chromium 159 using Mesa llvmpipe with one thread. One of 96 frames was already cached. Comparing the decoded H.264 to all source PNGs yielded mean SSIM 0.9924 and minimum 0.9898. The stereo AAC mix measured −21.88 LUFS and peaked at −6.96 dBTP. These figures describe encoding fidelity to the rendered frames.

### What changed after an edit?

The script applied three successive control edits. It rebuilt five models and the offline gallery as needed, then requested a 128 × 96 daylight still and frame 42 at 160 × 90 from the night film. All eight outputs matched fresh builds byte for byte.

| Edit | Rebuilt | Build time with reuse / fresh | Both preview requests with reuse / fresh |
| --- | --- | ---: | ---: |
| Cobalt lamp | Lamp and daylight still | 2.19 / 3.41 s | 27.53 / 34.91 s |
| Pencil seed 792 | Cup and daylight still | 1.98 / 3.81 s | 33.47 / 29.46 s |
| Drawer 84% open | Daylight still | 1.16 / 2.89 s | 31.11 / 16.39 s |

The JSON records one trial per edit with separate times for project loading and control changes. The gallery and film use their own recipe settings. Both stayed cached. Reusing model files saved time in each case. Preview timing varied considerably under load and two runs were slower. The expensive daylight frame had to be traced each time.

The 568-byte organizer plan took 226 tokens against 4,517 for its 11,875-byte generated source. Revision-checked control arguments took 98–104 tokens against 1,215–1,222 for equivalent whole-module replacement arguments. These counts use `o200k_base` on the files or JSON arguments alone. The script uses no model and excludes discovery, responses, retries and chat history.

### Repeat the checks

```sh
node --test test/workshop*.test.mjs
node benchmarks/workshop.mjs --runs 3 --blender blender --edits
```

Set `RIFFGLASS_MEDIA_TEST=1` for the FFprobe decode check and `RIFFGLASS_CHROME` for the offline browser test. Omit `--blender blender` to skip that importer. Pass `--tokens DIR` with a directory containing `node_modules/js-tiktoken` version 1.0.21 to include token counts.

[Benchmark source](../benchmarks/workshop.mjs) · [Geometry and import tests](../test/workshop.test.mjs) · [Media checks](../test/workshop-media.test.mjs)
