# Programmable materials

A `Field` is one number per surface point. A `ColorField` holds three in linear RGB. A `Surface` groups color with optional metalness, roughness and emission. Expressions can be shared across channels. Here a single noise pattern influences all three material maps.

```riffglass
const u = fieldInput("u")
const v = fieldInput("v")
const clock = fieldInput("time")
const band = u.scale(3).subtract(v).add(clock).wave()
const mist = noiseField(u.scale(12), v.scale(9), 37)
const factor = band.smoothstep(0.2, 0.7).multiply(mist)
const shine = colorField("#c28046").mix(colorField("#1675ab"), factor)
const look = surface(shine).withMetallic(factor).withRoughness(mist.scale(0.6, 0.15))
    .withEmission(colorField("#fbbe6f").multiply(band))
input paint: Texture = bakeSurface(look, 256, time = 125ms)
input detail: Texture = bakeSurface(look, 256, "surface", 125ms)
input glow: Texture = bakeSurface(look, 256, "glow", 125ms)
const Cube = box(1m, 1m, 1m).paint("#ffffff").material(1, 1)
    .withTexture(paint).withSurfaceMap(detail).withGlowMap(glow)
export Cube to "cube.glb"
```

## Live surfaces

Assign a `Surface` to a mesh with `.withSurface(look)` and put that mesh in a lit `scene3d`. This example changes the finish as a function of time, the point's height in the world, and its angle to the camera.

```riffglass
const phase = fieldInput("time").scale(0.25)
const stripe = fieldInput("y").scale(2).subtract(phase).wave()
const rim = fieldInput("facing").oneMinus().power(3)
const enamel = colorField("#113763").mix(colorField("#30dcca"), stripe)
const look = surface(enamel.mix(colorField("#efe5ae"), rim))
    .withRoughness(stripe.scale(0.4, 0.12)).withMetallic(fieldValue(0.4))
const gem = roundedBox(1m, 1m, 1m, 0.22m).withSurface(look).clearcoat()
const home = point3(0m, 0m, 0m)
const lens = perspective(point3(1m, 1m, 3m), home, 38deg)
const stage = scene3d([object3d("gem", gem, home)], lens).lit(point3(1m, 3m, 2m))
video Stripe { sequence [sceneShot(stage, 4s)] }
export Stripe to "stripe.mp4" at 24fps
```

The graph is evaluated on the visible surface in WebGL2, software and the path tracer. Programs store instructions, references to earlier results and numeric constants. The same checked instructions generate GLSL and WGSL. Numeric parameters are uniforms, so changing those alone can reuse the shader.

- `u` and `v` read the coordinates used for the base color before sampler wrapping. `x`, `y` and `z` give world position in meters. `nx`, `ny` and `nz` give the world normal before the relief map. `facing` is the clamped dot product of that normal with the direction to the eye. A value of 1 means straight on.
- In games, `time` advances with simulation ticks. A recorded window holds the same tick until the next one unless you use `.interpolated()`. In shots the clock follows scene time, including each shutter sample. Pausing and seeking back to the same time reproduces the same material.
- `.withSurface()` starts from white. A later `.paint()` and an existing base texture multiply the field color. Material properties set by the graph replace their constant factors. Other properties, including clear coat and glass, carry over. Texture maps still scale the result.
- Emission can use coordinates, position and time. Keep the normal and view inputs for other channels so the light a surface sends toward nearby objects is independent of the camera. In the path tracer these surfaces act as area lights. Direct raster lighting does not simulate that bounce.
- For `rally()` and `showcase()`, use an explicit texture bake. Live fields require a lit stage or shot.

## Building fields

