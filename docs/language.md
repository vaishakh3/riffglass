# Riffglass 0.1 language and toolchain

Riffglass compiles project source into a typed evaluation plan. The CLI and the standalone browser player share the expression evaluator, fixed-tick race runtime and software renderer. Syntax and data layouts are provisional in the 0.x series. The [specification](specification.md) defines the grammar, scope, numbers, evaluation order, termination, and versioned formats.

## Projects and modules

`riffglass.json` declares project format `1`, the entry `.rg` file and any local package dependencies. `riffglass.lock.json` pins the toolchain and verified package archives. Relative `use` paths resolve from the declaring file. `use "@package-name"` imports the package's entry module. A module can reference its own declarations and direct imports marked `pub`. Ambiguous public names and dependency cycles are errors. A module ID is its normalized path in the local project or locked package. A declaration ID appends `#` and its source name. [Package authoring and offline builds](packages.md)

The entry module maps a `Mesh` constant, `game`, or `video` to a delivery path with `export Name to "path.ext"`. Supported suffixes are `.glb`, `.html`, and `.mp4`. An MP4 export accepts `at 30fps` or `at rate(30000, 1001)` and defaults to 30 fps. Output paths are relative to `build/`. Use portable filenames. The CLI confines input and output paths to the project.

`riffglass check` compiles all declarations and export settings. `riffglass check Name` also evaluates the named target and its reachable inputs. Building a game therefore works before a film’s first take has been captured. Exit status `0` means success, `1` means project or execution failure, and `2` means invalid CLI usage. `--json` diagnostics carry a code, message, notes, and a source location when available.

`riffglass check` also warns of a local, a constant, a function or a function's parameter that nothing uses, as `warning RG801 main.rg:18:9  The local spare is never used.`, and in `warnings` with `--json`. A warning does not change the exit status. A name that starts with `_`, anything `pub`, and anything inside a package is not reported; neither is an unused parameter. A `use` line whose module supplies no name the file uses is `RG802`. A `var` that is only assigned is reported as `assigned and never read`, unless an assignment reads it, as `count = count + 1` does.

`riffglass fmt` formats the entry module and its local imports using four-space indentation. It also makes the spaces within a line regular: one after a comma or colon, one each side of `=`, `->`, `==`, `!=`, `<=`, `&&`, `||`, `+`, `*`, `/` and `%`, none inside `( )` and `[ ]` or around a dot, one inside `{ }`. Brackets opened on one line indent what follows by one step. Spaces around `<`, `>`, `>=` and `-` are left as written apart from runs of several, and so is the gap before a comment; line breaks never change. `riffglass fmt path/to/source.rg` formats one file. Both forms accept `--check` for a read-only check that exits `1` when a selected file needs formatting. Use `--json` to get the list of selected and changed files. The formatter checks syntax and preserves comments, string literals, and the file’s line-ending style. Installed package snapshots are read-only.

## Declarations and values

| Declaration | Use |
| --- | --- |
| `const name [: Type] = expression` | An immutable value evaluated on demand and reused within the current job |
| `fn name(args) -> Type { … }` | A typed named function |
| `asset name(args) -> Mesh { … }` | A pure, reusable procedural mesh recipe |
| `record Name(fields)` | A nominal type with named fields and optional defaults |
| `enum Name { Variant, Payload(fields) }` | A nominal choice with typed payloads |
| `event Name(fields)` | A typed capture schema |
| `sound Name = tone(…)` or `sound Name = soundFile(…)` | An immutable audio asset for games, takes and film scores |
| `on Name(args) { … }` or `rule Name(args) { … }` | A simulation rule with typed `emit Name(…)` |
| `system Name(state: State, input: WorldInput) -> State { … }` | A fixed-tick transition that returns the next record and may emit typed events. Grid systems use `GridInput`. |
| `input name = takeFile("takes/file.take")` | An immutable build input resolved by the host |
| `input name: Media = mediaFile("media/objects/<sha256>.rgmedia")` | An immutable source materialized by `riffglass ingest` |
| `input sign: Mesh = textMesh("NORTH", 0.4m, 0.04m)` | Raised lettering baked from shaped font outlines |
| `input name: Mesh = meshFile("models/name.glb")` | Static triangle geometry read from a project GLB file |
| `input name: View3D = viewFile("models/name.glb", "Camera")` | A camera stored in a project GLB file, as a view |
| `input rig: LightRig = lightsFile("models/name.glb")` | Active directional, point and spot lights, including transforms inherited from parent nodes |
| `input name: Texture = textureFile("media/objects/<sha256>.rgmedia")` | A pinned opaque image for mesh materials |
| `input name: Texture = skyFile("sky.hdr")` | A Radiance picture of light for `withSkyImage()`, see [scenes](scenes.md) |
| `game Name = rally(…)` | A runnable time-trial target |
| `game Name { … }` | A grid or 3D game with authored state, input rules and drawing |
| `video Name { … sequence [clips] }` | A seekable timeline target |

Identifiers are ASCII words. Strings use double quotes and JSON string escapes. `//` begins a line comment. Whitespace and newlines are interchangeable. Optional semicolons can terminate statements and declarations. Expressions include literals, names, lists, named calls, receiver methods and fields, unary operators, and binary operators. Lists support trailing commas. A typed context supplies the element type for an empty list.

`let` infers the local type or checks an explicit annotation. Use `var` for a local that can be reassigned without changing its type. An assignment in a nested block updates the enclosing `var`. Parameters, `let`, record fields, and list elements are immutable. `if` and `while` require a `Bool`. `for item in list` iterates in list order. `for hit in run.events<Strike>()` visits recorded events in capture order. Evaluation budgets also apply to loops. Functions and asset recipes return on every branch. Video blocks terminate with `sequence`. A caller supplies arguments left to right. Positional arguments precede named arguments. Missing defaults evaluate in parameter order and can refer to earlier parameters.

| Literal or type | Representation |
| --- | --- |
| `Int`, `Float` | Safe integers and finite binary64 scalars. An integer can widen to a float. Division of two scalars produces a float. |
| `3m`, `30deg`, `20px` | Typed lengths in meters, angles in degrees, and pixels |
| `2s`, `240ms`, `30fps` | Exact rational times and frame rates |
| `Bool`, `String`, `EntityId` | Booleans, text, and stable game entity bindings |
| `List<T>` | Ordered values with a checked element type |
| `Option<T>` | `Some(value)` or `None` |
| `Result<T,E>` | `Ok(value)` or `Err(error)` |

Records and enums use nominal identities. Two types with identical fields remain distinct. Use the record name to construct a record and `value.field` to read a field. Construct variants with the qualified name, such as `Mode.Racing(lap = 2)`. A `match` block covers each variant exactly once. Patterns bind payload fields in order and use `_` to discard a field. `Option.Some(value)` can infer its type. `Option.None()`, `Result.Ok(value)`, and `Result.Err(error)` take their type from the expected type at the call site.

`==` and `!=` compare two values of one type all the way down: records field by field, enum values by variant and payload, lists item by item in order, and `Option` and `Result` by what they hold. So `found == Option.None()`, `state.cells == before.cells` and `a == b` for two records all work. A type that holds something without equality (a mesh, a clip, a store, a type parameter not limited to `Equal`) cannot be compared and is `RG207`. Each list item compared counts toward the evaluation budget. `<` and the other ordering signs stay for numbers and quantities.

Arithmetic checks units. Compatible quantities can add or subtract. Multiply or divide a quantity by a scalar. Dividing matching quantities yields a scalar. Boolean `&&` and `||` short-circuit. Equality supports scalars, quantities, text, booleans, and IDs. Ordering supports scalars and matching quantities. Unsafe or non-finite arithmetic fails evaluation. The compiler diagnoses incompatible units with both operand locations.

### Generic functions

A function can name type parameters after its name. Each call infers them from its arguments, so a call never spells them out.

```riffglass
fn firstOr<T>(items: List<T>, fallback: T) -> T {
    match items.at(0) {
        None { return fallback }
        Some(item) { return item }
    }
}

const Fastest = firstOr([41, 39], 0)
```

The compiler checks the body once, with each type parameter as an opaque type. A value of type `T` can be stored, passed, returned, and placed in `List`, `Option`, and `Result`. It has no fields, operators, or equality, so `a + b` on two `T` values is `RG207`. Writing `T: Equal` gives it `==` and `!=`: `fn contains<T: Equal>(items: List<T>, wanted: T) -> Bool` may compare an item with `wanted`, and a call with a type that cannot be compared, such as `Mesh`, is `RG207`. `Equal` is the only limit there is. A call whose arguments leave a type parameter open takes it from where the value is going, such as a `const` or parameter with a written type; a call that still cannot infer one is `RG203`. Arguments that disagree, such as `firstOr([1, 2], "three")`, are `RG204`. An `Int` argument widens to `Float` when another argument for the same parameter is a `Float`. A type parameter cannot reuse the name of a built-in type or a visible declaration. Functions, records and enums accept type parameters; only a function's can be limited. Assets and systems accept none.

### Generic records and enums

A record or an enum can name type parameters the same way. Building one infers them from the fields or the payload. A written type names them: `Pair<String, Length>`, `Slot<Int>`.

```riffglass
record Pair<A, B>(first: A, second: B)
enum Slot<T> { Empty, Full(item: T) }

fn orElse<T>(slot: Slot<T>, fallback: T) -> T {
    match slot {
        Empty { return fallback }
        Full(item) { return item }
    }
}

const Size = Pair("wide", 2m)
const Spare: Slot<Length> = Slot.Empty()
const Width = orElse(Spare, Size.second)
```

`Size.second` is a `Length`. A variant with no payload, such as `Slot.Empty()`, says nothing about `T`, so it needs a written type where it is going; without one it is `RG203`. A written type must give every type parameter: `Pair<Int>` and a bare `Pair` are `RG203`. `Pair<Int, Int>` and `Pair<Int, String>` are different types, in game saves too. A whole number fits a `Float` parameter, as elsewhere. Recipes, systems, events and messages take no type parameters.



Recipes, timing and game rules evaluate with declared inputs. The compiler traces prohibited effects through functions and modules. Calls to `takeFile` and `mediaFile` are allowed through an `input` declaration, which a video can reference. Textures use a separate typed input that assets and scenes can share. `wallClock()` is a diagnostic fixture for a prohibited host effect. The evaluator supports the built-in operations listed here.

### Functions that call themselves

A `fn` or an `asset` recipe may call itself, or two of them may call each other. This is how a value shaped like a tree is built or walked:

```riffglass
enum Tree { Leaf(weight: Int), Branch(left: Tree, right: Tree) }

fn total(tree: Tree) -> Int {
    match tree {
        Leaf(weight) { return weight }
        Branch(left, right) { return total(left) + total(right) }
    }
}
```

At most 64 calls can be running inside one another; one more is `RG303`. That is deep enough for any tree that fits in the evaluation budget, and not for stepping through a long list one call per item: use `for` for that. Every call still spends the evaluation budget, so a recursion that never stops ends with `RG303` as a loop would. A mesh operation spends the budget too, one unit for every 8 faces of the mesh it is called on, and a built-in that makes a mesh spends the same for the mesh it returns. One export can therefore make and work on about 4 million faces in all before `RG303`; the budget starts again for each export. A recipe (`asset`) may call itself the same way, and a function and a recipe may call each other. A constant, a video, a game or a system that depends on itself is `RG201`.

### Author inspector controls

Use `control(…)` as the initializer of an explicitly typed `const`. The first argument is the authored value. An ordinary reference to the constant can feed several outputs.

```riffglass
const wheelRadius: Length = control(0.29m, min = 0.20m, max = 0.45m, step = 0.01m,
    label = "Wheel radius", description = "Sets the wheel size shared by the rover assets, play builds, and authored shots.")
```

Numeric controls accept `Int`, `Float`, `Length`, `Time`, `Angle`, and `Pixels`. Supply literal `min`, `max`, and `step` using the value's unit, including the same `s` or `ms` suffix for time. A value may fall anywhere inside its inclusive range. The step sets the slider and keyboard increment. `Bool` and `String` controls use a checkbox or text field. `label` and `description` are optional for every type.

Keep the value on one line, including the closing parentheses in `-(12deg)`. An editor replaces the whole signed literal. Move a closing parenthesis onto the same line if an older control now reports RG429.

Give collaborators the vocabulary you use on set. Aliases give a control additional names. Presets give it named values.

```riffglass
const shell: String = control("#218575", label = "Housing color", format = "hex6",
    aliases = ["motor shell", "fan paint"],
    choices = [choice("Persimmon", "#d94422"), choice("Lagoon", "#027f95")])
const speed: Int = control(45, min = 0, max = 90, step = 1, label = "Rotor speed",
    choices = [choice("Slow", 20), choice("Brisk", 65)])
```

- Any control may have `aliases`. The `choices` option accepts `Bool`, `Int` and `String` controls. A choice takes a label and a literal of the control's type, with up to 128 characters for a string value. An integer must be in range. You can still set other valid values.
- Either list takes 1–12 entries. Give each name 1–64 characters. Names in a list must be distinct after Unicode normalization (NFKC), lowercase and whitespace folding. Names and choices are static metadata. Changing them alone leaves executable code unchanged.
- A `String` with `format = "hex6"` accepts a `#` followed by six hexadecimal digits. This applies to the current value, presets and editor changes.

Studio and MCP discover controls reachable from the selected export. Each checked edit replaces the value literal in its source file and preserves surrounding comments and formatting. Locked package declarations appear read-only. [Rover Rally source](../templates/rover-rally/main.rg) · [Studio workflow](studio.md)

## Standard functions at a glance