- `fieldValue(number)` is a scalar constant. `fieldInput("u")` and `fieldInput("v")` read texture coordinates. `fieldInput("time")` reads seconds. `noiseField(x, y, seed = 0)` mixes neighboring values on an integer grid with smooth interpolation. Scale the inputs to change its frequency. The seed is an integer from 0 to 65504.
- For arithmetic use `a.add(b)`, `.subtract(b)`, `.multiply(b)`, `.min(b)`, `.max(b)` with other fields, or `.scale(factor, bias = 0)` with plain numbers. `.oneMinus()` gives 1 − a. `.abs()` and `.fract()` take the absolute and fractional parts. `.power(exponent)` raises the nonnegative part to a constant in (0, 64].
- `.saturate()` clamps to [0, 1]. `.smoothstep(low = 0, high = 1)` moves smoothly from 0 to 1 over two increasing edges. `.wave()` is ½ + ½ sin(2πa), one cycle per unit. `.mix(other, amount)` interpolates using a field clamped to [0, 1].
- `colorField("#ff601c")` decodes sRGB. `rgbField(red, green, blue)` takes three linear fields. Colors support `.red()`, `.green()`, `.blue()`, `.add(color)`, `.tint(color)`, `.multiply(field)` and `.mix(color, amount)`. All mixing happens in linear light.
- `surface(color)` accepts `.withMetallic(field)`, `.withRoughness(field)` and `.withEmission(color)`. Color, metalness and roughness clamp to [0, 1]. Emission may exceed 1. A live program supports 96 distinct instructions including constants. Equal subexpressions share one slot. Intermediate computations are single precision, bounded to ±65504.

### Radial finishes

Use `x.hypot(y)` for a distance and `y.atan2(x)` for an angle in radians from the positive X axis. The angle at the origin is zero. The negative X axis returns π even for a negative zero Y. Divide by 2π for a turn, or multiply by the number of repeats divided by 2π. `a.divide(b)` returns zero when |b| is below 10⁻²⁰. The usual ±65504 limit applies.

This pattern cuts 36 curved flutes through concentric rings. Use the finish directly or bake the texture and relief for an exported model.

```riffglass
const dx = fieldInput("u").scale(2, -1)
const dy = fieldInput("v").scale(-2, 1)
const radius = dx.hypot(dy)
const flutes = dy.atan2(dx).scale(5.72957795).add(radius.scale(1.4)).wave()
const rings = radius.scale(18).wave()
const etch = flutes.multiply(rings).multiply(radius.smoothstep(0.03, 0.18))
const lacquer = colorField("#07142b").mix(colorField("#2ca8ba"), etch)
const finish = surface(lacquer).withRoughness(etch.scale(0.22, 0.21))
input reliefMap: Texture = relief(bakeSurface(finish, 512), 1.2)
const Plaque = box(1m, 1m, 0.1m).withSurface(finish).withNormalMap(reliefMap)
export Plaque to "plaque.glb"
```

## Automatic GLB export

A model target freezes at zero seconds in its own coordinate system. A GLB frame freezes the camera, pose and material clock for that frame. A standalone mesh with a `facing` input needs a camera, so export a frame of a lit scene. An animated GLB can preserve UV-only graphs as static maps. Use `--frame` for graphs that read time, world or view inputs.

For fields within a single UV square the exporter shares 256 × 256 images between identical programs. Layering existing color or material textures, using additional layouts, or reading world or view inputs produces a 512 × 512 surface atlas. Spatial fields can give identical meshes different colors at distinct poses. In that case each pose gets its own atlas. The original normal image keeps its own coordinates. Bright emission uses an sRGB image with a linear multiplier in `KHR_materials_emissive_strength`.

A bake is a finite-resolution snapshot. Check the result at the intended camera distance, especially for very fine stripes, slender triangles or a large number of charts. The manifest's `surfaceBake` reports the time, numbers of shared patterns and atlases, unique generated images, and decoded bytes. The model or shot retains its live fields in Riffglass. Other GLB readers need only the standard images and material extensions.

## Explicit texture bakes

`input picture: Texture = bakeSurface(look, size = 256, map = "color", time = 0s)` samples texel centers in a square of 16 to 1024 pixels per side, in powers of two. It accepts UV and time inputs. A bake can use up to 512 distinct instructions. The evaluator computes one row at a time and reuses every result independent of v across the image. This gives patterns more room for details while keeping the 96-instruction limit on live shaders. Combine pieces of the same image with [`mesh.uvRegion()`](language.md). The project stores the bake in the offline game so it can run without source files. Use `relief(picture, strength)` for a tangent-space normal map.