- `box(width, height, depth)`, `wheel(radius, width, sides = 16)`, and `merge(meshes)` construct meshes. `mesh.at(x, y, z)` translates a mesh and `mesh.paint("#caff69")` sets a solid material. The wheel axle lies on X.
- `mesh.place(anchor, side = "above", gap = 0m, alignX = 0, alignY = 0, alignZ = 0)` returns the moved mesh. It matches its bounding box to the anchor's box after any rotations, scales and translations. Choose `"left"` (−X), `"right"` (+X), `"below"` (−Y), `"above"` (+Y), `"back"` (−Z), `"front"` (+Z) or `"center"`. A positive gap separates the boxes and a negative gap overlaps them. Center requires zero gap. On the two other axes, or all three for center, align matching low edges with −1, centers with 0 or high edges with 1. Values in between interpolate. Use zero alignment on the gap axis. For example, `foot.place(deck, "below", alignX = -1)` puts a foot under the left end. Add `.at(...)` for a final offset. Check curved or hollow surfaces for real contact.
- `mesh.row(count, gap = 0m, axis = "x")` spaces copies along `"x"`, `"y"` or `"z"`. The group's midpoint stays put. The gap runs between measured faces of adjacent bounding boxes. A negative gap overlaps copies and the center spacing must stay positive. Try `foot.namedPart("foot").row(2, 0.6m).place(seat, "below")`.
- `mesh.radial(count, radius, axis = "y")` adds a nonnegative radius to the current position, then turns each copy and its orientation about the origin. The first offset is +Z for Y, +X for Z or +Y for X. Each turn adds 360° divided by the count. Move the whole ring afterward with `.at(...)`. A zero radius rotates around an existing pivot.
- Both methods prefix named parts, starting at `copy1/`. For example, `blade.namedPart("fin").radial(6, 1m, "z").paintPart("copy3/fin", "#a65421")` recolors just the third blade. Unnamed parts stay unnamed. Nest rows to make a grid. Use positive counts, up to 512 parts and 131,072 triangles **after** copying. Gaps, radii, offsets and resulting center coordinates stay within ±10,000 m. Repeat before skinning. Shape clips are shared across copies.
- `mesh.fitSize(size, axis = "height")` scales all dimensions and offsets uniformly about the origin. It fits the measured span of the chosen axis (`"width"`, `"height"` or `"depth"`) to 0.001–1000 m. The axis must have positive extent and the factor must be in 0.001–1000. Both placement and sizing measure the undeformed mesh. Apply them before skinning.
- `mesh.fitWithin(width, height)` shrinks a mesh only when its measured X or Y span exceeds the corresponding limit. Both spans must be positive. Set each limit from 0.001m to 1000m. The smaller of the two ratios determines the uniform reduction, down to a factor of 0.001. It also scales depth and offsets about the origin. Apply it before skinning and use `place()` afterward to align the result. See [raised lettering](typography.md#raised-lettering).
- [`mesh.quantized(tolerance = 0.0001m, normalBits = 8)`](formats.md#compact-glb-files) requests compact GLB storage. The allowed local position error is above 0 and at most 1 m. Normals use 8 or 16 bits. Apply this after merging parts.
- [`mesh.vertexColors(field, time = 0s)`](fields.md#vertex-colors) samples a color field at each corner. Omit the field to bake existing paint. A later `paint()` tints the result. `mesh.withoutVertexColors()` clears the vertex layer.
- `sphere(radius, sides = 24, bands = 0)`, `cylinder(radius, height, sides = 24)`, `cone(radius, height, sides = 24)` and `torus(radius, tube, sides = 24, bands = 0)` make round solids centered on the origin, with the axis along Y. Use 6–512 sides around Y. Add `.smooth()` for rounded shading.
- For a close-up, spend more sides on a long rim and fewer bands on its narrow cross section. `torus(1m, 0.04m, 256, 12)` uses 3,072 faces. Set 6–256 bands around a tube or 3–255 from pole to pole on a sphere. The product of sides and bands must fit 4,096 faces. Zero picks half the sides rounded down, raised to the minimum and capped to fit. Above 90 sides this can reduce the band count as you add sides.
- `export Recipe to "models/recipe.glb"` on an `asset` recipe whose parameters all have defaults exports the mesh it makes. A recipe that needs arguments is exported through a constant: `const Tall = Recipe(4m)`.
- `roundedBox(width, height, depth, radius, steps = 3)` makes a solid with flat sides, cylindrical edges and spherical corners. Radius can reach half the smallest dimension. Zero gives a regular box. Choose 1–8 steps per 45° arc. Analytic normals preserve flat faces and reflections. The six patches each carry a UV layout. Use `.unwrap()` to bake a single atlas.
- `point2(x, y)` makes a profile point. `extrude(profile, depth)` sweeps a closed outline in the XY plane along Z, centred on Z. `revolve(profile, sides = 24)` turns a closed outline with x ≥ 0 about the Y axis. Choose 3–512 sides. Every profile edge except one lying entirely on the axis uses one face per side, up to 4,096 faces. Either winding is accepted. An outline that repeats a point, crosses itself, or encloses no area is `RG302` and names the edges. See [`lamp-post.rg`](examples/lamp-post.rg).
- `curve3d(points, closed = false)` builds a `Curve3D` through 2–256 `Point3` knots using centripetal Catmull–Rom interpolation. A loop needs at least three knots and closes itself. Leave 1 mm or more between neighbors and avoid exact reversals. Read `path.closed` and `path.length` in meters. `path.pointAt(fraction)` and `path.tangentAt(fraction)` return a point and a one-meter direction at a fraction of the length (0 to 1). Use `byLength = false` to spend the same time between each pair of knots. For example, `const mid = curve3d([point3(-1m, 0m, 0m), point3(0m, 2m, 0m), point3(3m, 1m, 1m)]).pointAt(0.5)` samples the halfway point by distance.
- `path.tube(radius, sides = 8, steps = 4, taper = 1, flatten = 1, twist = 0deg, roll = 0deg)` sweeps a capped tube or a seamless loop. Each span gets `steps` equal-distance subdivisions. The cross-section follows the tangent with minimal rotation. `roll` sets the initial angle, `twist` adds turns over the length, `taper` is the ratio of end to start radius and `flatten` scales the second radius of the ellipse. Loops require taper 1 and whole turns. Radius is 0.001–500 m, ratios 0.001–16, angles within ±36,000°, sides 3–64 and steps 1–64. Budget `2 * sides * (spans * steps + caps)` triangles with `caps` 1 for an open path or 0 for a loop, up to 4,096. U wraps around, V follows distance. Caps use planar UVs. Try `path.tube(0.05m, 12, 6, 0.18, 0.2, 80deg).smooth(60deg)` for a curling blade. Keep the radius below the bend radius to avoid self-intersections. Allow enough steps for turns and twist.
- `path.sweep(radii, sides = 8, steps = 4, twist = 0deg, roll = 0deg)` varies both radii along a curve. Supply one `point2(radiusX, radiusY)` per knot, each component 0.0005–500 m. Radii follow smooth curves by distance, staying between neighboring values. A loop matches the slopes at the seam. Leave off the repeated endpoint and use whole turns of twist. The other limits, triangle count, cap and UV rules match `tube`. See [Unfurl a petal](#unfurl-a-petal).
- `loft(sections, sides = 24, steps = 1)` joins parallel cross-sections into a closed solid. Each `section(z, width, height, x = 0m, y = 0m, exponent = 2)` is centered at `(x,y,z)`. Use an exponent of 1 for a diamond, 2 for an ellipse or up to 8 for rounded corners. Give 2 to 128 sections at increasing Z positions at least 1 mm apart. Width and height are full spans. Use 4 to 64 sides, preferably a multiple of four to reach every axis. With 1 step each pair of rings connects directly. With 2 to 16 steps the interpolated dimensions and offsets pass smoothly through each section without overshooting. Keep `2 * sides * ((count - 1) * steps + 1)` at or below 4,096 triangles. An image wraps once around the sides, meeting under the keel, and spans the Z range. End caps use planar UVs. Try `.smooth(55deg)` to smooth highlights.
- [Shape an asset with fields](fields.md#shape-an-asset-with-fields) using `mesh.displaced(amount, field, subdivide = 0, time = 0s)` along vertex normals or `mesh.warped(amount, x, y, z, subdivide = 0, time = 0s)` for three independent signed offsets.
- `mesh.rotate(x, y, z)` turns a mesh about its origin by angles applied in X, Y, Z order, and `mesh.scale(x, y, z)` scales it about its origin by factors from 0.001 to 1000. Both keep part keys, paint and textures. A collision proxy stays the axis-aligned box around each part.
- `textMesh(text, height, depth = 0.02m, tracking = 0m, steps = 4, fonts = [])` shapes a single line of 1–96 characters on the XY plane, with its front facing +Z. Use an `input name: Mesh` declaration. The height is the actual ink height. Both height and depth run from 0.001m to 1000m. Tracking adds 0 to twice the height between text clusters. Each curve takes 1–16 segments. See [raised lettering](typography.md#raised-lettering) for font selection and export.
- For an expensive procedural model that stays the same at runtime, use `input ray: Mesh = ReefManta(6, 1)`. The standalone game embeds the finished mesh, shares identical textures and rigs, and drops construction code that no other declaration uses. Changes to the recipe still invalidate the build. Skinning, material clocks, water and gameplay keep running. Eligible skinned inputs also carry joint bounds and a ready-to-upload copy of their vertex data. The builder considers up to 65,536 triangles across the project and stores up to 8 MiB of extra vertex and index data. Other meshes use the runtime path. Use a `const` when the recipe costs less than storing the finished geometry. See the [player startup measurements](benchmarks/README.md#opening-a-school-of-mantas).
- `meshFile(path, shapes?, compactSkin = false)` reads a project-relative `.glb` file into a `Mesh`, and is allowed only as the value of an `input name: Mesh` declaration. Any asset or game can then use that input like a generated mesh; see [`import.rg`](examples/import.rg). The file's digest is a build input, so editing the model rebuilds what depends on it. An unreadable or unsupported file is `RG443` at the call. [What is read and what is dropped](formats.md#imported-glb). For a larger rig, select up to eight [named morph targets](formats.md#select-morph-targets) in order with `meshFile("face.glb", shapes = ["jawOpen", "eyeBlinkLeft"])`. Omit `shapes` to take the first eight as before. To import a rig with unused joint branches, set [`compactSkin = true`](formats.md#compact-a-skin).
- `viewFile(path, name = "")` reads a camera stored in a project-relative `.glb` file as a `View3D`, and is allowed only as the value of an `input name: View3D`. `name` is the name of the camera's node, or of the camera when its node has none; left empty, the first camera encountered in the active scene is read. The view stands where the camera stands and looks along its line of sight, with its vertical field of view or, for an orthographic camera, its height. Camera roll follows the transformed local right axis, including any rotation inherited from a parent. The export supplies the aspect ratio and clipping planes. Films, games and the playground can use it.
- `lightsFile(path, name = "")` reads `KHR_lights_punctual` nodes from a project-relative GLB into an `input rig: LightRig`. Leave the name empty to import the rig, or give a node or light name to select matching lights. Use [`scene.withLights(rig, gain = 1, shadows = 0)`](scenes.md#importing-a-camera-and-lights) for a film or game. Both cameras and lights are resolved at build time, including those reached only after play begins.
- `mesh.subtract(other)`, `mesh.intersect(other)` and `mesh.union(other)` combine closed solids; see [`bracket.rg`](examples/bracket.rg). `subtract` and `intersect` are applied to each part separately, so every part keeps its key, paint and surface values, and a part with nothing left is dropped. Each part, and the other mesh as a whole, must be a closed solid whose faces meet edge to edge; a mesh with a hole, such as an imported model with a missing face or one closed shape split across several parts, is refused with `RG302` and the number of unmatched edges. `union` fuses `other` into the first part and removes the fused volume from the later parts, so parts no longer overlap. New faces take the paint of the part they belong to; the paint and keys of `other` are not used. The result is a closed triangle mesh with flat faces rejoined where they stay convex, and one part can have up to 4,096 faces. Textured parts keep their texture, with UVs projected again from the new shape.
- `mesh.simplify(keep, tolerance)` removes faces for a lighter copy of a dense mesh, such as a distant level of detail. `keep` is the share of each part's triangles that must remain (`0.25` stops at a quarter) and `tolerance` is how far, in length, the surface may move; it stops at whichever comes first. A closed solid stays closed, flat regions lose only their spare triangles, and parts keep their keys, paint and surface values. The tolerance is an average over the faces that meet at each point, so a single point can move further: up to 1.5 times the tolerance on the spheres in the test. An unwrapped layout is dropped, a skinned mesh is refused, and a part may have up to 4,096 triangles.
- `mesh.unwrap()` gives the mesh its own UV layout: every flat region gets a separate, unrotated or quarter-turned rectangle in one image, all at the same scale, with a 1/256 margin around each and no overlap. `withTexture` and `texturePart` then sample through that layout instead of the default projection, and the GLB carries it as `TEXCOORD_0` even without a texture. The layout survives `at`, `rotate`, `scale`, `smooth` and `merge`; a Boolean rebuilds the faces and removes it, so unwrap after cutting. Every edge between faces that are not coplanar is a seam, so a 24-sided revolve becomes 24 strips and curved shapes use the image poorly. A mesh with more flat regions than fit (about 16,000) is reported as `RG302`.
- `skeleton([joint(name, at, parent = "")...])` declares joints at their rest positions in mesh space, parents first. `jointKey(time, joint, pitch = 0deg, yaw = 0deg, roll = 0deg)` keys a joint's rotation about its rest position (X, then Y, then Z, in the parent's turned frame), and `jointMotion(duration, keys, loop = true)` collects keys; a joint's angles run linearly between its keys and hold before the first and after the last. `mesh.posed(skeleton, motion, time, blend = 0.25m)` returns the mesh bent at that time; see [`arm.rg`](examples/arm.rg). Each point follows the joint whose bones (the lines to its children) are nearest, and shares with the second nearest when the two distances differ by less than `blend`. The result is an ordinary triangle mesh, so it renders, exports and collides like any other, and keeps keys, paint, surface values and an unwrapped layout. A mesh bends only at its points: give a profile a ring wherever it should flex. The automatic weights follow the two nearest bones. Imported GLB rigs can supply up to four influences. Exporting a posed mesh writes the bent shape at the specified time.
- `mesh.skinned(skeleton, blend = 0.25m)` keeps the mesh at rest and attaches the joints, so that an exported GLB carries a skin: one node per joint, two weighted joints per point (the same weights `posed` uses) and inverse bind matrices. `.withClip(name, motion, gltf = "portable")` adds up to 16 named animations of joint rotations. Riffglass interpolates the authored angles linearly. For glTF, `"portable"` samples quaternion keys no more than 4° apart and more closely when multiple axes move together. For players that support cubic quaternion tangents, `"compact"` writes those turns as splines and keeps single-axis arcs at most 120° apart. Use the default with Blender 4.3. See [playback measurements](benchmarks/README.md#counterlight-motion). Both modes leave the film and game unchanged. Export requires distinct float32 key times and at most one million quaternion and tangent components per skin. Looping is not recorded in the file. In a scene, `object3d(id, mesh, ...).playing(clip, from = 0s)` shows the mesh bent at the scene time: a `sceneShot` samples the clip at each film frame, and an authored 3D game samples it at each tick's game time. Before `from` the object holds the clip's first pose; a looping clip then repeats and a non-looping one holds its last pose. The bind pose fixes automatic UVs, crease normals and authored tangent directions. The weighted joint transforms turn the normals and tangents at playback. [WebGL2 and WebGPU](webgpu.md#animated-characters) do this in vertex shaders and can draw a whole group of differently posed characters in one call per material range. A take records the skeleton once and keeps the clip name and exact origin on each tick. A take window holds each skeletal pose for a tick by default. Use `.interpolated()` for continuous playback, including subframe shutter samples. The clip selection changes on the exact tick. Animated scene GLBs keep the joint channels. Pair `.playing(...)` with [`.withDetail(...)`](scenes.md) to switch to a cheaper skin at distance. Both skins need matching joints and rest transforms. The take and animated GLB retain the full model. An object without `playing()` shows its skinned mesh at rest, as do asset previews and Rally games. `at`, `rotate`, `scale` and Booleans are refused after `skinned()` because they would move the surface away from its joints, and merged pieces must share one skin.
- `object3d(...).playing("cruise").blendClip("glide", amount, from = 0s)` mixes two skeletal actions. At 0 the first clip has full weight, at 1 the second does. Each clip runs on its own clock. Vary the weight in a game's draw function to respond to speed or input. Alternatively, `.playing("cruise").crossfade("glide", at = 2s, duration = 0.8s)` starts the second action at 2s and uses a smooth acceleration and deceleration to finish at 2.8s. A fade needs a positive duration. Use one blend or fade per object. Each action needs a joint clip. If it also has a shape clip of the same name, the fade blends its morph weights too. A missing weight on either side contributes zero.
- `mesh.withWeights([influence("joint", field)...], part = "")` sets up to four influences per corner of a skinned mesh. Select an exact part key to edit just that piece and preserve every other binding. Use [weight fields](fields.md#joint-weights) to make the same bend travel across the full width of a wing, or to attach a rigid piece to a single joint. The formulas are sampled once in the rest pose. The stored weights carry through games, recorded takes and GLB files.
- `mesh.withShape(name, shape)` records a change in vertex positions, such as a smile or a bulge. Use the same parts, faces and corners in the same order. `mesh.shaped(name, amount = 1)` applies a fraction from −1 through 2. Shapes add together. Up to eight names can appear across the mesh. When you `merge` pieces, a shared name gives all those pieces one weight. Each piece can contribute a track. Two definitions of the same track must agree.
- `mesh.morphNormals()` stores the rest UV layout and the change in each corner normal at weight 1. Add it after `withShape` and any smoothing. It keeps authored directions, including GLB offsets. A collapsed target face keeps its rest direction. Riffglass blends the changes before normalizing, which lets [WebGL2 and WebGPU](webgpu.md#animating-shapes) share one surface across different expressions. Omit this call on a procedural mesh to recompute its normals from the moved faces at each sample.
- Cut or simplify the mesh before adding shapes. You can still move, rotate, scale, paint, texture and skin it afterwards. On a skinned mesh, the shape moves the vertices in the bind pose. The original joint weights and UVs stay attached when a point moves closer to another bone. The skeleton then bends the result. If both meshes supply normals or tangents, `withShape` also records their direction changes. The sign of the tangent stays fixed. [GLB import and export](formats.md) keep the skin and morph targets together.
- `mesh.withShapeClip(clip, shape, [shapeKey(time, amount)...], easing = "linear")` adds a named clip that keys one shape over time; repeat it with the same clip name for each further shape, up to 16 clips. An exported GLB carries each clip as an animation of the morph weights, and `object3d(...).playing(clip, from = 0s)` shows it in a scene. A shape clip on its own plays once and holds its last amounts.
- Give a joint clip and a shape clip the same name to play them together. One `.playing("call")` can turn a head, open a jaw and stretch the lips. The shorter part holds its last key until the longer part finishes. Both use the joint clip's loop setting. The GLB carries one animation with both kinds of channel.
- `mesh.loopClip(name, enabled = true)` makes a named motion repeat. Apply it after the clip’s tracks are defined. Use `.loopClip("nod", false)` to hold the end pose of an imported or native rig. A shape clip on its own normally plays once. Repeating tracks share one period ending at the latest key. On a rig with a matching joint action, the longer of the joint and shape durations controls both. Until `playing(name, from)` reaches its start, the object holds the initial pose. Match the first and last values and slopes for a smooth seam.
- Shapes support `"linear"`, `"smooth"`, `"step"` and `"cubic"` easing. A stepped track holds each amount up to the next key. Set the incoming and outgoing slopes of a cubic curve in weight units per second. For example, `.withShapeClip("lift", "brow", [shapeKey(0s, 0, outgoing = 4), shapeKey(0.5s, 1), shapeKey(1s, 0, incoming = -2)], "cubic")` rises quickly, holds a level tangent at the top, then returns. Slopes default to zero and playback clamps the result to −1 through 2. A GLB stores all weights on one channel. For a clip combining continuous and stepped weights, the exporter inserts a key at the nearest preceding float32 time for each step. A reader can interpolate across that last tiny interval.
- Use `pitch` and `roll` alongside `yaw` on `object3d`, `group3d` and `poseKey` for [inherited 3D rotations](scenes.md). A banked camera also turns the stereo pan of new `playSoundAt` cues. A take preserves the stereo mix from the game camera.
- `object3d(...).shaping(shape, [shapeKey(time, amount)...], easing = "linear")` sets a shape over scene time. It holds before the first and after the last key. A track overrides just that shape, including through a joint crossfade. Apply it once per shape. The keys belong to this instance. Animated scene GLBs sample them, while a model GLB uses `withShapeClip`. Objects with keyed shapes have a single level of detail.
- `disk(radius, sides = 64, inner = 0m)` makes a flat circle facing up. A positive inner radius cuts out a concentric hole. Choose 3 to 512 sides and a radius from 0.0005 m to 500 m. Keep `inner` smaller than the radius. As on a sheet, U follows X and V follows Z across the entire diameter. [Orbit](examples/mirror.rg) uses a disk for a rotating mirror and an open ring around a planet.
- `sheet(width, depth, across = 32, along = 32)` is a flat mesh facing up, `across` by `along` faces (1 to 512 each way): water, or ground to be moved.
- `heightField(heights, width, depth, height)` gives a `HeightField` with those three lengths as fields. Its `mesh()` builds an upward-facing terrain with one vertex per texel and smooth normals. An ordinary image 2–512 pixels each way works, including a rectangular imported map. The first pixel is at (−width/2, −depth/2) in x and z, the last at (+width/2, +depth/2). Black is 0 m and white is `height`. Color uses the weighted RGB bytes (0.2126, 0.7152, 0.0722) used by `sunlit`. Each length is 0.001–1000 m and a negative vertical range makes a depression.
- `pattern.heightField(width, depth, height, columns = 65, rows = 65, time = 0s)` builds the same grid from a scalar `Field` with floating-point samples. Both forms expose `columns` and `rows` in vertices. `field.patch(column, row, across, along, stride = 1)` selects a rectangle of cells from a zero-based vertex. Higher strides reduce interior detail and keep matching borders. [Switchback](fields.md#terrain-from-a-function) uses three detail levels along one camera move. All ground queries use the full grid.
- `scene.withInstances(nodes)` adds independent rigid placements to a `Scene3D`, up to [4,096 nodes including the base scene](scenes.md#repeated-scenery). Both the object IDs and the order of the appended list survive sampling.
- `objectGrid(objects, cellSize = 16m)` indexes up to 4,096 fixed object pivots. Use `grid.near(at, radius)` or `grid.along(from, to, radius)` to [draw nearby scenery](scenes.md#selecting-nearby-scenery).
- `field.trail(points, width, lift = 0.01m)` follows the X and Z coordinates of a list of `Point3` positions. It cuts the mesh to the ground triangles and lifts it vertically. [Draw a marked course](fields.md#trails-across-a-slope).
- `field.at(x, y, z)` moves the field and its queries together. Offsets add, in metres. Keep the whole field within ±10,000 m. Any further transforms on an object made from the mesh apply to that object alone.
- `field.heightAt(x, z)` returns y on the drawn triangle, clamping outside points to the nearest edge. The cell diagonal runs from lower left to upper right in the image. Reuse the mesh and query the field in the game step.
- `field.surfaceAt(x, z)` gives a `TerrainHit` with the clamped `at` point, zero `distance`, upward unit face normal (`normalX`, `normalY`, `normalZ`) and `slope` as an angle from horizontal. Use this for tire contact or bank. Lighting uses smoothed vertex normals.
- `field.raycast(from, to)` returns `Option<TerrainHit>`. The first touch on the finite surface from either side counts, including the endpoints. The two points define a segment in metres and `distance` is measured from `from`. A segment that runs along the ground hits at the start of contact. A ray outside the footprint misses. A chase camera can cast from the player to its desired position and pull in before the hit. [Walkers](collision.md#walking-on-terrain) can use the same field for support, slope limits and jumps.

```riffglass
input heights: Texture = noise(64, 4, 11)
const ground = heightField(heights, 80m, 60m, 12m)
const trail = ground.mesh().paint("#bc794d")
const post = cylinder(0.25m, 2m).at(6m, ground.heightAt(6m, -2m) + 1m, -2m)
const Ridge = merge([trail, post])
export Ridge to "ridge.glb"
```

### Noise and water

- [`.withShadowSphere("pearl", 0.15m)`](scenes.md#soft-contact-shadows) attaches a soft contact shadow to an object under the sky and rectangular lights. Set the radius and strength on a lit scene or a shot.
- [`.withPanel(...)` and `.withPanelTrack(keys, space = "world")`](scenes.md#moving-a-light-during-a-shot) light a surface with a rectangle. Animate up to four softboxes on the shot clock using `panelKey(...)`.
- [`scene.withMist(distance, tint = "#ffffff", anisotropy = 0.35, steps = 16, level = 0m, fade = 0m)`](mist.md) adds light shafts and depth attenuation to a lit scene or shot. Both `level` and `fade` are lengths. A positive `fade` makes a low bank that clears with height.
- [`scene.underwater(surface, visibility = 18m, scatter = "#08677d", caustics = 1, shafts = 1, scale = 5m, speed = 1)`](underwater.md) adds absorption, moving shafts and focused sunlight to a lit scene. The surface, visibility and pattern scale are lengths.
- `mesh.raised(height, cells = 4, seed = 0, layers = 4, ridged = false)` lifts each point of a mesh by `height` (0.001 m to 1 km, or as far down) times how bright `noise()` of the same `cells`, `seed`, `layers` and `ridged` is at the point's place in the texture layout: land from a `sheet()`. The image `noise(size, cells, seed, low, high, layers, ridged)` therefore lines up with the land, dark in its valleys. On a level sheet each corner takes the slope's own normal, so the land shades smoothly; every face is cut into triangles. Limits: the mesh needs a texture layout, and a skinned mesh or one with shapes cannot be raised; `noise()` gives rounded hills, or with `ridged` creased valleys, and no erosion; see [terrain.rg](examples/terrain.rg).
- `mesh.waving([wave(length, height, toward = 0deg, steep = 0.5, speed = 0)...])` moves the mesh's points with 1 to 16 waves over scene time in a film. Each `wave` is `length` from crest to crest (0.01 m to 10 km) and `height` from trough to crest (at most a quarter of its length), and travels toward the angle `toward`, measured from +x toward +z. `steep` from 0 to 1 draws points toward the crests, from a plain sine at 0 to sharp crests at 1 (a Gerstner wave, shared between the waves so they never fold). `speed` is in meters a second; 0 takes the speed of a wave that long on deep water. The same time always gives the same points, in the software renderer and WebGL. A flat sheet is shaded by the waves' own slopes; any other mesh keeps flat faces. Limits: the points move, so the mesh needs enough faces to show its shortest wave (several faces to a wave length); a skinned mesh cannot wave; an object with `.withDetail()` or playing a shape does not wave; collisions and exported `.glb` files use the mesh at rest; waves in a 3D game are not tested.
- `ripple(at, start, height = 0.2m, length = 2m, speed = 2, fade = 3s)` in a `waving()` list is the ring a drop leaves: from `start` on, crests `length` apart and `height` from trough to crest at first spread from the point `at` (its x and z, in the mesh's own space) at `speed` meters a second, in a band about three lengths deep, and die away over `fade`. Ripples and waves add up, 16 together at most. Limits: a ripple is worked out from its formula, not from the water's motion, so rings pass through each other and through objects; see [pond.rg](examples/pond.rg), after Three.js's `webgl_gpgpu_water`, which works its water out step by step on the graphics card.
- `mesh.walled(width, depth, bounces = 1)` after `waving()` bounces the mesh's ripples off four straight walls, `width` apart along x and `depth` apart along z about the mesh's own middle: a pool. A ring that meets a wall comes back as the ring of a second drop as far behind the wall, which is what still water does at a straight wall; `bounces` from 1 to 3 is how many walls one ring is followed off. Each ripple then counts as 5, 13 or 25 rings when the points are moved, so more bounces take longer. Limits: walls are a level rectangle only, and draw nothing themselves; a `wave()` is not bounced; every ripple must start between the walls; a ring still fades by its `fade` alone, losing nothing at the wall.
- `mesh.stepped(drops, width, depth, speed = 2, fade = 4s, cells = 256, rule = "even")` makes a flat mesh a pool whose water is worked out step by step, as Three.js's `webgl_gpgpu_water` and Evan Wallace's WebGL Water do, instead of from a formula: a grid of heights, `cells` along the pool's longer side (16 to 512), is stepped from 0s to the scene time by the wave equation, so rings meet, bounce off the pool's four walls (`width` along x and `depth` along z about the mesh's middle) and pass on what they carry. `drops` is 1 to 16 `ripple()`, `wake()` and `splash()` values: a ripple is laid on the water at its `start` as a bump its `height` high and its `length` wide, or as a hollow that deep where its `height` is below 0, as something pressed into the water leaves (its own `speed` and `fade` are not used), and `wake(from, to, start, duration, height = 0.2m, length = 2m)` is what something moving straight from `from` to `to` over `duration` leaves: a hollow `height` deep and `length` wide carried along, which the water runs around and closes behind. `splash(at, start, speed = 1, width = 0.5m, duration = 0.1s)` pushes the water under it down through `duration`, fastest at its middle at `speed` meters a second and not at all `width` / 2 away (upward where `speed` is below 0), while the whole pool rises by as much as that takes, so no water is lost: the water gains speed there, not depth at once, as under something that falls into it. `rule` is how each step is taken. `"even"` weighs the eight cells about each one so rings are as round across the grid as along it, and smooths the shortest ripples away. `"plain"` is the rule of Three.js's `webgl_gpgpu_water`: each cell goes to half the sum of its four neighbors less what it was a step before, and loses a share of its height each step; its rings are crisper and keep ripples a few cells long, and they run slightly unlike along the grid and across it. With 128 cells, `"plain"` and splashes, the water is Three.js's own to within a hundredth of its height in the one drop compared. All waves run at `speed` meters a second and the water calms over `fade`. The same time always gives the same water. Limits: every wave runs at the one `speed`, so a wake is the wedge behind something faster than the waves and rings ahead of something slower, not the fanned wake of a real boat; use `wake()` for one straight pass or `wakeOf()` for a motion track or recorded route. The solver starts at zero on a cold seek and restores [checkpoints](benchmarks/README.md#seeking-in-a-water-shot) on later seeks, keeping up to 32 pairs of grids or 8 MiB per pool for four active pools. A time requiring more than 2³² cell updates from zero fails with RG302. Reduce `cells`, `speed` or the duration for such a shot; ripples shorter than about 8 cells are smoothed away by the `"even"` rule; a drop or splash shows up to one step before its `start`; a `wave()` cannot be added, and `walled()` is not needed; see [pond.rg](examples/pond.rg).
- `wakeOf(driver, height = 0.2m, length = 2m, waterX = 0m, waterZ = 0m)` uses the X and Z positions of an unparented object or group with at least two motion keys. A smooth track eases the wake too. Pass the result to `stepped`. The motion starts and ends at the first and last keys. Use the pool center for `waterX` and `waterZ` when the water is offset. Keep the entire path between the walls. See [Pond](examples/pond.rg).
- Inside a video, `run.wakeOf("boat", height = 0.2m, length = 2m, waterX = 0m, waterZ = 0m)` reads world positions from a stage take and uses linear segments between recorded ticks. The driver needs at least two consecutive poses and no gaps. For a detailed replay, put the wave on a replacement mesh and [rebind](#replace-appearance-in-a-take) the water. The driver can be any captured object. Replacing the water needs a matching rig on that water. The result keeps the original water clock through cuts, trims and retimes.
- `object.floating(water, lean = 1, drift = 0, turn = 0)` makes an object ride the waves of `water`, the `object3d()` of a `waving()` or `stepped()` mesh: at every scene time it stands higher or lower by the water's height under its own place, and tips with the water's slope there, wholly at `lean` 1 and not at all at 0. With a `drift` above 0 (at most 100) the object also slides: it is pulled down the water's slope under it by `drift` meters a second squared for each meter of rise in a meter, loses 6% of its speed a second, and comes back from a `stepped()` pool's wall with three tenths of its speed; 36 is the pull Three.js gives its ducks (it pulls by 18 and reads the slope twice as steep as it is). With a `turn` above 0 (at most 100) a drifting object also brings its front, its +z side, round toward the way it moves: every second it closes all but 1/e^`turn` of the angle left, so 1 is about what Three.js's ducks do at 60 steps a second and 0.5 at 30; while it is not moving it keeps the way it faces. The solver steps the drifting objects together sixty times a second and keeps up to 32 checkpoints of their positions, velocities and headings. A drifting object has no keyed motion of its own. Limits: the object follows the water at one point, its own place, passes through other objects, and does not sink, turn the water aside or feed its motion back into the water in the same step. Use `wakeOf` for authored motion or the recorded trajectory in a later film pass; it and its water stand in the scene itself with no parent, and the water is still, unturned and at scale 1; its children do not tip with it; a skinned mesh cannot float.
- `mesh.reflecting(blur = 0px)` turns flat, rigid faces into a mirror. Use `sheet(4m, 3m, 1, 1).reflecting(3px).rotate(90deg, 0deg, 0deg)` for a soft wall reflection. The optional Gaussian width is measured in pixels from 0 to 16. A bare mesh gets a silver finish. Set paint and material to tint the reflection. [Moving mirrors](scenes.md#moving-mirrors) explains placement and limits.
- `mesh.mirroring(ripple = 3.7)` makes the mesh's shine show the scene's other objects as a level mirror through its object's place would: still water, a wet floor. Where the mirror shows no object it shows the sky as before. `ripple` from 0 to 100 pushes the image aside where the surface leans, by its normal map and its waves, less with distance (the `distortionScale` of Three.js's `Water`). A mesh without `material()` becomes paint at 0.05 roughness. See [scenes](scenes.md) for what a mirror leaves out, and [ocean.rg](examples/ocean.rg) for a sea.
- `mesh.clear(sight = 3m)` follows `mirroring()` and makes the mirror water to see into. Before a frame, what lies under the water's top is drawn once more from the camera's own place; the water bends each line of sight into itself by the law of refraction (sines 4 to 3, air to water), follows it down to the depth that picture holds at its own pixel, reads the picture where that place is seen, and shows it where it does not mirror: nearly all of it from straight above, none at a glance. What is seen fades toward the water's paint with the way through the water to it, to about a third after `sight` meters (0.01m to 10000m), so a deep floor is the water's color and a shallow one its own. Where the water's surface is smooth-shaded and waves, it is a lens for the sun: under a crest the light on what lies below gathers and under a trough it spreads, more with depth, which draws the bright moving lines on a pool floor. Limits: the bent line is followed to one depth, that of what is seen straight ahead (or of something much shallower found where it lands), not traced step by step, so beside a sunk object's outline the floor behind it can show a little out of place, and what the camera's own view of the underwater scene does not hold (the far side of a wall, anything outside the frame) cannot be bent into view; a level floor is placed within a pixel of where the law puts it (`test/ocean.test.mjs`); `ripple` 0 or more turns the bending on and its size no longer scales it; the bright lines come from how the surface curves over each point, on a grid of 128 cells a side, at most four times the plain light, and cast no shadow of floating things beyond the sun's own shadows; the part of an object under the water is seen through it, but the sky is not seen from below; no foam. The software renderer and WebGL agree within two code values on flat stretches (`test/ocean.test.mjs`). See [pond.rg](examples/pond.rg).
- `mesh.drifting(normals, speed = 1, glitter = "#ffffff")` follows `mirroring()` and makes the mirror open water in the manner of Three.js's `Water`: the normal image is read four times at places on the ground, each at its own size and drift over scene time, and their sum, added to the lean of the mesh's waves, is the fine surface. That surface pushes the mirror's image aside by `ripple`, mirrors more the lower it is seen (2% from straight above, all of it at a glance), and glints in `glitter` toward the sun; the mesh's paint is the water's own color from above. `speed` from 0 to 100 scales the drift, and 0 holds the ripples still. The image repeats about every 100 m, so it suits a sea or lake more than a puddle. Limits: the mesh's `material()`, `withNormalMap()` and texture repeats do not apply to a drifting mesh; no foam; `clear()` may follow `drifting()`, and shows what is under the water bent by the mesh's own lean (its waves), not by the fine ripples, whose glint and mirror lie over it; the software renderer and WebGL agree to a mean of under one code value, not pixel for pixel, at ripples finer than a pixel. Against Three.js r187's `webgl_shaders_ocean` frame at 1280 × 720, with Three.js's own normal image and a flat sea, the frame differs by a mean of 2.2 code values and the water by 3.0 (`benchmarks/ocean-difference.mjs`); [ocean.rg](examples/ocean.rg), with `ripples()` and waves, differs by 9.2 and 13.7, as two unlike seas do: the ripples fall in other places.
- A GLB read with `meshFile` that holds a skin arrives already skinned, with the joints, weights and animations of the file; play one with `.playing(name)`. See [Formats](formats.md) for what is read. Such a mesh cannot take `withClip`, and like any skinned mesh it cannot be moved, scaled or cut; place it with `object3d(..., at, yaw, scale)`.
- `mesh.glass(thickness = 0.01m, ior = 1.5, tint = "#ffffff", distance = 1m, amount = 1, dispersion = 0)` transmits light through the nonmetal share of the finish. A thickness of 0m selects a thin pane. Positive thickness enables volume absorption and dispersion. See [glass and refraction](path-tracing.md#glass-and-refraction) for ranges, examples and the real-time approximation.
- `mesh.brushed(strength = 0.7, rotation = 0deg)` stretches the base reflection in one direction. Try `box(2m, 1m, 0.1m).paint("#cd9665").material(1, 0.26).brushed(0.72, 30deg)`. Strength runs from 0 to 1. Zero restores a circular highlight. Rotation turns the wide axis from the surface tangent toward the bitangent. The default follows the direction of increasing texture U. Clear coat has its own circular reflection. Use separate parts for brushed metal and refracting glass. See [brushed reflections](path-tracing.md#brushed-reflections).
- `mesh.iridescence(thicknessNm = 400, ior = 1.3, amount = 1)` adds a thin film whose reflected color shifts with the viewing angle. Try `sphere(1m, 48).smooth().paint("#183445").material(0.46, 0.35).iridescence(440, 1.9, 0.75)` under a white lamp. Give thickness as a number of nanometers (0–10,000), the film's index of refraction (1–4) and coverage (0–1). Zero thickness or coverage removes the film. Clear coat can sit above it. Keep [refracting glass](path-tracing.md#glass-and-refraction) on a separate part. See [measured colors](benchmarks/README.md#thin-film-iridescence).
- `mesh.clearcoat(amount = 1, roughness = 0.1)` adds a dielectric top layer to the base finish. Both values run from 0 to 1. Set amount to 0 to remove the layer. Calling `material()` changes the base while keeping the coat. Use a smooth coat over normal-mapped metal to keep the upper reflection sharp. [GLB support](formats.md).
- `mesh.doubleSided(enabled = true)` shows a face from either side in previews, games and scene renders. Use it for leaves, sails and thin signs. It flips the lighting normal on the back, including normal-map detail. A back view sees the artwork reversed. `mesh.doubleSided(false)` restores front-only rasterization. Shadows and path tracing already intersect both sides. The [ring in Orbit](examples/mirror.rg) uses one band of triangles for the direct view and the reflection.
- `mesh.material(metallic = 0, roughness = 0.8, emissive = "#000000", emissiveStrength = 1)` sets the base finish. Metallic and roughness run from 0 to 1. Emissive strength multiplies linear emitted light before exposure and tone mapping. It runs from 0 to 65,504. Use `.material(0, 0.4, "#ff8b42", 6)` for a hot orange light, and lower exposure or use `.graded(1, "aces")` to see the hue. The factor also scales a glow texture. Calling `material()` again resets omitted base values and preserves brushing, clear coat and iridescence. Unlit scenes and Rally views show the paint colour only. See [lighting](scenes.md) and [glTF](formats.md).
- `mesh.smooth(crease = 40deg)` shares one normal between faces that meet at up to the crease angle, and keeps sharper edges hard. The exported GLB and lit stage views use smoothed normals in software, WebGL2 and WebGPU. Geometry and silhouettes stay the same.
- `range(end)` yields integers from 0 up to `end`. `seeded(seed, index)` maps the low 32 bits of the inputs to a deterministic value in [0, 1). [`scatter.rg`](examples/scatter.rg) uses it to place, turn and size a field of rocks from one seed.
- `abs(value)`, `min(a, b)`, `max(a, b)`, `clamp(value, low, high)`, and `sqrt(value)` take and return scalars. `sqrt` of a negative value and a `clamp` with `low` above `high` are `RG302`.
- `round(value)`, `roundDown(value)`, and `roundUp(value)` return `Int`. `round` sends halves away from zero, so `round(2.5)` is 3 and `round(-2.5)` is −3.
- `sin(angle)` and `cos(angle)` take an `Angle`, such as `sin(30deg)`. A bare number is `RG204`. `asin(value)` and `acos(value)` accept −1 to 1 and return angles. `atan2(y, x)` takes two numbers and returns the direction from the positive X axis, or 0° at the origin. `angleDelta(from, to)` gives the shortest signed turn in [−180°, 180°). From 350° to 10° the result is +20°.
- `point3(x, y, z)` has length components. Use `a.add(b)`, `a.subtract(b)`, `a.scale(factor)` and `a.mix(b, amount)` to transform points and offsets. Mix is linear and permits extrapolation. `a.distanceTo(b)` returns a length. `a.yawTo(b)` and `a.pitchTo(b)` aim a model facing −Z from `a` toward `b` with +Y up. A vertical aim gives zero yaw and coincident points give zero for both angles. `offset.rotated(yaw = 0deg, pitch = 0deg, roll = 0deg)` applies roll, pitch and yaw around the origin in the same order as a scene pose. For example, `position.add(point3(0m, 0m, -1m).rotated(yaw, pitch))` moves a point one meter forward.
- `lerp(from, to, amount)` blends two scalars. `smoothstep(amount)`, `easeIn(amount)`, and `easeOut(amount)` clamp `amount` to 0–1 and return an eased 0–1 value.
- `list.at(index)` returns `Option<T>`. `list.updated(index, value)` returns `Result<List<T>, String>`. Both use zero-based indices. `list.append(value)` adds one element, `list.concat(items)` joins lists of the same type, and `list.length()` returns the element count. `list.map(item => expression)` makes a list of the expression's value for each element, and `list.filter(item => condition)` keeps the elements whose condition is true; the function is written in place, sees the locals around it, and its parameter cannot reuse a local's name. `range(count).map(index => post(index))` builds a list without a loop and a `var`.
- To accumulate up to 4,096 values in a loop, write `items = items.append(value)`. For numbers, points and pose keys, consecutive appends to the same local take linear total work while the list stays private. Reading it preserves the previous value and makes the next append copy the list. Lists of meshes, records or other lists still pay for growth on each append. Saved snapshots, including the list being iterated by `for`, retain their contents.
- `track(gates, width, finish, seed = 0)` places ordered gates and seeded obstacles. `rally(rover, course, trigger, view = "chase", tickRate = 60, gameMesh, arch)` creates a game. The trigger receives `(EntityId, Int, Int)` for the racer, gate number, and next expected gate.
- `take.entity(name)` resolves the captured binding. `take.events<Event>()` selects a typed channel. Use `.where(e => …)`, `.exactlyOne()`, or zero-based `.occurrence(index)`. Iterate the query directly with `for` or call `.length()` to count the matches. Filtered results keep capture order, including ties in the same tick. An empty query runs the loop zero times. Event records expose their authored fields and a rational `.time` at the end of the tick. For a field such as `fraction` recorded from a collision, use `e.timeAt(e.fraction)` to cut on the actual contact. It uses the same clock as [game sounds](#game-audio-and-takes), even after retiming. Fractions run from 0 to 1, with 0 at the start of the tick and 1 at `e.time`. Initial events stay at zero.
- `take.startTime()` and `take.endTime()` give the bounds of the recording on its original clock. `take.duration()` is the difference. Use `take.window(take.startTime(), take.endTime())` for the whole performance.
- `take.positionAt(id, time)` reads a stage object's held world position as `Option<Point3>`. `take.speedAt(id, time)` returns `Option<Float>` in meters per second from the displacement between that tick and the next, including any jump. Both use the original recording clock and work for unrigged objects. [Use captured motion in a scene](scenes.md#derive-effects-from-captured-motion).
- `take.window(start, end)` creates a validated clip. `follow(entity, distance, angle = 0deg)` supplies a camera for `clip.withCamera(…)`. `clip.withCameras([cameraKey(0s, follow(racer, 7m, 35deg)), cameraKey(2s, follow(racer, 4m, 8deg), "out")])` moves a follow camera: distance and angle go from key to key with the same easings and timing rules as [`withViews`](scenes.md), every key must name the same socket, and an angle is blended as a number, so 350° to 10° turns the long way round. `card(title, subtitle, duration)` creates a title and `showcase(mesh, duration)` rotates a procedural asset. `clip.withCaption(text)` burns a caption into the picture. `clip.shot("run-up")` names a stretch of the film; `riffglass check Film` lists each named shot with its start and end, and `riffglass render Film --shot run-up` delivers that shot alone as `film.run-up.mp4` and `.wav`, drawing only its frames. A shot's sound is the same samples as that stretch of the whole film; its picture is encoded on its own. Names are unique in a film and use lowercase letters, digits and hyphens. You can direct the camera before or after naming a single shot. Shots are delivered from the command line only, without subtitle files. `clip.withTypography(style)` applies shaped type, alignment, fallback fonts and safe areas to the clip's text. [Film typography](typography.md)
- `subtitleCue(start, end, text)` defines a timed cue. Use `subtitles([…])` to assemble a track or declare a pinned `SubtitleTrack` with `subtitleFile(path)`. `clip.withSubtitles(track, at = 0s, burn = false)` attaches the track to the clip. [Subtitle interchange](subtitles.md)
- `clip.duration()` returns the exact running time after edits. `levels.duration()` gives the span measured by `audioLevels`.
- `clip.fitDuration(duration)` plays the whole clip in the given positive time. A window from launch to first contact can fill exactly 24 frames with `flight.fitDuration(seconds(24, 24fps))`, even if contact falls between ticks. Existing sound changes speed and pitch with the picture. Add a score afterwards to keep it at concert pitch. See [fitting a shot](scenes.md#fitting-a-shot).
- `clip.retime(numerator, denominator = 1)` plays the clip at an exact speed ratio, shortening or extending its duration while preserving its source window. Chained ratios multiply. Authored take sound samples follow the same speed as the picture. Legacy event tones start at the retimed event and keep their delivery-time envelope.
- `compose([clips])` wraps a sequence as one clip. `clip.trim(start, end)` takes a half-open window in that clip’s current playback time. Trims and speed ratios can wrap nested sequences. Rendering and the audio mix share the same normalized clip intervals.
- `footage(source, sound = true)` plays an imported MP4. `still(source, duration)` holds an imported PNG or JPEG. `clip.narrate(source, at, gain = 1, pan = 0)` mixes an imported WAV from a time in the clip. [Media profile and example](media.md)
- `imageSequence(source)` plays a pinned numbered PNG or JPEG range at its imported rational rate. The same clip supports trims, retimes, overlays, and narration. [Numbered sequence walkthrough](media.md#cut-a-numbered-image-sequence)
- `sceneShot(scene, duration)` samples an authored `Scene3D`. `clip.withView(view)` sets the projection and view for a scene shot or a baked 3D game. [Scene and camera contract](scenes.md)
- Use `mesh.turntable(duration)` to spin a model or [`mesh.orbit(duration)`](scenes.md#orbit-a-stationary-model) to carry the camera around it. Both return a lit, fitted 3D clip.
- `clip.moveView(from, to, easing = "inOut")` moves between two `View3D` values across the current clip. For a timed hold, intermediate views or a curved path use [`withViews`](scenes.md#fitting-a-shot).
- `boxCollider(…)`, `meshColliders(…)`, and `collisionWorld(…)` provide collision geometry for `moveBox`, `overlapBox`, and `raycast`. [Collision queries and examples](collision.md)
- `clip.score(sound, at = 0s, gain = 1, pan = 0, bus = …)` plays one sound from a time inside the clip. Choose a named `sound`, `tone(…)`, `noiseBand(…)`, `resonate(…)` or `tune(…)`. A loop may score many cues on the same picture within the 16,384 audio segment limit. Give it a bus for stem delivery. The sound ends with its own last sample or the end of the clip, whichever arrives first. As with narration, gain is 0–4 and pan is −1 to 1. Chaining calls layers the parts. The [Meridian score](examples/meridian.rg) combines two tunes with chimes and echoes, then fades the whole mix.
- `clip.scoreAt(sound, object, radius, at = 0s, gain = 1, bus = …)` keeps a cue attached to a named 3D object or group. The current camera listens, including its roll and travel. Level falls linearly to silence at `radius` (0.01–20,000 m). [Follow a moving source](audio-mix.md#follow-a-moving-source) through a cut, an overlay or a recorded game.
- `clip.overlay(clip, at, …)` places a picture over another clip with opacity and a normalized rectangle. `dissolve(first, second, overlap)` crossfades picture and sound. `clip.audioGain(gain, fadeIn, fadeOut)` controls the mix over time. [Layer and audio rules](compositing.md)
- `ellipseMask`, `roundedMask`, `polygonMask`, and `imageMask` construct reusable `Mask` values. Pass one to `overlay` or `.withMask`, or paint a procedural outline with `shape`. [Mask geometry, image channels, and alpha delivery](compositing.md#shape-a-picture-with-masks)
- `rate(numerator, denominator)` builds an exact frame rate. `seconds(frames, fps)` explicitly converts frame counts to time.

## Unfurl a petal

![Copper petals curling outward in three layers around a ring of golden stamens](examples/crown.jpg)

[The Crown example](examples/crown.rg) uses one petal 27 times. Its path first rises, then bends outward and curls under. A pair of radii at each knot lets the thickest section sit closer to the stem than the widest one.

```riffglass excerpt=examples/crown.rg
fn petal(open: Float, sides: Int, steps: Int) -> Mesh {
    return petalPath(open).sweep([
        point2(0.012m, 0.011m), point2(0.045m, 0.035m),
        point2(0.125m, 0.039m), point2(0.172m, 0.028m),
        point2(0.16m, 0.019m), point2(0.062m, 0.01m),
        point2(0.003m, 0.002m)
    ], sides = sides, steps = steps, twist = 16deg).smooth(72deg)
}
```

Each ellipse lies across the path. With zero roll the first radius points along the projection of +X, or +Y if the initial tangent is within about 18° of either X direction. The second follows the tangent crossed with the first. Choose sides divisible by four to hit both axes. The fourth pair gives a full width of 344 mm and a thickness of 56 mm.

Keep the twist per step, including any loop correction, below 90°. Thin sections may need more steps. `RG302` flags local folds, inward faces and triangles that collapse or flip on conversion to float32. Keep tiny details near the origin. Separate spans can still intersect, so leave clearance around turns.

Use the same knot count, sides and steps in both poses. `.withShape("spread", …).morphNormals()` moves the vertices and normals while keeping the first pose’s UVs. The baked veins stay on the same surface points. The `bloom` clip opens all three layers in 2.1 seconds.

From the repository root, build an [editable GLB](interchange.md) and render the frame shown here.

```sh
node bin/riffglass.mjs init flower --template asset
cp docs/examples/crown.rg flower/main.rg
node bin/riffglass.mjs build Crown --editable --project flower
node bin/riffglass.mjs render Unfurl --frame 54 --size 1152x864 --spatial 2 --project flower
```

For a smaller model, change the input to `input Crown: Mesh = Blossom(8, 2)`. This reduces the full flower from 30,756 to 9,588 triangles. For close-ups compare detail on one petal with `node benchmarks/sweep.mjs`.

| Sides × steps | Triangles per petal | RMS distance | Largest distance | CPU time for both poses |
| --- | ---: | ---: | ---: | ---: |
| 8 × 2 | 208 | 6.30 mm | 20.68 mm | 1.28 ms |
| 16 × 5 | 992 | 1.40 mm | 5.42 mm | 5.66 ms |
| 32 × 10 | 3,904 | reference | reference | 24.10 ms |

Distances compare 3,904 side samples across both poses at matching span distances and angles against the densest mesh. The reference itself approximates a smooth surface. The [machine-readable report](benchmarks/interchange-crown.json) records the revision, settings, measurements and GLB checks. Timings cover mesh evaluation with a fresh cache, excluding compilation, texturing, morph data and rendering. One shared AMD EPYC 7763 host, Node 24.22.3, median of 23 batches of three after six warmups. Rerun on your machine for local costs.

With Blender on the path, `node benchmarks/interchange.mjs --crown` compares both GLB layouts at five times and returns the editable model through Blender. In Three.js r187 and Blender 4.3.2, each importer checked 461,340 indexed corners and the layouts differed by less than 0.000001 m. The return kept 29 part IDs, 30,756 triangles, one paint map, the `spread` shape and the `bloom` clip. The model carries the baked paint and animation. Recreate the shot’s sky, camera and lighting in the receiving application.

### Film the flower at daybreak

[![Four frames showing a close copper vein, pollen coming into focus, lifting grains and the whole flower](benchmarks/demos/crown/frames.jpg)](benchmarks/demos/crown/Daybreak.mp4)

[Watch Daybreak with sound](benchmarks/demos/crown/Daybreak.mp4) · [Shot and score](examples/crown/daybreak.rg) · [Playback checks](benchmarks/demos/crown/verification.json)

The camera starts on a vein. Within half a second the stamens come into focus. A moving panel warms from blue to amber as 61 grains of pollen rise. The shot opens the same `spread` shape between 250 ms and 2.88 s. Seven synthesized notes and a filtered rush of air make the stereo score.

Combine both sources in a fresh asset project. The second file uses the geometry and sky from the first. Set `RIFFGLASS_CHROME` to your Chromium executable or omit `--chrome` and its value to use Playwright’s bundled Chromium. FFmpeg encodes the movie.

```sh
node bin/riffglass.mjs init sunrise --template asset
cat docs/examples/crown.rg docs/examples/crown/daybreak.rg > sunrise/main.rg
node bin/riffglass.mjs render Daybreak --project sunrise --size 960x540 \
  --renderer webgl --chrome "$RIFFGLASS_CHROME" --temporal 2 --loudness=-16
node bin/riffglass.mjs verify-film build/daybreak.960x540.aa1.t2-s180.webgl.video.manifest.json \
  --project sunrise --compare
```

The [WebGL render](render-quality.md#choose-a-linux-webgl-driver) used Mesa llvmpipe (`RIFFGLASS_GPU=mesa` on Linux). The filename records the default shutter of 180°. The shot overrides it with 156° and shares four aperture samples across two shutter times per frame. The verification report compares all 84 decoded H.264 frames to their PNGs and checks 3.5 seconds of stereo AAC against the WAV master.

To take the scene into another renderer, run `node bin/riffglass.mjs render Daybreak --project sunrise --glb --size 960x540`. `node benchmarks/sweep-daybreak.mjs sunrise` compares 84 camera poses, 5,124 pollen transforms and 2,268 petal weights with playback in Three.js. The maximum position error was below 0.000001 m.

The stock Three.js r187 loader holds the initial field of view. [Play the zoom in Three.js](interchange.md#play-zoom-and-light-cues-in-threejs) with the optional helper. The glTF validator reports incomplete support for [animated zoom](formats.md#animated-scenes), so the benchmark also checks all 84 fields of view directly in the file. Recreate the focus pull, panel lights, sky, shadows, display effects and sound in the destination.

## Name mesh parts and override materials

Set asset budgets in `riffglass.json` with `"budgets": { "triangles": 2000, "parts": 64, "textures": 4 }`. Each limit is optional. `check`, `build`, Studio and MCP stop at the export with `RG442` and list every limit a mesh exceeds. The asset manifest records the `triangles` and `pieces` counts.

Assign a stable key to a piece or group with `.namedPart(key)`. The method takes an unnamed mesh and assigns one key to all its pieces. Keys use slash-separated identifiers, are case-sensitive, and can contain up to 128 characters. When instancing a keyed mesh, use `.namespaceParts(prefix)` to distinguish each instance. `merge` reports a duplicate key from separate inputs.

```riffglass excerpt=examples/parts.rg
let deck = box(settings.width, 0.2m, settings.span).namedPart("deck")
let side = merge([rail, posts]).namespaceParts("west")
let bridge = merge([deck, side])
let finished = bridge.paintPart("deck", "#4da98d")
```

`.paintPart(key, hex)` applies the final sRGB base color to every piece with that exact key. A missing part raises `RG430` at the override. Keep overrides outside the geometry recipe to reuse them across parameter sets. `rig.moveSocket(id, at)` moves a named rigid socket in a variant and reports a missing socket at the call. A changed socket position requires a new capture for an edit that follows that rigid rig's original socket contract. [Take appearance rules](#replace-appearance-in-a-take)

`mesh.opacity(amount)` makes a mesh see-through: `0.4` shows 40% of the surface and 60% of what is behind it. `.opacityPart(key, amount)` does it for one keyed part, and `1` makes a part solid again. The amount must be above 0 and at most 1. [Scenes](scenes.md) says how see-through parts are drawn.

The GLB groups primitives by part key and color and stores `extras.riffglassPart` on their primitives and materials. The collision sidecar stores the same key in each named shape's `part` field. Atlas cells carry their pixel pivot and the atlas records its pixels per meter. Build manifests include reachable controls and their values, output hashes, bounds, and final named materials. `riffglass check CreekCrossing --json` and the Studio inspector expose the same asset dimensions and groups before a build. [glTF 2.0 specification](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html) · [Working bridge fixture](../templates/asset/main.rg)

## Map a texture to a mesh

Copy `bridge-deck.png` into a project initialized with `--template asset`. Import it with `riffglass ingest bridge-deck.png`. Use the returned path for the input below and append the variant to `main.rg`. [Sample deck image](media/bridge-deck.png)

```riffglass excerpt=examples/parts.rg
// The path is the pinned object that riffglass ingest reports.
input deckMap: Texture = textureFile("media/objects/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef.rgmedia")
const TexturedCreek = CreekCrossing.texturePart("deck", deckMap)
export TexturedCreek to "assets/textured-creek.glb"
```

`riffglass build TexturedCreek` embeds the image in the GLB and samples it in the directional atlas. `mesh.withTexture(texture)` applies it to the whole mesh. Both methods set the receiving base color to white. Use `.paint()` or `.paintPart()` afterward to tint the map in linear sRGB.

`mesh.withNormalMap(texture, strength = 1, repeats = 1)` and `mesh.normalPart(key, texture, strength = 1)` add surface detail without faces: the image's red, green and blue turn the lit normal along the texture's u, up the image, and out of the surface (the glTF tangent-space convention), and `strength` from 0 to 4 scales the turn. `repeats` from 1 to 256 lays the normal image that many times across the mesh while its other images lie as they did, for fine grain over a wide surface such as raised land. GLB export and import keep that extra repeat as a uniform `KHR_texture_transform` scale on the repeating normal texture. It works on lit 3D scenes in films and games, on top of paint, a color texture or `material()`. The GLB carries it as the material's `normalTexture` with a `TANGENT` for every point. A rigid GLB with normals and tangents keeps its authored directions and handedness, including across seams and mirrored nodes. An absent basis is derived from the UVs. Texels are sharp squares unless the mesh calls `smoothTextures()`. Unlit scenes, the directional atlas and Rally views ignore it, and a normal map counts toward the `textures` budget.

`mesh.withSurfaceMap(texture)` and `mesh.surfacePart(key, texture)` vary the finish across a surface: the image's green scales the roughness and its blue scales the metallic value that `material()` set (glTF's metallic-roughness layout). `mesh.withGlowMap(texture)` and `mesh.glowPart(key, texture)` scale the `material()` glow color by the image's color. Without `material()` the map decides alone: a surface map starts from fully metallic and fully rough, a glow map from a white glow on the default finish, and a glow color left at black becomes white. Both are drawn in lit 3D scenes in films and games, exported as `metallicRoughnessTexture` and `emissiveTexture`, ignored by unlit scenes, the directional atlas and Rally views, and counted toward the `textures` budget.

`mesh.withShadeMap(texture)` and `mesh.shadePart(key, texture)` dim the sky light a surface receives by the image's red: 255 leaves it alone, 0 removes it. Sun and lamp light are not changed. It is drawn in lit 3D scenes in films and games, exported as glTF `occlusionTexture`, and counted toward the `textures` budget.

Pattern images are made by code, so a textured mesh needs no file. Each is an `input` of type `Texture`, repeats at its edges, and is the same on every machine:

- `checker(size = 64, cells = 8, first = "#ffffff", second = "#20242c")`: squares, `cells` to a side, starting with `first` at the top left.
- `stripes(size = 64, bands = 8, first = "#ffffff", second = "#20242c")`: bands running across.
- `bricks(size = 128, rows = 8, first = "#b5523b", second = "#d8d2c4")`: bricks in `first` with joints in `second`; a brick is two rows long and `rows` is even.
- `noise(size = 64, cells = 8, seed = 0, first = "#000000", second = "#ffffff", layers = 1, ridged = false)`: soft blotches between the two colors, `cells` to a side; another `seed` gives another image. `layers` from 2 to 6 adds finer blotches on top, each layer with twice the cells and half the strength, for stone, clouds or dirt; the finest layer needs 2 pixels or more per cell. `ridged` takes each layer as its distance from its middle, which draws dark creases where a layer crosses it: veins, or with `raised()` the valleys of land.
- [Programmable materials](fields.md) combine scalar and linear-color expressions into a `Surface`. Apply `mesh.withSurface(look)` for animated shading in a lit game or shot. Use `bakeSurface(look, size = 256, map = "color", time = 0s)` to create textures.
- `sunlit(heights, sun, shade = "#602000", light = "#e08060", height = 8, low = 0.5)`: a color image of land with the sun's light painted in, the way Three.js's terrain example shades its land. `heights` is a square image read by brightness, such as the `noise()` a mesh was `raised()` by; `sun` points from the land toward the sun and stands above it. A texel is `light` where it faces the sun squarely and `shade` where its slope lies along the rays, and goes on past `shade` to black where it faces away; `low` (0 to 1) darkens low land by that share. `height` is how far white stands over black, in texels (up to 4096): the land's true height, or several times it for stronger shading. Limits: slopes shade but hills cast no shadow on one another; heights are read from 8-bit brightness, so a very large `height` shows steps; the scene's own sun lights the land a second time, so give that a weak sun and strong sky light; see [terrain.rg](examples/terrain.rg).
- `relief(texture, depth = 2)`: a normal map for `withNormalMap` from any square image's brightness. Light stands `depth` texels above dark; a negative depth sinks it instead, as for the joints of a brick wall.
- `ripples(size = 512, seed = 0, steep = 1)`: a normal map of open water's fine ripples for `mesh.drifting()`, 128, 256 or 512 pixels square, that repeats. Five layers of crossing waves, each twice as fine as the one before, are creased where they crest; `seed` picks another surface, and `steep` from above 0 to 4 scales the slopes, which at 1 lean about 6° on average. Limits: the ripples have no wind direction; it is a made surface, not a photographed one, and reads busier close by than Three.js's `waternormals.jpg`.

`size` is 16, 32, 64, 128, 256 or 512, and the count must divide it evenly, leaving 2 pixels or more each. These images count toward a target's texture budget like any other.

`input shade: Texture = occlusion(mesh, size = 64)` traces such an image from the mesh itself: each point is as bright as the share of its surroundings that the mesh does not block, so creases and the foot of a wall come out darker. Prepare the mesh with `.unwrapShade()` for a separate atlas or `.unwrap()` for a shared one. Apply `mesh.withShadeMap(shade).smoothTextures()` to that same mesh. `size` is 64, 128, 256 or 512; the mesh may have up to 20,000 triangles. Like `textureFile`, it is only allowed in an `input` declaration. The image counts toward the target's 8 MiB of texture pixels. It is traced once per build (a few seconds at 256) and stored in a packaged game, which does not trace it again. Limits: faces are treated as flat, other objects in a scene cast nothing, small faces of a curved mesh each need a few pixels of the image, and the image does not follow a mesh that later bends or changes shape.

`mesh.smoothTextures(anisotropy = 8, space = "srgb")` blends the four nearest texels of every image on a part. Without it, the default is a sharp square per texel. At a distance, the rasterizers choose between two adjacent mip levels to reduce speckling. Color and glow mipmaps average light. Data maps (normal, surface and shade) average their stored channels. At grazing angles the renderers take up to `anisotropy` samples along the long edge of the pixel footprint, from 1 through 8. A drifting mirror always uses its own eight-tap limit for normal ripples.

With `"srgb"` the renderer blends encoded color and glow values, preserving the original appearance of `.smoothTextures()`. With `"linear"` it blends light, so a halfway sample between black and white gives about 188 instead of 128 on an 8-bit display. These settings leave data maps unchanged. Use `.smoothTextures(1, "linear")` for ordinary trilinear filtering like a glTF player. Path tracing samples the full resolution image at each ray. GLB writes a trilinear sampler and carries the two Riffglass settings in material extras.

`mesh.repeatTextures(across, up = across)` shows every image on the first UV set that many times across and up each face's image area instead of once, from above 0 up to 64; the counts need not be whole. Past the image's edge it starts again, so use an image whose edges match, such as the pattern images above. Calling it again replaces the counts, and `repeatTextures(1)` removes them. A GLB export writes the counts into the texture coordinates and names a repeating sampler. The film renderer and the WebGL stage view repeat; Rally views, sprite atlases and `occlusion()` have not been tried with it.

`mesh.uvRegion(left, top, width, height)` moves the primary UV coordinates into a rectangle of a texture atlas. The rectangle is in [0, 1] with the origin at the top left. Width and height must be positive. For example, `merge([head.uvRegion(0, 0, 0.5, 1), tail.uvRegion(0.5, 0, 0.5, 1)]).withTexture(atlas)` lets two pieces with the same finish share an image and material in the game and the GLB. Leave margins around each painted region to prevent mip filtering from leaking colors between regions.

The mapping is `(left + width × u, top + height × v)`, applied once per corner. Coordinates already outside the unit square may extend beyond the region. A box or wheel retains its original projection when moved or turned afterward. A second UV layout is untouched. Per-map placements and repeats still apply after the remap. Use `.unwrap()` when the faces must not overlap.

`mesh.unwrapShade()` packs the faces into a second atlas for the shade map. It keeps the existing paint layout, normal directions and repeats. For example, build `const wall = box(3m, 2m, 0.1m).withTexture(tile).repeatTextures(3, 2).unwrapShade()`, bake `input ao: Texture = occlusion(wall, 256)`, then use `wall.withShadeMap(ao)`. Each wall face receives its own shadows, even where paint repeats. Move any other image using the second set back to set 0 before replacing that atlas.

`mesh.placeTexture(channel, scaleU = 1, scaleV = 1, offsetU = 0, offsetV = 0, rotation = 0deg, repeat = false, set = -1)` places an existing `"color"`, `"normal"`, `"surface"`, `"glow"` or `"shade"` map on each part that has one. Scale and offset values range from −64 to 64. UVs are scaled, rotated about the top left and translated, in glTF order. A positive quarter turn sends (u, v) to (v, −u). A negative scale flips an axis. For example, `.placeTexture("normal", scaleU = 6, scaleV = 2, rotation = 15deg, repeat = true)` turns and repeats detail without moving the paint. A new placement replaces the previous one for that image, including a normal map's own repeats. Set −1 keeps its layout, 0 uses the primary layout and 1 requires a second one. Set 0 first applies any `repeatTextures` counts, which also enable wrapping. Set 1 uses the placement alone. Use the original untransformed, clamped shade atlas when calling `occlusion()`.

A GLB material can read two UV sets. Paint, normal, metallic-roughness, emission and occlusion images can each keep their own offset, rotation, scale and clamp or repeat mode. This lets a tiled surface use a second, unique atlas for baked shading. Mesh transforms, shape animation, joint deformation and game recordings keep the coordinates. `unwrap()` replaces both sets and their placements with one new atlas. See [import limits](formats.md).

A box and a wheel have a fixed layout per face. A revolved solid (`revolve`, `sphere`, `cylinder`, `cone`, `torus`) wraps the image once around its axis, reading left to right from outside, and runs it along the profile by distance, upright for a profile drawn from the bottom up. Any other solid projects the image flat onto each face along the nearest axis unless you call `unwrap()`. Boolean operations and `simplify` drop a layout.

Boxes project the full image onto each face. Wheels project each cap and unwrap one turn around the tread, with a seam at U = 0 and 1. UVs use the upper-left image origin and nearest sampling with edge clamp. The source profile accepts opaque PNG or JPEG stills up to 1024 × 1024 pixels, with a cumulative limit of 8 MiB of decoded texture data and 256 input paths per target. Alpha and incompatible media report a source diagnostic. [glTF 2.0 texture contract](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html)

Assets and timeline previews use the materialized texture. Standalone games and baked takes embed texture pixels so they can play away from the original source. Stage scenes support software and WebGL rendering. Textured Rally chase views use software rendering and WebGL delivery records that fallback in its renderer profile. [Texture and renderer conformance](../test/textures.test.mjs)

## Simulation, captures and film samples

### Code-defined grid games

A grid declaration supplies `width`, `height`, `initial`, `step`, and `draw`. Optional `tickRate` defaults to 10 Hz. Optional `instructions` is displayed in the browser. The `step` field names a system that accepts the initial state’s record type and a `GridInput` and returns the same record type. `GridInput` carries the boolean fields `up`, `down`, `left`, `right`, and `action`, the integer `tick` being processed and two floating-point axes, `axisX` and `axisY`. [Pointer input](#pointer-input) works on boards and 3D stages.

The `draw` field names a deterministic function from the state record to `List<Tile>`. Use `tile(x, y, "#caff69")` with zero-based integer coordinates. The origin is the top-left corner. Tiles paint in list order. Each axis supports 2–64 cells. A tick publishes its effects and state only after both its transition and layout succeed.

Use `riffglass init switchyard --template game` for a complete two-switch puzzle. `riffglass capture Switchyard --input solve.json` runs a project-relative input script whose `commands` contain a positive `ticks` count and a list of distinct held `keys`. An empty `keys` list advances time without input. The capture stores the discrete board per tick, typed events, and replay checkpoints. A video can query those events and sample the board without rerunning the game. Cuts hold the latest board state until the next tick.

### Entities and queries

An `Entities` store holds things made of records. Any record can be a part of an entity, an entity holds at most one part of each record type, and systems ask for the entities that have the parts they work on. [`swarm.rg`](examples/swarm.rg) builds a whole arena game this way.

```riffglass excerpt=examples/swarm.rg
// Moves everything that has a position and a velocity and is not frozen, bouncing off the arena edge.
fn drift(start: Entities) -> Entities {
    var things = start
    for id in things.without<Frozen>(things.with<Position, Velocity>()) {
        let at = things.get<Position>(id)
        var speed = things.get<Velocity>(id)
        if at.x + speed.dx < 0 || at.x + speed.dx >= Width { speed = Velocity(-speed.dx, speed.dy) }
        if at.y + speed.dy < 0 || at.y + speed.dy >= Height { speed = Velocity(speed.dx, -speed.dy) }
        things = things.set(id, speed).set(id, Position(at.x + speed.dx, at.y + speed.dy))
    }
    return things
}
```

| API | Behavior |
| --- | --- |
| `entities()` | An empty store. |
| `store.spawn([Position(1, 2), Drone()])` | A store with one more entity made of those parts. `store.newest()` is the `Entity` spawned last. |
| `store.with<A, B>()` | The entities that have every named record, up to eight, in the order they were spawned. |
| `store.without<A>(entities)` | The entities of a list that have none of the named records. |
| `store.only<A>()` | The one entity that has `A`. It stops with `RG302` when there are none or several. |
| `store.first<A>()` | `Option<Entity>`: the earliest entity that has `A`. |
| `store.get<A>(entity)` | The entity's `A`. It stops with `RG302` when the entity is gone or has no `A`. |
| `store.find<A>(entity)` | `Option<A>`, for an entity that may be gone or may lack `A`. |
| `store.has<A>(entity)`, `store.alive(entity)`, `store.count()` | Checks and the number of entities. |
| `store.set(entity, part)` | A store where the entity has that part, replacing one of the same record. |
| `store.remove<A>(entity)` | A store where the entity has no `A`. |
| `store.despawn(entity)` | A store without the entity. Despawning one that is already gone changes nothing. |

A store is a value like any other: every edit returns a new store, so a loop over a query is not disturbed by edits made inside it, and a store in game state is recorded, replayed and saved with the rest of the state. An `Entity` can be stored and compared with `==`; it has no arithmetic, and an id is never given to a later entity. Record names inside `<…>` are checked at compile time, and `get<A>` has type `A`.

A store holds up to 4,096 entities of up to 32 parts each. Each edit copies the store's list of entities, so a tick that edits every one of N entities does work proportional to N²; the evaluation budget stops a tick that does too much with `RG303`. A save is limited to 64 KiB, which a store of several hundred small entities reaches. Adding a new record to those used as parts changes the save layout, so raise `saveVersion` and add a migration when you do. Records cannot be compared with `==`; compare their fields.

### Tilemaps

A `Tilemap` is an immutable grid of one-character symbols with a legend. Write it as rows of text, keep it in the game state, and replace cells as play changes them. [`vault.rg`](examples/vault.rg) is a complete game with coins that leave the map, a door that opens, and a guard that follows the player.

```riffglass excerpt=examples/vault.rg
const level = tilemap([
    "#############",
    "#..o#.....o.#",
    "#.#.#.###.#.#",
    "#.#...#...#.#",
    "#.###.#.###.#",
    "#...#...#...#",
    "#.#.#####.#.#",
    "#o#.......#D#",
    "###########E#"
], [
    tileKind("#", "#72507a", solid = true),
    tileKind(".", "#2d2845"),
    tileKind("o", "#ffd166"),
    tileKind("D", "#f576aa", solid = true),
    tileKind("E", "#d8ff89")
])
```

| API | Behavior |
| --- | --- |
| `tileKind(symbol, color, solid = false)` | Names one character. A color of `""` leaves the cell undrawn. |
| `tilemap(rows, kinds)` | Up to 128 by 128 cells and 64 kinds. Rows must be the same length and use only symbols in the legend. |
| `map.width`, `map.height` | The size in cells. |
| `map.at(x, y)` | The symbol at a cell, or `""` outside the map. Cell 0, 0 is the first character of the first row. |
| `map.solid(x, y)` | Whether the cell's kind is solid. Cells outside the map are solid. |
| `map.find(symbol)`, `map.count(symbol)` | The cells holding a symbol, in reading order, as `Cell` values with `x` and `y`; and how many there are. |
| `map.withTile(x, y, symbol)` | A copy of the map with one cell replaced. |
| `map.tiles(x = 0, y = 0)` | The drawn cells as `List<Tile>` for a grid game, offset by `x`, `y`. The map can be at most 64 by 64. |
| `map.path(fromX, fromY, toX, toY)` | The cells of a shortest route through open cells, moving up, down, left or right. It leaves out the starting cell and ends on the target. It is empty when there is no route, when either end is solid, or when both ends are the same cell. |
| `map.colliders(id, cell = 1m, height = 1m, layer = 1)` | Solid cells as boxes for a 3D `collisionWorld`. Cell 0, 0 has a corner at the origin, columns run along +X and rows along +Z. Each run of solid cells in a row becomes one box named `id_x_y`. |

#### Generated levels

Three generators return rows for `tilemap`, and a seed always gives the same rows. They run at build time in a `const` or during play in a system. [`burrow.rg`](examples/burrow.rg) builds each floor of a dungeon as the player arrives and checks it before use. [`warren.rg`](examples/warren.rg) builds a 3D maze from one seed, with walls, colliders and the goal all taken from the same map.

| API | Behavior |
| --- | --- |
| `mazeRows(width, height, seed, wall = "#", open = ".")` | A maze with exactly one route between any two open cells. Width and height are odd. |
| `roomRows(width, height, seed, rooms = 6, wall = "#", open = ".")` | Up to `rooms` rectangular rooms (1 to 32), each joined to the one before by a corridor. Fewer rooms are placed when they do not fit. |
| `caveRows(width, height, seed, fill = 0.45, wall = "#", open = ".")` | One connected cavern. `fill` is the share of rock before smoothing, from 0.2 to 0.6. |
| `map.stamp(x, y, rows)` | A copy with a hand-written module pasted at a cell. A space in the module keeps the cell under it. |
| `map.scatter(symbol, count, seed, on = ".")` | A copy with `symbol` placed on `count` cells that held `on`, chosen by the seed. When fewer cells are free, each gets one. |
| `map.reach(fromX, fromY)` | Every open cell that can be walked to, nearest first. The last one is a farthest cell. |
| `map.distance(fromX, fromY, toX, toY)` | Steps along a shortest route, or `-1` when there is none. |
| `map.connects(from, to)` | Whether every cell holding `to` can be walked to from the first cell holding `from`. A solid target counts when an open cell beside it is reached. False when either symbol is absent. |
| `cell(x, y)` | A `Cell` value. |

Layouts are from 5 to 127 cells on each side, and the outer ring is always wall. Every open cell of a generated layout can be walked to from every other. A generator does not place starts, goals or pickups: do that with `reach`, `scatter` and `stamp`, then check the result with `connects` and `count`, as `burrow.rg` does. Generation during play counts against the evaluation allowance of a tick like any other work; a 21 by 13 floor with three attempts fits, and a much larger one stops with `RG303`.

Among routes of equal length, `path` always returns the same one. It finds a route for one cell-sized mover and knows nothing about other movers. A game with `saveVersion` can keep a `Tilemap` in its state. Tiles are flat colors; a tilemap does not draw images.

### Heads-up display

A grid or 3D game can name a `hud` function from its state record to `List<HudItem>`. The packaged player draws the items over the view after every tick, at the view's size.

```riffglass excerpt=../templates/game/main.rg
fn yardHud(state: Yard) -> List<HudItem> {
    var switches = 0
    if state.north { switches = switches + 1 }
    if state.south { switches = switches + 1 }
    var items = [
        hudText("Moves " + text(state.moves), 0.03, 0.03, size = 20px),
        hudBar(switches / 2, 0.72, 0.04, 0.25, 0.03, color = "#b28af0")
    ]
    if state.done { items = items.append(hudText("Yard clear", 0.5, 0.44, size = 36px, color = "#ffd166", align = "center")) }
    return items
}
```

`hudText(text, x, y, size = 24px, color = "#ffffff", align = "left")` places up to 120 characters with its top edge at `y`. `hudBar(fill, x, y, width, height, color, back)` draws a meter filled from the left. Positions and sizes are fractions of the view from 0 to 1, with the origin at the top left. Text size is in pixels of a 360-pixel-tall view and scales with it. A HUD holds up to 64 items. `text(value, digits = 0)` writes a number with a fixed count of decimal places, and `+` joins two strings.

The HUD text is also appended to the viewport's accessible label. The HUD is not stored in takes, so films cut from a game do not show it. Rally games do not accept a `hud` field.

### Title and results screens

A grid or 3D game can opt in to the full-window player with `presentation`, `result` or both. Existing games keep their current page. The [Tidemark example](examples/tidemark/main.rg) sets both fields.

```riffglass excerpt=examples/tidemark/main.rg
    result = podium
    presentation = titleScreen("Tidemark", "Caldera Strait   /   Time trial", "#ff7448", cover, "Start run", "Boost")
```

- `titleScreen(title, subtitle = "", accent = "#ff7448", cover = …, play = "", action = "")` supplies menu text, a six-digit accent and optional button labels. Use plain strings or messages. Titles hold 1–80 characters, subtitles up to 160, button labels up to 40. A 3D game can supply a `Scene3D` for the opening image. It is sampled at zero and stays out of recorded poses and events. Without a cover the player draws the initial state.
- Use `titleScreen("Flight", action = "Lift").withActionOnly()` for a game with one main button. The player hides the direction pad and Move hint. Holding the button keeps `input.action` true, and a quick tap still lasts one tick. On tall portrait screens the player repeats HUD text above the button. Keyboard and controller bindings, including directions, remain available. Choose this layout or `.withTapButtons()` for a row of individual taps.
- `result` names a function from the state record to `Option<GameResult>`. Return `Option.None()` during play. On `Option.Some(gameResult(...))` the standalone player stops on that tick, shows the result and offers a restart. Put any finish animation before this tick. A scripted capture or JavaScript host can keep stepping. Its `GameSnapshot.result` reports the same result in source wording.
- `gameResult(title, detail = "", score = …, unit = "", digits = 0, lower = false)` accepts a title, a line of detail and an optional numeric score with a unit up to 24 characters and 0–6 decimal places. A lower time wins with `lower = true`. Unrounded scores compete. Starting from the beginning lets the player set a personal best for that build in local storage. Restoring a save permits practice. A result without a score keeps no record.
- Open **Settings** to change volume, controls, language when available or 3D resolution. Choose 640 × 360, 960 × 540, 1280 × 720 or 1920 × 1080. The HUD has its own resolution. **Saves & recording** holds saves when enabled, input downloads and project credits where supplied.

### Messages and languages

A `message` declares wording a player reads, with typed values. Calling it gives a `Text`, which `hudText` and a game's `instructions` accept. A `String` is also accepted wherever a `Text` is, and is never translated.

```riffglass
message Guide() = "Arrow keys move. Collect every gem."
message Gems(count: Int) = "{count, plural, =0 {No gems} one {# gem} other {# gems}}"
message Best(who: String, seconds: Float) = "{who}: {seconds:1} s"

fn hud(found: Int) -> List<HudItem> {
    return [hudText(Gems(found), 0.02, 0.02), hudText(Best("Ada", 41.25), 0.98, 0.02, align = "right")]
}
```

| In a template | Meaning |
| --- | --- |
| `{name}` | The value. Numbers use the digit grouping and decimal mark of the language shown. |
| `{name:2}` | A number with exactly that many decimals, 0 to 9. |
| `{count, plural, one {…} other {…}}` | Wording chosen by the plural rule of the language shown. The choices are `zero`, `one`, `two`, `few`, `many`, `other` and exact counts such as `=0`; `other` is required. `#` inside a choice is the count. |
| `{{` and `}}` | Literal braces, outside a plural choice. |

Values are `Int`, `Float` or `String`. A template that names a value the message does not declare stops `check` with `RG203`. A `Text` cannot be joined with `+` or stored where a `String` is expected, so translated wording cannot leak into game state, events or saves.

To add a language, put `locales/<tag>.json` beside `riffglass.json`, named after a language tag such as `pl` or `pt-BR`:

```json
{
  "name": "polski",
  "messages": {
    "Guide": "Strzałki poruszają. Zbierz wszystkie klejnoty.",
    "Gems": "{count, plural, =0 {Brak klejnotów} one {# klejnot} few {# klejnoty} many {# klejnotów} other {# klejnotu}}"
  },
  "ui": { "play": "Graj", "continue": "Dalej", "settings": "Ustawienia", "paused": "Pauza" }
}
```

- `messages` is keyed by message name; a message from another module uses its full id, such as `"levels.rg#Title"`. Each translation is checked against the source message: an unknown message, an unknown value or a malformed template stops the build with `RG444`.
- `ui` translates the player's own words: `play`, `continue`, `restart`, `settings`, `paused`, `volume`, `effects`, `music`, `voice`, `fullScreen`, `controls`, `done` and `language`. A Rally page takes its words here too: its readouts, start, pause and finish wording, buttons and touch pad, under keys such as `startRun`, `finishTime` and `gateSplit`. A phrase with `{0}` or `{1}` must keep the same values, in any order; `RG444` lists every key when one is unknown.
- `name` is what the language picker shows. Without it the picker uses the language's own name for itself.
- A message or word a file leaves out is shown in its source wording, and `riffglass build` lists the missing messages for each language under `locales`.

A built game carries every language. It starts in the first of the visitor's browser languages that the project has, and Settings offers a **Language** picker whose choice is kept in the browser per game. Arabic, Hebrew, Persian and Urdu set the page to right-to-left.

Translations do not change the game version, so takes, replays and saves stay valid when wording changes. The source wording is treated as English. The toolbar, the controls dialog, recording and save notices, and HUD text drawn in films are not translated. On a Rally page the notices under the view and the unit letters (`m`, `s`, `m/s`) also stay as they are, and a phrase with a count has one form, so languages with several plural forms need wording that suits any count.

### Game controls and live recordings

The packaged grid and 3D players expose **Up**, **Down**, **Left**, **Right**, and **Action**. Rally maps these controls to drive, reverse, steering, and boost. The default keys are arrows or WASD for directions, Space for Action, and either Shift for Rally boost. Hold or tap the on-screen movement buttons to play with a pointer. A short key, pointer, or controller button press carries through to the next simulation tick.

Open **Controls** to assign two physical key slots and one controller button per action. Select a key slot and press a new key. Use Backspace or Delete to clear the slot. To move an existing assignment, clear its old slot first. **Save controls** applies the profile to the current game and stores it when browser storage is available. A storage error keeps the profile active for the session. **Reset defaults** fills the dialog with the original bindings.

Players use the first connected controller that the browser recognizes with the standard mapping. The D-pad and left stick move, the south face button triggers Action, and the right trigger boosts in Rally. Set the left stick dead zone between 10% and 60%. Digital directions take priority over the stick on that axis. Grid and 3D games receive Boolean actions plus `input.axisX` (positive right) and `input.axisY` (positive up or forward). Each Float ranges from −1 to 1 in steps of 0.001. A digital direction gives full travel, with opposite buttons pressed together giving zero. Stick movement also sets the corresponding direction flags. Rally receives steering and throttle quantized to −1000 through 1000. A newly connected controller or resumed game waits for neutral before accepting movement. [W3C Standard Gamepad layout](https://www.w3.org/TR/gamepad/#remapping)

Escape pauses. Controller Start can start, pause, or resume play. Opening **Controls** or hiding the page pauses the game. If you turn off **Pause when the window loses focus**, the simulation continues with neutral inputs while the window is unfocused. Keyboard shortcuts and typing in fields stay available.

For a grid or 3D game, play from the initial state, pause, then open **Recording → Download inputs**. Place `session.inputs.json` in the project and bake it against the same build with `riffglass capture`. The file records logical actions and tick counts for the first 2,048 ticks. Partial stick movements add an optional `axes` pair. A script such as `{"commands":[{"ticks":24,"keys":["action"],"axes":[-0.35,0.8]}]}` holds Action and moves left at 35% and forward at 80%. Scripts and the [JavaScript player](javascript-api.md) take logical axis values after the dead zone. Digital keys override the corresponding axis. After restoring a save, reset the game to start another recording. Let the game run long enough to cover any post-event footage that your edit requests.

```sh
riffglass capture DockingBay --input session.inputs.json --out takes/final.take
```

A rally game is captured the same way: `riffglass capture TimeTrial3D --input drive.json` records a run in which `up` and `down` drive, `left` and `right` steer and `action` boosts. Without `--input` the rover is driven straight at full throttle to one second past the finish. The Rover Rally trailer is cut relative to the start, the third gate and the last gate, so it is 30 seconds long from either run.

Stage takes use compact JSON. Replay files marked `checkpointHash: "trajectory/1"`, `"trajectory/2"` or `"trajectory/3"` check every tick back to the start, including the initial state, draw inputs, mesh definitions, HUD, events, music and sound cues. The second format uses a rest mesh and clip clock for a playing skeleton. The third also covers [sphere motion between ticks](formats.md#stage-take-transforms) when present. Each checkpoint stores one cumulative SHA-256 digest. A change lasting a single tick shows up at the next checkpoint, even after the game returns to its original state. Replays without the marker still use the older snapshot comparison for a matching game build.

The capture prints the path to a checkpointed replay. Verify it with `riffglass replay DockingBay <replay-path>`. A Rally run offers **Download take** and **Download replay** directly when paused or finished. Verify `run.replay.json` against the game and build that recorded it. [Agent capture and replay jobs](mcp.md#build-import-capture-and-render)

### Pointer input

A game that reads any pointer field accepts a mouse, pen or finger on the game
picture. Both `WorldInput` and `GridInput` expose the same values.

| Field | Type | Meaning |
|---|---|---|
| `pointing` | Bool | A pointer sample is available this tick. |
| `pointerX`, `pointerY` | Float | Position from (0, 0) at top left to (1, 1) at bottom right, rounded to five decimal places. Both default to zero. |
| `pointerPressed` | Bool | The start of a press, including a tap between ticks. |
| `pointerDown` | Bool | A press or a held pointer. |

Use `pointerPressed` for a single selection and `pointerDown` to drag.
[Pick a 3D surface](scenes.md#picking-an-object) to get its object ID,
contact point, normal and texture coordinates. Check
`pointing` before reading a hover. The margins around a fitted picture ignore
presses. A drag stays on the nearest edge when it leaves the picture. The
first contact owns the drag. The on-screen buttons still work independently.
Pause, blur and cancellation release it. Up to eight quick presses can wait
for a tick. Other games keep the browser's ordinary touch behavior.

Here is a script that presses halfway across the picture, drags right for
four ticks and lifts the finger.

```json
{"commands":[
  {"ticks":1,"keys":[],"pointer":{"x":0.5,"y":0.25,"phase":"press"}},
  {"ticks":4,"keys":[],"pointer":{"x":0.8,"y":0.25,"phase":"hold"}},
  {"ticks":1,"keys":[]}
]}
```

Each command repeats the same sample every tick. Use `"press"` once per
tap, `"hold"` while down and `"hover"` for a position with no button pressed.
Omit `pointer` to stop pointing. A command can include keys and axes too.
The input script limit is 512 KiB for up to 2,048 ticks. Recordings from
games that never use these fields keep their existing format.

### Labeled controls for taps

Use `.withTapButtons` on a title screen to offer a second way to tap a
point in the picture. It works for a row of fixed instruments, a grid, or a
menu inside a stage. Keep moving objects under direct pointer control or
give them a separate game action. The coordinates stay fixed on the screen.

```riffglass
const keys = titleScreen("Chimes").withTapButtons([
    tapButton("Low", 0.25, 0.5, "#ffac50"),
    tapButton("High", 0.75, 0.5, "#55e3dc")
])
```

[Carillon](examples/carillon/README.md) maps five buttons to five moving bells.
[Aphelion](examples/aphelion/) combines drag aiming with buttons for small adjustments and a strike.
Set `presentation = keys` in the game. The standalone player supplies native
buttons below the image in place of the direction pad. It keeps the original
keyboard and controller controls. The number row triggers buttons from 1 to
8 unless the player has assigned that key to another control. Tab to a button
and use Enter or Space to activate it. On tall portrait screens the player also repeats
the HUD text at a larger size below the picture.

- Pass 1–8 buttons. Each label is a string or localized message of 1–32
  characters. The optional accent is a six-digit hex color.
- Coordinates run from 0 to 1, starting at the top left. A button generates
  one `pointerPressed` tick. The same recording and replay format works for
  a button, a mouse or a finger. The queue holds eight pending taps.
  The player ignores buttons during a drag or while the queue is full.
- Pausing clears pending input. Keep the game playable
  without touch by using the keyboard or controller fields in your system.

### Trace a game tick by tick

`riffglass trace Switchyard --input solve.json` plays a game through an input script without a browser and prints what each tick did:

```text
tick 8  keys action
  south  false → true
  event main.rg#GateOpened {"moves":6}
tick 9  keys up
  y  6 → 5
  moves  6 → 7
ticks 17 to 24  no change
Step time: median 1.352 ms, 95% within 2.242 ms, slowest 2.456 ms at tick 16; a tick has 125.000 ms.
```

- Each state field that changed is named by its path, such as `crew[1].hp`, with its value before and after.
- `--range 8:9` prints only those ticks, counted from 1; the game still plays from its start to reach them.
- If a step stops with an error, the trace ends at that tick with the error, where in the source it arose and the state the step was given, and the command exits with status 1.
- `--json` gives the same as data, with the state before the first printed tick and after the last.

The step time is the time the game's own rule and drawing code took in Node.js on this machine. It varies from run to run and is not the frame time of the game in a browser. Sounds played and the HUD are not printed.

A rally game has no state of its own, so its trace tells the rover's: `x` and `z` in millimetres, `speed` in millimetres a second, the `next` gate and the `finishTick`. In a script `up` and `down` drive, `left` and `right` steer and `action` boosts. With no `--input`, the rover is driven straight at full throttle to one second past the finish, as `riffglass capture` drives it. The printed text tells a run of ticks that hold the same keys and change only `x`, `z` and `speed` as one entry, such as `ticks 1 to 74  keys up`; `--json` keeps every tick.

### Save progress

Set `saveVersion = 1` in a grid or 3D game declaration to display **Save progress** in its standalone player. Players can save to the browser or download a portable `.rgsave` file. Restoring pauses at the saved tick with the layout evaluated from the saved state. Each browser save retains the previous valid checkpoint for recovery. Save files also work when a browser blocks local storage.

Saves carry the game’s module-path and declaration ID, tick rate, declared save version and state schema. Color and camera edits can share saves when those four properties match. Raise `saveVersion` when a gameplay change makes earlier state incompatible, even when the types stay the same. Saves store current state and a tick. Use capture and replay for input history and recorded events.

Save state supports scalars, exact `Time` and `Fps`, records, enums and nested `List`, `Option` and `Result` values. Files are limited to 64 KiB and state is bounded to 4,096 values and 32 levels of nesting. Target preflight reports `RG423` for unsupported state types, oversized initial state or versions outside 1–2147483647.

#### Upgrade a save

Keep a record that describes the old state and write a pure function that converts it to the next schema. In the game declaration, set the current `saveVersion` and list the conversion handlers.

```riffglass excerpt=../templates/stage/main.rg
record DockState(x: Length, z: Length, armed: Bool = false, won: Bool = false)
record DockStateV1(x: Int, z: Int, armed: Bool, won: Bool)

fn upgradeDockSave(old: DockStateV1) -> Result<DockState, String> {
    // Reject a save the new rules cannot represent.
    return Result.Ok(DockState(old.x * 1m, old.z * 1m, old.armed, old.won))
}

// Inside the game declaration
saveVersion = 2
saveMigrations = [saveMigration(1, 2, upgradeDockSave)]
```

Each listed starting version must have one path to the current version. A handler takes the source version's record and returns the next version's record or `Result<NextState, String>`. Return `Err` to explain why a particular save cannot be upgraded. Versions in an entry are increasing integer literals. A game can declare up to 16 migrations.

Riffglass checks the incoming save's game ID, tick rate, version, and legacy schema before running a handler. A legacy record or enum can have a new name if its complete serialized shape matches. Current-version saves still use their exact schema. The conversion preserves the saved tick and validates the resulting layout without advancing simulation. The player reports the upgrade on restore and writes the current format the next time the player saves.

```sh
riffglass migrate-save DockingBay player.rgsave --json
riffglass migrate-save DockingBay player.rgsave --out player-v2.rgsave
```

The default is a dry run. The report includes the input hash, versions, tick, whether the schema changed, and differences in the top-level state fields. Use `--out` with a new project-relative path to write a separate portable save. MCP clients can make the same read-only check. [Docking Bay migration](../templates/stage/main.rg) · [MCP tools](mcp.md)

### Game audio and takes

Declare a `sound` and call it from a gameplay system. `tone(hz, duration, endHz)` generates a swept sine with a short attack and a decay. Omit `endHz` for a fixed pitch. Use `riffglass ingest effect.wav` followed by `sound Chime = soundFile("media/objects/<sha256>.rgmedia")` for a recorded effect. WAV assets are materialized before play and embedded in the standalone build.

Use `noiseBand(hz, duration, endHz = 0, q = 0.85, seed = 0, attack = 4ms, release = 35ms)` for wind, surf, passing engines and percussion. The centre sweeps at constant octaves per second from `hz` to `endHz` in 20–16,000 Hz. Omit `endHz` or set it to zero for a steady band. A higher `q` narrows its range (0.25–20). The seed runs from 0 to 4,294,967,295. The sound lasts 5 ms to 5 seconds. The linear attack and release each take 0–5 seconds. Where the ramps overlap, the quieter one sets the level. The first and last samples are always silent.

```riffglass
sound Flyby = noiseBand(2600, 900ms, 180, q = 1.3, seed = 7, attack = 280ms, release = 620ms)
```

- `playSound(Chime, gain = 1, pan = 0, channel = "effects", fraction = 1)` plays a sound in a grid or 3D system. Gain runs from 0 to 4. A pan of −1 keeps the left channel, and a pan of 1 keeps the right channel.
- `playSoundAt(Chime, position, radius = 20m, gain = 1, channel = "effects", fraction = 1)` plays a sound from a `Point3` in a 3D system. The camera for that tick sets the listener and stereo orientation. Gain falls linearly to zero at the radius. A film can change the picture camera while keeping the captured mix.

Use `playSoundAt(Clack, hit.point, fraction = hit.fraction)` for a [sphere impact](collision.md#rolling-spheres). Sounds play in order of their fractions within the tick. Equal times keep source order. The default 1 plays on the tick boundary. A film places these cues on the exact [recorded clock](formats.md#game-sound-timing) even if the picture holds each pose for a full tick. Use `interpolated()` to see the motion between ticks too. Live Web Audio schedules a batch after the simulation step and preserves spacing within it. Speaker latency and dropped frames can still affect live sync.

A channel is `"effects"`, `"music"` or `"voice"`. It decides which volume setting of the player applies to the sound. Takes record the channel of each cue; a film mixes all three alike.

#### Music

A game plays looping music by naming a `music` function from its state to the layers that should be heard. [`burrow.rg`](examples/burrow.rg) keeps a drone playing and adds a melody once a floor's gems are taken.

```riffglass excerpt=examples/burrow.rg
sound Drone = tune(96, [note("A1", 2), note("E2", 2), note("G1", 2), note("D2", 2)])

fn score(state: Burrow) -> List<MusicLayer> {
    var layers = [musicLayer(Drone, gain = 0.6)]
    if state.map.count("o") == 0 { layers = layers.append(musicLayer(Sparkle, gain = 0.35)) }
    return layers
}

// Inside the game declaration
music = score
```

| API | Behavior |
| --- | --- |
| `note(pitch, beats = 1, gain = 1)` | A pitch from `"C0"` to `"B9"`, with `#` or `b` after the letter, such as `"F#3"` or `"Bb4"`. A4 is 440 Hz. |
| `rest(beats = 1)` | Silence for a number of beats. |
| `tune(tempo, notes, wave = "triangle")` | A sound that plays the notes one after another at `tempo` beats a minute. The wave is `"sine"`, `"triangle"`, `"square"` or `"saw"`. A tune lasts 0.25 to 16 seconds and holds up to 512 notes. |
| `musicLayer(sound, gain = 1, start = 0)` | One looping layer of a named `sound` declaration at least 0.25 seconds long. |

Each layer loops on a clock counted from its `start` tick, so layers of equal length that share a start stay in step however late one joins, and a restored save or a resumed game continues every layer where its clock says. Keep a tick in the state and pass it as `start` to begin a layer from its top at that moment. Changing a layer's gain does not restart it. A game holds up to four layers at a time, each a different sound, and they play on the music channel.

A take records each change of layers, and a film cut from it mixes every layer at the recorded phase and gain. In a film a gain change or a stopped layer takes effect at the tick, without a fade; the browser player fades over a few hundredths of a second. A tune has one voice: play two tunes as two layers for harmony. Four synthesized layers can each play a 16-second phrase with room for effects. The player generates their samples from the recipes. The recorded take stores the stereo samples for exact playback. Rally games do not play music.

A grid or 3D player covers its view with a menu whenever play is stopped: **Play** or **Continue**, **Restart** once play has begun, and **Settings**. Settings holds an overall volume and one per channel, **Full screen**, and the control bindings. Volumes are kept in the browser for that game. The menu wording is fixed and in English, and a game cannot add entries to it. Rally games do not have this menu. A Rally page has a **Settings** button instead: opening it pauses the run, and it holds an overall volume, an engine volume, **Full screen** and the control bindings, kept in the browser for that game. With sound on, a Rally run plays an engine note whose pitch and loudness follow the rover's speed; the note is made in the browser and is not recorded in takes or films. Once a run has finished, later runs show a lime outline on the road where the best run was at the same moment. The page keeps the best run's inputs in the browser and replays them beside the current run; saved inputs that do not finish at the saved time are ignored. The outline is not part of takes or films, and it does not collide with anything.

The standalone player unlocks audio on **Start** or **Play** and exposes a keyboard-accessible **Mute** button. Pausing or restoring a save stops active sounds. Captures store committed cue ticks, gain, pan and the sounds themselves as 48 kHz, signed 16-bit stereo PCM. A clip starts or ends its mix at its exact source window. A sound already playing when a cut starts carries its remaining tail, and retiming changes picture and audio speed together. Captured sound remains available after a source file is moved or replaced.

`resonate(pitch, duration, modes, attack = 4ms, release = 40ms)` builds a sound by adding damped sines. A struck bell can start bright while its lowest tone keeps ringing.

```riffglass
sound Bell = resonate("A3", 1800ms, [
    overtone(1, 0.8, 500ms),
    overtone(2.57, 0.23, 115ms),
    overtone(6.21, 0.12, 54ms)
], attack = 8ms, release = 180ms)
```

Each `overtone(ratio, gain, halfLife)` multiplies the pitch frequency by a positive ratio up to 128. The gain (above 0 and up to 4) halves every `halfLife`, from 1 ms to 30 s. Use 1–16 modes in the 20–20,000 Hz range. Give the sound 5 ms to 5 s and fit both fades inside it. The two edges use smooth fades. The mixer divides the sum by the larger of one and the total initial gain and leaves headroom. The player and film use the same 48 kHz recipe. [Waveform and playback tests](../test/resonance.test.mjs)

Tones, resonances, noise bands and imported effects last at most 5 seconds each. Tunes may run to 16 seconds. Games can package up to 64 sounds and 16 MiB of decoded PCM (about 87 seconds of stereo at 48 kHz), including up to 4 MiB of imported effects. Playback supports 32 simultaneous sounds and drops the oldest when a new cue needs space. Each take stores up to 4,096 cues.

### Rally games and shared timeline rules

Simulation starts at tick 0. Controls are quantized to integers. A tick samples throttle, steer and boost, moves the rover's forward and sideways speed toward what they ask for, integrates in integer millimeters, resolves track bounds and obstacles, visits forward gate crossings in course order, then records state. A cleared gate advances the race and calls the authored trigger with the gate and previous expected number. The browser accumulates elapsed time up to 250 ms per animation callback, runs up to 12 steps before drawing, and discards accumulated whole ticks beyond that budget. Best times are scoped to a content version and fall back to the current session if storage is unavailable. Full throttle gathers 6 m/s² up to 3 m/s (6 m/s with boost); releasing or reversing sheds 9 m/s²; steering reaches full sideways speed in under a tenth of a second. A crate, the start line or the track edge stops the rover dead in that direction. Speed has no effect on steering, and there is no skidding, damage or surface grip.

Baked takes contain the content version, stable binding, exact tick rate, one transform sample per tick, embedded scene data, and an ordered list of typed event payloads. Rally transforms interpolate linearly between samples. Stage takes hold the captured poses by default. Use [`clip.interpolated()`](scenes.md) for smooth stage motion at the film frame rate. Grid tiles still change at ticks. Input replays separately preserve controls and state digests at one-second checkpoints and at the final tick. The verifier compares the captured content version and reports the first inconsistent checkpoint. Named scripted captures are replaceable aliases. Original take bytes are stored by SHA-256 under `takes/objects/`. Large stage recordings [share unchanged poses](formats.md#recording-a-stage) across ticks automatically. A moving window of scenery can reorder objects while keeping each unchanged pose. Keep IDs stable and budget up to 85,000 new or changed placements and 8,192 mesh parts within 32 MiB.

### Replace appearance in a take

Declare a rigid rig with named local attachment points. Attach it to a Rally game with `.withRig(rig)` or to a mesh object inside an authored 3D game's scene with `object3d(...).withRig(rig)`. The capture stores the rig ID, sockets, and pose-channel profile for the bound object. Use `take.entity("Scout")` for Rally or `take.object("cargo")` for a rigged 3D object.

```riffglass excerpt=../templates/rover-rally/main.rg
const ScoutRig = rigidRig("scout", [socket3d("roof", point3(0m, 0.62m, 0.12m))])

// Inside a video using the Rover Rally template
let racer = race.entity("Scout")
let pass = race.events<CheckpointPassed>().where(e => e.racer == racer.id && e.number == 3).exactlyOne()
let updated = race.rebind(racer, Scout, ScoutRig)
let clip = updated.window(pass.time - 1s, pass.time + 2s)
sequence [clip.withCamera(follow(racer, distance = 6m, angle = -18deg, socket = "roof"))]
```

`rebind` creates an edited take value for this film. It applies a new mesh in the recorded local space and retains the original poses, scene, event schemas, and audio. Rally stores X/Z position in millimeters and steering in thousandths. Authored 3D takes store per-object world position in meters, yaw in degrees, and uniform scale. They hold the sampled pose until the next tick. If a 3D object is absent in a frame it stays absent in the edit. A named Rally camera socket offsets the chase camera in the rover's local space.

Authoring preflight checks the exact rig ID, socket names and positions, and the recorded pose-channel profile. It reports incompatible bindings at the source expression. Older takes can still be sampled and use their original appearance. To rebind a track, capture it with an explicit rig. Use the original capture's `takes/objects/<sha256>.take` path if you want the edit to survive changes to `takes/final.take`. Riffglass verifies the pinned SHA-256 when it opens that path.

```sh
riffglass capture TimeTrial3D
riffglass render CheckpointRefresh --frame 30 --size 640x360
# Change wheelRadius from 0.29m to 0.39m in main.rg. Keep the same take for this comparison.
riffglass render CheckpointRefresh --frame 30 --size 640x360
riffglass render CheckpointRefresh
```

The available rig profile covers rigid meshes and static socket positions. When the new geometry changes contact, capture a fresh run to show the revised physics. [Rover Rally source](../templates/rover-rally/main.rg) · [Docking Bay source](../templates/stage/main.rg)

### Timeline sampling

A lit 3D shot or recorded stage window can call [`.pathTraced(samples = 32, bounces = 3, seed = 0, clamp = 0, denoise = false)`](path-tracing.md) for indirect lighting, emissive area lights and reflections. Apply this setting before editing the clip into a sequence.

Timeline sequences concatenate clips. Clip boundaries are half-open. Output frame index `i` starts at `i / fps`. The output frame count is the ceiling of timeline length times fps. Frame requests are absolute, so repeated or out-of-order requests sample the same state. Audio cues derive from immutable events. An audio boundary uses the floor of seconds times 48,000, and range assembly preserves cue phase at the split.

## Delivery profiles

What each format drops from the source, and how damaged inputs are reported, is listed in [Format losses and damaged inputs](formats.md).

| Output | Current subset |
| --- | --- |
| GLB | Indexed static colored triangles with shared position and normal buffers, right-handed Y-up meters, positive Z forward in the game |
| Collision JSON | Per-part axis-aligned boxes in source coordinates and mesh bounds |
| PNG atlas | Eight evenly spaced directions in RGBA8 with angle, rectangle, and pixel pivot metadata |
| Standalone HTML | WebGL2 chase and sprite previews, with MSAA on the chase view where available. Software Canvas fallback. Keyboard, touch and gamepad input, take download, and local best times. A Rally page keeps the gate times of the best finished run in the browser, shows the gap at each gate while driving, and lists every gate against that run at the finish. Each image is written once, packed without loss where that is shorter, and opened before the game starts; this needs a browser with `DecompressionStream`. |
| PNG frames and WAV | Random access RGBA8 frames and signed 16-bit interleaved stereo PCM at 48 kHz |
| WAV stems | Per-bus 48 kHz stereo PCM with the exact sample range of the master and pre-clamp peak and clipping measurements |
| MP4 | FFmpeg H.264 and AAC-LC, sRGB to BT.709 transfer conversion and limited-range yuv420p, with PNG and WAV intermediates available |

The default software delivery uses deterministic PNG and MP4 frame sampling. The WebGL profile shares the browser chase shader, camera and poses for take footage. Titles and `showcase` use the software path. [Mesh.turntable](scenes.md#fit-a-rotating-model) builds a lit scene clip with a fitted camera for software and GPU rendering. Use `--renderer webgl` with a Playwright Chromium install, or add `--chrome` to select an existing Chrome executable. The profile writes `.webgl.*` deliveries and includes the browser, adapter and sample count in its frame-cache key. [Renderer profiles and comparison](benchmarks/README.md)

Use `--preset proxy`, `--preset 1080p`, or `--preset 4k` for a named resolution. `render --check` estimates the chosen delivery with the same dimensions, frame clock, and sampling settings used by the renderer. Software, WebGL2 and WebGPU support `--spatial 2` and up to 32 temporal samples per frame. [Render quality and exact shutter timing](render-quality.md)

### Audio-only delivery

Use `riffglass render Film --audio-only` for a signed 16-bit stereo WAV master at 48 kHz. Add `--range 29:32` to write the samples for that half-open frame interval. The JSON result includes `sampleRange` as absolute sample offsets and `sampleFrames` as the length of the WAV data. A boundary falls at `floor(seconds × 48000)`. For a range ending at the composition's last frame boundary, the mix stops at the exact composition duration. Join the data payloads in sample order when assembling independently rendered windows.

The CLI and Studio use the same mixer. WAV export and verification read and write bounded blocks, and a matching manifest lets the CLI reuse a verified master. Render targets support up to 216,000 frames and 60 minutes. The fractional-rate conformance fixture delivers 86,486,400 stereo sample frames for a 54,000-frame edit at 30000/1001 fps. Four windows rendered out of order reassemble to the same PCM as the full master, including a cue at a window boundary. It also renders frame 53,999 separately. [Reproducible fixture](../test/long-audio.test.mjs)

Use `audioBus`, `.withAudioBus`, and `.narrate(..., bus = …)` to route a film mix. Use `audioKey` with `.audioAutomation` for gain and stereo balance on the clip clock. Add `--stems` for per-bus WAVs with sample indices matching the master. [Mix syntax and verified delivery](audio-mix.md)

Inside a video, `audioLevels(clip)` measures the edited mix once. Use `.at(time)` for linear amplitude or `.db(time)` for dBFS. Select a bus or frequency range to animate from just one part of the score. [Animate from the mix](audio-mix.md#animate-from-the-mix)

Per-target manifests record the toolchain version, a plan fingerprint that includes the engine code, declared take digests, output settings, and deliverable hashes. Builds reuse verified assets and web packages. Frame caches include dimensions and store a checksum per PNG. Complete verified WebGL sequences can be recovered using their recorded profile without starting Chrome. A matching manifest and verified WAV and MP4 also skip re-encoding. Rebuilds replace missing or corrupt artifacts. Encodes write a temporary MP4 and replace the destination after FFmpeg succeeds. Individual artifact writes use atomic replacement. [Engineering decisions and 1.0 acceptance gaps](engineering.md)