- `"color"` and `"glow"` encode the color and emission respectively as 8-bit sRGB. A glow map requires an emission expression. Values above 1 clip in the texture. To keep bright highlights divide the emission by your maximum before baking and use that maximum as the material's emissive strength.
- `"surface"` writes linear roughness to green and metalness to blue. Unspecified channels are 1. Choose white paint and material factors of 1 to apply the maps at their full values.

## Vertex colors

Give a mesh a color gradient without a texture. This bead goes from midnight blue at its base to warm gold at the top. The dots on the equator are separate pieces with the same finish. All fit in one GLB draw.

```riffglass
const height = fieldInput("y").scale(0.5, 0.5)
const glaze = colorField("#071630").mix(colorField("#f99c47"), height.smoothstep(0.22, 0.96))
const bead = sphere(1m, 48).smooth(62deg).vertexColors(glaze)
const dot = sphere(0.058m, 12).paint("#ffe5c4").smooth(74deg)
const ring = merge(range(18).map(i => dot.at(1m, 0m, 0m).rotate(0deg, 20deg * i, 0deg)))
const Ember = merge([bead, ring]).vertexColors().material(0.35, 0.31)
export Ember to "models/ember.glb"
```

`mesh.vertexColors(color, time = 0s)` evaluates a `ColorField` once at every face corner. It replaces earlier paint and vertex colors. Use mesh coordinates, normals, the primary UV layout or a time from 0 to 3,600 seconds. A vertex has no camera, so `facing` is unavailable. The colors stay attached during skinning, morphs and transforms. Subdivision interpolates existing colors. Apply paint after subdivision to sample the field more densely.

`mesh.vertexColors()` with no field moves the current paint into the vertices, multiplying any existing vertex colors. The base tint becomes white. This can join pieces that share the same finish, textures, mapping, opacity and part key. Calling `.paint()` afterwards tints the result. `.withoutVertexColors()` removes the vertex layer and keeps the current base tint. Apply colors after Boolean cuts or `simplify()` since they change the corners.

Each triangle interpolates the three linear RGB values with perspective correction. The result multiplies base paint, color texture and any live surface color. It leaves emission and material factors alone. A sharp edge can have two different colors at the same point. Large, smooth changes work well on a coarse mesh. For tiny lettering or a moving pattern, use a texture or live surface. Rasterized glass shadows use the mean corner color per part.

[Compare Pip in Three.js](benchmarks/README.md#vertex-paint-on-pip) to see how this affects file size and draw calls.

## Joint weights

Use a field to bind each vertex of a skinned mesh. This example gives the lower part of a sleeve to one joint and the top to another. A smooth curve over half a metre spreads the elbow bend.

```riffglass
const armature = skeleton([
    joint("shoulder", point3(0m, 0m, 0m)),
    joint("elbow", point3(0m, 1m, 0m), "shoulder")
])
const turn = jointMotion(2s, [
    jointKey(0s, "elbow"), jointKey(1s, "elbow", roll = 85deg), jointKey(2s, "elbow")
])
const above = fieldInput("y").smoothstep(0.75, 1.25)
const Sleeve = revolve([
    point2(0m, 0m), point2(0.17m, 0m), point2(0.14m, 0.75m),
    point2(0.14m, 1m), point2(0.13m, 1.25m), point2(0.11m, 2m), point2(0m, 2m)
], 20).smooth().skinned(armature)
    .withWeights([influence("shoulder", above.oneMinus()), influence("elbow", above)])
    .withClip("turn", turn)
export Sleeve to "sleeve.glb"
```

Each `influence(joint, weight)` uses a scalar program of up to 96 instructions. Read `x`, `y` and `z` in metres at rest, relative to the mesh origin, or `u` and `v` in the primary layout before map repeats or transforms. Two face corners at the same position can have different weights across a UV seam. Match the values across a seam to avoid pulling a surface apart. A constant like `fieldValue(1)` attaches a piece to one joint.

Two parts can occupy the same position at a hinge and still move independently. Name them before merging, bind the body, then replace just the selected weights. `part` matches one complete key, including any namespace. An empty key selects the entire mesh. A missing nonempty key gives RG430.

```riffglass
const origin = point3(0m, 0m, 0m)
const hinge = skeleton([joint("case", origin), joint("lid", origin, "case")])
const lower = box(1m, 0.4m, 0.6m).at(0m, -0.2m, 0.3m).namedPart("base")
const upper = box(1m, 0.1m, 0.6m).at(0m, 0.05m, 0.3m).namedPart("top")
const opening = jointMotion(2s, [
    jointKey(0s, "lid"), jointKey(1s, "lid", pitch = -95deg), jointKey(2s, "lid")
])
const Box = merge([lower, upper]).skinned(hinge)
    .withWeights([influence("case", fieldValue(1))])
    .withWeights([influence("lid", fieldValue(1))], part = "top")
    .withClip("open", opening)
export Box to "box.glb"
```

Specify each joint at most once. The compiler clamps each result to [0, 1]. Every selected corner must have a positive contribution. The four strongest survive, with ties resolved in skeleton order. Their weights are divided by their sum. Other parts keep their previous weights, including automatic and imported bindings. The stored numbers travel with the mesh into a game take, a movie or an animated GLB. No weight program runs during a draw.

## Shape an asset with fields

`mesh.displaced(amount, field, subdivide = 0, time = 0s)` pushes each point along its angle-weighted normal. `mesh.warped(amount, x, y, z, subdivide = 0, time = 0s)` offsets along three axes. Both accept signed fields, including values outside 0–1. Each component is a multiplier of the length `amount`. For example, the following asset starts with a smooth, low-resolution sphere. Two rounds of triangle subdivision provide enough vertices to show the grain in its silhouette.

```riffglass
const x = fieldInput("x")
const y = fieldInput("y")
const z = fieldInput("z")
const grit = noiseField(x.scale(3).add(z), y.scale(4).subtract(z), 72)
const rock = sphere(1m, 16).scale(1.4, 0.67, 1)
    .displaced(0.17m, grit.scale(2, -1), subdivide = 2)
    .smooth(55deg).paint("#a18e68")
export rock to "stone.glb"
```

- The coordinates belong to the mesh at the point of the call, after any earlier transforms. `u` and `v` read the first UV set. `nx`, `ny` and `nz` use the geometry normal. `time` samples one instant between 0 and 3600 seconds. For animated motion, use several results as compatible `.withShape()` targets. There is no camera input.
- Each subdivision splits each triangle into four by linear interpolation. Use 0–4 rounds. The mesh can have at most 131,072 final triangles, with 4,096 per named part. The evaluator charges for the number of triangles and field instructions. Each call accepts up to 96 shared field instructions. Keep `amount` within ±1,000 m and respect the normal mesh size limits.
- Corners sharing a position move together, even across material boundaries and UV seams. Offsets from different UVs at a seam are averaged by corner angle. Both UV sets survive and the result includes the new positions in GLB exports. Stored normals and tangents are discarded. Apply `.smooth()` for continuous shading.
- Deform before adding a skin, morph targets or waves. Keep the shift small relative to the local curvature and triangle size. Exact collapses are diagnosed. The operation does not detect self-intersections or inverted faces.

## Terrain from a function

[Switchback](examples/switchback.rg) follows a valley through sixteen independently drawn tiles. The same `Field` expression supplies the elevation grid and the colors of the rock. Move the meander or change the noise seed and both update.

```riffglass excerpt=examples/switchback.rg
const brook = v.scale(1.1, -0.1).wave().scale(0.39, 0.31)
const sides = u.subtract(brook).abs().smoothstep(0.02, 0.28)
const cliffs = ridge.scale(-0.62, 0.77).add(rock.scale(2.1))
const exitBank = v.scale(-1, 0.12).smoothstep(0, 0.12)
const y = sides.mix(fieldValue(1), exitBank).multiply(cliffs).add(v.scale(0.09))
const land = y.heightField(48m, 64m, 11m, 129, 129)
```

`pattern.heightField(width, depth, height, columns = 65, rows = 65, time = 0s)` samples a scalar at each vertex and stores the clamped 0–1 value as a 32-bit float. Multiply by the signed `height` to get elevation. This path preserves a 3 mm difference across a 30 m range [in the precision test](../test/terrain.test.mjs). The [image form](language.md) reads sRGB byte values. Both produce a `HeightField` and share the same mesh, query and [walker](collision.md#walking-on-terrain) operations.

Each axis takes 2–512 vertices. Both endpoints are present. `u` runs from 0 to 1 along X and `v` along Z. `x` and `z` are metres from the field centre before translation, `y` is zero, the normal is up and `facing` is one. The time input is fixed when you build the grid. Put the grid in a constant so game ticks can reuse it.

### Vary detail without opening cracks

`land.patch(column, row, across, along, stride = 1)` returns a mesh in field coordinates. Start at a zero-based vertex and count **cells** across and along. A 129 × 129 grid therefore has 128 × 128 cells. At stride one a patch uses exactly the same faces as `land.mesh()`. Every patch keeps the UV layout of the whole field.

For coarser interiors, supply a stride of 2–511. Short final cells are fine. Both sides keep every original boundary vertex and its full-resolution normal, even if their strides differ. Two 32 × 32 patches can meet directly with 2,048 triangles in one and 224 in the other at stride four. Keep the full grid near the player. Collision always follows the full surface, and a coarse interior can visibly depart from it.

[Object detail](scenes.md) uses camera distance to the object's origin. In `block`, shift the mesh by the negative tile centre, then place the object at that centre. This gives each tile its own distance without moving the landscape.

```riffglass excerpt=examples/switchback.rg
let pivot = land.surfaceAt(x, z).at
let near = block(i * 32, j * 32, 1, pivot)
let middle = block(i * 32, j * 32, 2, pivot)
let far = block(i * 32, j * 32, 4, pivot)
let piece = object3d("patch" + text(i + 4 * j), near, pivot)
    .withDetail(26m, middle).withDetail(45m, far)
```

Render one view from the repository root with dependencies installed.

```sh
node bin/riffglass.mjs init valley --template stage
cp docs/examples/switchback.rg valley/main.rg
node bin/riffglass.mjs render Switchback --project valley --frame 40 --preset proxy
```

## Trails across a slope

`heightField.trail(points, width, lift = 0.01m)` returns a mesh for tire marks, paths and painted course lines. Give it two to 256 `Point3` values. It uses their X and Z coordinates, so a character can leave a mark directly from the positions in a replay. Split the list when the character jumps.

```riffglass
const rolls = fieldInput("z").scale(0.16).wave()
const ground = rolls.heightField(12m, 18m, 1.6m)
const path = [
    point3(-3m, 0m, 8m), point3(-2m, 0m, 3m),
    point3(2m, 0m, -2m), point3(3m, 0m, -8m)
]
const border = fieldInput("u").scale(2, -1).abs().smoothstep(0.8, 0.83)
const chalk = colorField("#33586a").mix(colorField("#ffeaae"), border)
input marks: Texture = bakeSurface(surface(chalk), 128)
const track = ground.trail(path, 1.2m).withTexture(marks).smoothTextures().castsShadow(false)
const course = merge([ground.mesh().paint("#b5cfdf"), track])
export course to "course.glb"
```

- The strip is clipped to the grid. Each piece follows a triangle of the full terrain, including its shading normals. Draw those tiles at stride one under the strip. The strip has no collision response.
- Measure `width` in the horizontal plane (0.001–1000 m). Consecutive points at the same X and Z merge. Tight bends taper to keep the inside edge from folding. Split a path where it reverses. Separate crossings can overlap.
- `lift` offsets the strip vertically by 0–10 m. Zero is useful for export. Use a positive value for drawing to avoid depth flicker.
- The texture runs from left to right across the strip in `u` and from beginning to end in `v`, proportional to horizontal distance along the path. Clipping at the edge of the field preserves those coordinates.
- A strip must touch enough ground to form at least one triangle. The limit is 65,536 triangles. Reuse static paths as constants. For a moving trail keep a short history of recent positions.
