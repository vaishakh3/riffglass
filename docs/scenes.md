# Author a 3D scene, game, and replay cut

The stage template includes **Kinetic Signal**, an animated sculpture with two cameras, and **Docking Bay**, a small 3D game with its movement, gate, goal, materials, and camera written in Riffglass.

```sh
riffglass init docking-bay --template stage
cd docking-bay
riffglass play DockingBay
riffglass render KineticSignal --frame 36
riffglass render KineticSignal --frame 36 --glb
riffglass capture DockingBay --input solve.json
riffglass render DockReview
```

Open the HTML path printed by `play`. In the game, move the gold module onto the violet switch, press **Action** or **Space**, cross the gate, and reach the turquoise dock. The packaged game runs offline. It uses WebGL2 instancing for repeated meshes and shares a depth-tested software renderer with frame previews. Losing the GPU context falls back to software while keeping game state.

Open **Save progress** to store a checkpoint or download a portable save. Restoring redraws the scene at the saved tick. [Save compatibility](language.md#save-progress)

The cargo sweeps against the barricade and closed gate as it moves. The switch and dock are sensor volumes, and their typed events still drive the edit. Changing the gate mesh also changes its collider on the next capture. [Collision and take compatibility](collision.md#docking-bay)

The included input script unlocks the gate on tick 3 and reaches the dock on tick 11 at 12 Hz. Both actions trigger distinct spatial sounds. `DockReview` selects the docking event, sets a different camera on the baked take, and puts the arrival and its cue at 0.5 seconds, the start of frame 12. The 30-frame cut starts with the audible tail of the gate sound. Replaying the input script verifies the executable version and state digests, and the film uses the baked picture and sound. [Game audio and takes](language.md#game-audio-and-takes)

Rendering with `--size 640x360` and probing the MP4 yields 30 H.264 frames and 1.250 seconds of stereo AAC at 48 kHz. The conformance test also verifies that mixing the cut at frame 12 and joining the two PCM ranges yields the same samples as mixing it continuously. [Scene conformance test](../test/scene.test.mjs)

[WebGPU stages](webgpu.md) are available with `?renderer=webgpu` on a game URL or `--renderer webgpu` for a film. See the profile for compatible lights and materials.

## Fit a rotating model

From JSON, [compose a model](javascript-api.md#start-from-a-model-plan) and get controls for color, timing and framing. From source, attach the shot directly to an existing mesh.

```riffglass
const Jar = cylinder(0.3m, 0.5m, 48).smooth().paint("#43b9bd").material(0.12, 0.3)
const Handle = torus(0.15m, 0.024m).rotate(90deg, 0deg, 0deg).at(0.3m, 0m, 0m).smooth()
const Cup = merge([Jar, Handle.paint("#e4b052").material(0.6, 0.2)])
export Cup to "cup.glb"
video Study { sequence [Cup.turntable(3s).shot("reveal")] }
export Study to "study.mp4" at 24fps
```

`mesh.turntable(duration)` returns an ordinary 3D clip. The object keeps the exported mesh at the origin. It turns smoothly at constant speed about its own Y axis in warm directional light and cool skylight. Camera distance includes the full circle swept by off-axis features such as the handle. The camera looks at the midpoint of the mesh's vertical extent. To change the pivot, translate the mesh with `at` before the turn.

Optional named arguments are `yaw = 360deg` (negative turns reverse, zero stands still), `elevation = 12deg` (−89° to 89°), `aspect = 1.7777777777777777` (width divided by height, 0.1–10), `padding = 0.1` (fraction along each edge, 0–0.45), `id = "product"` and `background = "#182339"`. Set `aspect = 0.5625` for a 9:16 render. The camera uses a 32° vertical field of view. Very small objects use an orthographic view to clear the 5 cm near plane. The fit uses undeformed geometry. Changing the view, applying a lens, changing the output aspect or moving vertices can change the margin. Check with `riffglass framing Study --subject product --margin 0.1` at delivery size.

Use ordinary clip methods for lights, shadows, sound, camera overrides or retiming. Use `scene3d` for multiple actors and custom motion. Existing `showcase` clips keep their original presentation.

## Orbit a stationary model

`mesh.orbit(duration)` moves the camera around the center of the model’s bounds. The mesh stays in its exported coordinates and the studio lights stay fixed in the world. For a three-second arc from the left through the front to the right, try this shot.

```riffglass
const Case = roundedBox(0.3m, 0.18m, 0.07m, 0.025m).paint("#176879").material(0.42, 0.26)
video Reveal { sequence [Case.orbit(3s, yaw = 110deg, start = -55deg).shot("arc")] }
export Reveal to "reveal.mp4" at 24fps
```

The defaults match `turntable`, with an extra `start = 0deg` for the initial camera angle. Zero places the eye on the +Z side. A positive `yaw` moves it toward +X at constant angular speed. Use a negative angle to reverse, `720deg` for two laps or `0deg` for a still. Trimming keeps the original camera phase. `withView`, `moveView` and `withViews` replace the orbit.

The fit covers the full circle, including for short arcs. Keep that circle within the scene’s ±10,000 m limits. Match `aspect` to the render and check `riffglass framing Reveal --subject product --margin 0.1`. The fit uses the undeformed mesh and pinhole view. Very small models can use orthographic projection to clear the near plane.

### Frame one part of a model

Add `part` to fit an exact named part while keeping the whole prop in the scene. Cut from a view of the whole radio to a close-up of the dial.

```riffglass
const Case = roundedBox(0.3m, 0.18m, 0.07m, 0.025m).paint("#176879").material(0.42, 0.26)
const Knob = cylinder(0.024m, 0.018m).rotate(90deg, 0deg, 0deg)
    .at(0.09m, -0.025m, 0.043m).paint("#e9c177").namedPart("dial")
const Radio = merge([Case, Knob])
video Reveal {
    sequence [
        Radio.orbit(2s, yaw = 35deg, start = -30deg).shot("whole"),
        Radio.orbit(1s, yaw = 20deg, start = 5deg, part = "dial").shot("detail")
    ]
}
export Reveal to "reveal.mp4" at 24fps
```

The camera centres all pieces with that key. Supply the full path for a nested key such as `"radio/dial"`. An empty key selects the whole model. An unknown key reports available names. A part fit keeps the rest of the undeformed prop beyond the near plane throughout the requested sweep. It can back away and narrow the perspective field of view to as little as 10°. A long arc around a deep prop can leave the detail small or hidden. Check the result with `riffglass framing Reveal --shot detail --subject product --part dial --margin 0.1`. Choose an exposed side or a shorter arc if another part blocks the view.

A native shot follows the circle at every shutter sample. [Animated GLB](formats.md#repeating-a-3d-shot) stores sampled camera positions. Players interpolate along chords between them, which can reduce the inset. Leave extra padding and increase subdivisions for faster turns. Keep small models near the origin to limit float32 rounding in GLB. See [the measured margins](release/agent-proof/README.md#circle-the-camera).

## Repeated scenery

[Saffron Court](examples/court.rg) reuses six meshes in 233 placements. A moving camera passes lanterns, tiled paths and stone arches. The film and the two exported GLBs share their source geometry.

```riffglass excerpt=examples/court.rg
const arch = Arcade()
const lamp = Lantern()
const tree = Cypress()
const floor = Inlay()
const dome = Skyline()
```

Both renderers reject objects wholly outside the view. A reflected view runs its own test. An invisible object can still cast a shadow. WebGL retains unchanged instance buffers and shadow maps. A batch of rigid meshes sends 24 bytes per placement for translation, yaw and scale. When a placement tips, the batch grows to 40 bytes per placement for a quaternion. Instances can share the same vertex buffers as they rotate, including in films. Morphs, skinning, waves and rotated mirror surfaces still change the vertices. `stats()` on the internal stage renderer reports `instances`, `visibleInstances`, `culled`, color `triangles`, `shadowTriangles`, `shadowCalls`, updated `shadowMaps`, `reusedShadowMaps`, transform `uploads` and `uploadedBytes` for the main pass. These counters exclude preceding mirror and underwater passes.

Use `.withInstances(nodes)` for a stand of trees, a street or a field of obstacles. Keep the actors in `scene3d`. Each prop still has an ID, so you can pick a single tree, track it or hide it in the film.

```riffglass
const post = box(0.28m, 2m, 0.28m).paint("#248072")
const field = range(1024).map(i => object3d("post-" + text(i), post,
    point3((i % 32) * 2m, 1m, ((i - i % 32) / 32) * 2m)))
const gate = object3d("gate", box(2m, 3m, 0.4m).paint("#e57336"), point3(31m, 1.5m, 31m))
const eye = perspective(point3(34m, 9m, 45m), point3(31m, 0m, 31m))
const district = scene3d([gate], eye).withInstances(field).lit(point3(2m, 4m, 1m))
video District { sequence [sceneShot(district, 1s)] }
export District to "district.mp4" at 24fps
```

- A scene starts with 1–256 nodes. Append independent rigid objects in source order up to **4,096 total nodes**, including groups. IDs must be unique across the whole scene. An empty list leaves it unchanged. Build each repeated mesh once and reuse it.
- Each placement can set position, yaw, pitch, roll, uniform scale and distance-based detail. Choose a new list each game tick to add or remove scenery. Put parented objects, groups, keyed motion, turns over time, floating objects, animated meshes, rig bindings, waves and mirrors in the initial scene.
- Reuse a constant list across draws to avoid repeated construction and validation. The renderer groups compatible meshes. Different materials, clipping and shadow passes can require additional draw calls.
- The [take format](formats.md) records up to 524,544 object rows, including held placements and the initial picture. At 4,096 objects per picture, 128 pictures fit. For longer runs choose a [nearby subset](#selecting-nearby-scenery) before recording.

## Scene and camera contract

```riffglass
const origin = point3(0m, 0m, 0m)
const rig = group3d("rig", at = origin).motion([
    poseKey(0s, at = origin, yaw = 350deg),
    poseKey(1s, at = point3(0m, 1m, 0m), yaw = 30deg)
], easing = "smooth")
const prop = object3d("signal", box(1m, 1m, 1m), origin, parent = "rig")
const view = perspective(point3(5m, 3m, 6m), origin)
const stage = scene3d([prop, rig], view)
video Signal { sequence [sceneShot(stage, duration = 1s)] }
export Signal to "signal.mp4" at 30fps
```

- The world is right-handed, Y up, and measured in meters. Objects and groups have a stable ID, an optional parent, a position, a rotation and positive uniform scale. Parents resolve before children. Cycles or missing parents fail with a source span.
- `object3d`, `group3d` and `poseKey` accept `yaw = 0deg`, `scale = 1`, `pitch = 0deg` and `roll = 0deg`, in that order. The local axes turn by roll about Z, then pitch about X, then yaw about Y. For example, `group3d("glider", at = home, pitch = 8deg, roll = -24deg)` banks the whole assembly, including the offsets and orientations of its children. A mesh exported separately as a GLB retains its own local coordinates.
- A motion track replaces the pose. Position and scale interpolate linearly, or with smoothstep easing. Yaw on its own follows the shortest arc, choosing the negative direction for a half-turn. Compound rotations follow the shortest quaternion arc. The first and last keys hold beyond their times. To preserve full turns, choose the unwrapped mode below.
- `node.motion(keys, easing = "linear", rotation = "shortest")` accepts `rotation = "unwrapped"` for a dial, record or wheel. It interpolates the written yaw, pitch and roll independently before applying the pose. Moving from 350° to 10° turns back 340°. Write 370° to go forward 20°. For example, `group3d("platter", origin).motion([poseKey(0s, origin), poseKey(9s, origin, -1800deg)], rotation = "unwrapped")` carries every child through five clockwise turns at 33⅓ rpm when viewed from above. Use `"smooth"` easing to start and stop at rest. A captured take and an animated GLB store sampled poses. Keep each step well below half a revolution to preserve direction when played back between samples.
- `object3d(...).tumbling(pitch, roll = 0deg)` spins the mesh locally before applying its pose. Roll is applied first. The rates are constant, up to 3600 degrees per second in either direction. A take retains the rates and the lean of a floating mesh. The spin and lean affect the mesh alone. Use a rotating parent for attached parts. Collision shapes remain as authored. A skinned mesh cannot tumble.

- Perspective cameras specify a vertical field of view in degrees. Orthographic cameras specify a vertical span in meters. Both aim from an eye to a target and use clipping planes at 0.05 m and 50,000 m from the eye. `view.rolled(angle)` sets the bank around the line of sight. A positive angle rotates the image clockwise. Recorded stage cameras retain this angle. Both straight and curved tracks and interpolated takes turn through the shorter arc, choosing the negative direction for a half-turn. `withView(view)` overrides the camera for a scene shot or a 3D take clip.

### Fitting a shot

Use `fitDuration` when the edit has a known length and the performance can vary. This move always lasts 36 frames at 24 fps. The ball reaches the rail at the cut. Start the following shot at the same impact time to include the sound there.

```riffglass
fn approach(run: Take, launch: Time, impact: Time, wide: View3D, close: View3D) -> Clip {
    let flight = run.window(launch, impact).interpolated()
    let edit = flight.fitDuration(seconds(36, 24fps))
    return edit.moveView(wide, close)
}
```

Use `e.timeAt(e.fraction)` for an event carrying a contact fraction. The source window excludes the end instant. Audio, subtitles, camera keys and animation retain their relative timing, even on a fractional frame rate. `fitDuration` and `retime` share a speed range of 1/20× to 20× on the clip being edited. A zero or negative target, or a speed outside that range, raises `RG307`.

A cut can have its own camera, lens, lights and object selection. Attach a track **after** a trim or speed change to start its clock at zero on the edited clip. Attach it **before** to cut or retime the track along with the picture. These rules also apply to follow cameras, focus pulls, rails and moving panels. Scores, subtitles and shot names can stay in place. Direct each layer separately before combining pictures with `overlay` or a transition.

```riffglass
// Source seconds 4 through 8 play in two seconds. The camera takes
// those two seconds to travel from the wide view to the close-up.
fn detail(master: Clip, wide: View3D, close: View3D) -> Clip {
    return master.trim(4s, 8s).retime(2)
        .withViews([viewKey(0s, wide), viewKey(2s, close)])
}
```

- `clip.moveView(wide, close, easing = "inOut")` moves between two views over a scene shot or a recorded 3D game window. It sets the same straight track as `clip.withViews([viewKey(0s, wide), viewKey(clip.duration(), close, "inOut")])`. Use `"linear"` for constant speed, `"in"` to accelerate or `"out"` to slow down. The second view lands at the cut, one frame after the last picture of a frame-aligned shot. To hold the final view on screen, set its key earlier with `withViews`.
- `clip.withViews([viewKey(0s, wide), viewKey(2s, close, "out")])` moves the camera during a scene shot or a 3D take clip. The eye, the target and the field of view (or orthographic height) each go in a straight line from one key to the next, shaped by the later key's easing: `"linear"`, `"in"`, `"out"` or `"inOut"` (the default). The first view holds before its key and the last view holds after its key. Key times count from the start of the shot or take window as it was when `withViews` was called, so a later `trim` keeps each view on the picture it was set for, and `retime` speeds the move up with the picture. A track takes 1–64 keys of one projection, and a move that would carry the eye through its target stops with `RG308`. The last call to `withView`, `moveView` or `withViews` sets the view track.
- `clip.withViews(keys, "curved")` carries the eye and the target along a smooth line through every key instead of straight from one to the next, so a camera can swing around a subject through four or five keys without turning a corner at each. The speed through a key is the average of the moves either side of it; each move is still shaped by its key's easing, and `"linear"` on every key gives one unbroken motion. The field of view still goes straight from key to key. The default path is `"straight"`.
- `take.hasObject("cursor")` returns true if the 3D recording contains that mesh ID on any tick. Check this before excluding an optional marker such as a controller cursor that never appears in a touch recording. It also works on unrigged meshes. Other take formats return false.
- `clip.withoutObjects(["marker", "ring"])` removes named meshes and their shadows from a scene shot or captured stage window. `clip.onlyObjects(["guide", "pup0"])` isolates the named subjects. Selections can only narrow a shot. They preserve draw order, animation, events, sound, camera targets and transforms inherited by children. List each mesh ID to exclude it, including any child you want to hide. Grouping nodes have no geometry of their own. A name must occur in the source scene or recording, even if the object is absent for some ticks of the shot. When nothing selected exists at a tick, the renderer still draws the background. A static mesh export requires at least one mesh. [Tests](../test/object-selection.test.mjs)
- `clip.onRail(path, from = 0, to = 1, easing = "linear")` moves the eye along a [Curve3D](language.md) in a shot or a 3D take window. `.aimOnRail(path, from = 0, to = 1, easing = "linear")` moves the target independently. Linear easing gives constant speed by distance, including on unevenly spaced knots. Start and end are fractions from 0 to 1. Reverse them to run backwards, or make them equal to park the camera. You can also ease `"in"`, `"out"` or `"inOut"`. Attach a rail after a cut to travel its full length within the cut. Attach it before a cut to keep the original position along the rail.
- Rails override positions in the view, preserving roll, zoom and projection. A travelling offset moves both rails with the subject. The last of `.aimOnRail()` and `.aimedAt()` selects the aim. Leave at least 1 mm between eye and aim throughout the move. `sceneShot(world, 4s).onRail(curve3d([point3(-4m, 1m, 2m), point3(0m, 2m, 5m), point3(4m, 1m, 2m)])).aimedAt("hero").withLens(0.04m).focusedOn("hero")` keeps a four-second arc focused on a moving subject. Studio and `riffglass_camera` report distance and easing for each rail.
- `clip.withShutter(36deg)` controls motion blur on a 3D scene or recorded stage window. Use `clip.withShutterTrack([shutterKey(0s, 0deg), shutterKey(1s, 240deg)])` for a ramp. [Shutter angle by shot](render-quality.md#shutter-angle-by-shot) explains timing, key limits and delivery.
- `clip.withLens(aperture, focus = 0m, samples = 16, blades = 0, smooth = true)` gives a scene shot or captured stage window a thin lens. Set a perspective view, choose an aperture diameter in meters and use a positive focus distance along the optical axis. With zero distance the camera keeps its target sharp. [Focus pulls, subject tracking and sample costs](render-quality.md#depth-of-field).
- `clip.aimedAt(object, lift = 0m, lag = 0s)` keeps the camera looking at a named object of a scene shot or a 3D take clip as it moves, at `lift` above the object's origin. The eye stays where the view or the view keys put it; only the direction changes. A child object is followed in world space. While a take has no object of that name on screen, the view keeps its own target. A name the clip never has is `RG305`, with the names it does have. With a `lag` up to 5s the camera looks at the object's average place over the last two lags instead of where it is now: it trails steady motion by the lag, lets a sudden start or stop reach the picture gradually, and catches up once the object rests. The average never reaches back before the start of the scene or the take.
- `clip.mountedOn(object)` attaches the camera to a named object or scene group. The eye, aim, roll, rails and view keys move in its local frame. The camera inherits parent rotations, tilt, tumbling and wave lean. Offsets remain in meters as the model scales. A cockpit camera stays the same distance from its mount.
- Use `.mountedOn("vehicle").aimedAt("gate")` for a moving eye and a world-space target. Object focus, light positions in camera space and positional sound use that final view. The last of `mountedOn` and `travelingWith` sets how the camera moves. Hiding a mesh keeps its mount. A missing mount on a sampled game tick raises `RG305`. Trim to the span where the object exists, or choose a persistent object. [Pose, replay and vertical loop tests](../test/stage-motion.test.mjs)
- In [Aphelion](examples/aphelion/), the chase camera travels with the Moon while its stripe spins. The next camera looks across the exact point where the two balls meet.
- In [Runout](examples/runout/), the camera rides the record at 33⅓ rpm. Compare the `spindle` shot, where lettering sweeps past the lens, with the `label` shot, where `.mountedOn("disc")` keeps the title in place.
- `clip.travelingWith(object)` carries the camera along with a named object: the view's eye and target, or those of its view keys, are measured from the object's origin instead of the scene's. The object's turning does not turn the camera. With `aimedAt`, the eye travels with one object and looks at the other.
- Draw functions with signature `(State) -> Scene3D` use a `system(State, WorldInput) -> State` step. Inputs expose [pointer coordinates and presses](language.md#pointer-input), directional buttons, [analog movement](language.md) via `input.axisX` and `input.axisY`, action, tick, exact elapsed time and exact tick duration. Games step at up to 120 Hz. Captured stage clips hold poses between ticks by default.
- `take.window(0s, 2s).interpolated(maxDistance = 2m, camera = true)` draws between ticks. Matching IDs with the same mesh interpolate world positions, scales, rotation, floating lean and matching shape weights. [Rolling spheres](collision.md#rolling-spheres) follow the recorded path through impacts and preserve full turns. Constant spin uses the source clock, so even a turn faster than half a revolution per tick plays forward. A take stores world poses. Each child interpolates between its recorded positions, so a long arm may trace a chord between ticks. Increase the game tick rate for tighter arcs. The recorded camera moves with them unless disabled or replaced. A projection change or a move through the target holds the camera for that tick. An object, camera eye or camera target whose two tick positions are farther apart than `maxDistance` jumps at the next tick. Use a threshold above 0 and up to 10,000 m. New objects, removed objects, changed meshes, lighting and backgrounds keep their recorded timing. Tracking, subject focus and shutter samples see the interpolated poses. Event times, audio, simulation and the original recording are unchanged.
- For a refracting prop, try `sphere(0.5m, 48).smooth().glass(0.85m, 1.52, "#9fe6da", 1m)` in a lit scene. A striped wall or a bright object behind it makes the bending visible. The raster view uses a single opaque image. A [traced shot](path-tracing.md#glass-and-refraction) follows rays through the real shape.
- For varnished paint, try `.paint("#b83a20").material(0.3, 0.65).clearcoat(0.9, 0.16)` in a lit scene. The top layer reflects the sun, lamps and sky with a separate GGX highlight and Fresnel reflectance of 4% at normal incidence. It attenuates the base, including glow, more at grazing angles. A normal map affects the base. The coat uses the unperturbed shading normal.
- `scene.lit(sunFrom, sun = "#ffffff", sunStrength = 1, sky = "#ffffff", skyStrength = 0.3)` lights a scene with one sun and an even sky. `sunFrom` is a point; the sun shines from its direction toward the origin. Light is computed in linear space. For flat matte faces under the sun and sky, WebGL can evaluate lighting at the vertices while keeping shadow filtering per pixel. A part without `material()` is matte: its paint or texture times the sky plus the sun times the cosine of the angle to the sun. A part with `material(metallic, roughness, emissive)` adds a sun highlight (GGX), a reflection of the even sky, and its emissive color. `smooth()` normals are interpolated across faces. Strengths range from 0 to 16. A scene without `lit()` keeps the fixed built-in light, and the methods below need `lit()` first.
- `mesh.castsShadow(false)` leaves a prop visible and able to receive shadows, while letting direct sun, spot and point lights through. Call `.castsShadow(true)` to restore it. Use this for a luminous ceiling above the [reef](underwater.md) or a decorative halo. In a traced shot this affects direct connections and access from the sun to a caustic source. Environment, emissive surfaces and indirect light still see the prop. Baked lighting and GLB do not apply this setting.
- A scene shot or recorded stage window can change the lighting for that shot. The methods `.graded`, `.withShadows`, `.withGround`, `.withBloom`, `.withFog`, `.withHaze`, `.withMist` and `.underwater` take the same arguments as on a lit scene. The new values override just those properties at each sampled time. Every source frame in the shot needs lighting.
- Shots can add `.withLamp`, `.withSpot` and `.withPanel` to the lights already present. The optional final argument `space` selects `"world"` (default), `"camera"` (origin at the eye), or `"target"` (origin at the aim). Both moving spaces follow the sampled camera after tracking and roll. X points right, Y up and negative Z forward. Spot and panel positions and aims use the same space. The lighting stays fixed across lens samples at one instant. The limits of eight point or spot lights and four panels include the original scene. [Shot lighting tests](../test/shot-lighting.test.mjs)

```riffglass
const centre = point3(0m, 0m, 0m)
const camera = perspective(point3(0m, 1m, 6m), centre, 38deg)
const guide = object3d("guide", sphere(1m, 32).smooth().paint("#367085"), centre)
const room = scene3d([guide], camera).lit(point3(1m, 1m, -1m))
const fill = sceneShot(room, 1s).aimedAt("guide")
    .withPanel(point3(-2m, 1m, 3m), centre, 1.6m, 2.5m, "#c8fcff", 3, space = "target")
    .graded(1.08, "aces")
video Portrait { sequence [fill] }
export Portrait to "portrait.mp4" at 24fps
```

- `.withShadowMaps(size = 2048, levels = 3)` on a lit scene, scene shot or stage take clip sets a budget for rasterized sun shadows. Choose 256, 512, 1024 or 2048 cells per side. Level 1 covers the world, 2 allows a second grid near the target and 3 also allows an intermediate grid. Smaller maps use less memory and soften fine detail. For example, two 1024² depth grids use 8 MiB compared with 48 MiB for three 2048² grids, before translucent shadows. A game can use `.withShadows(0.88).withShadowMaps(1024, 2)` and a film can use `run.window(0s, 1s).withShadowMaps()` for full detail on that shot. The strength stays at 0.88. Lamps and path tracing use their own shadow methods.
- `.withShadows(strength = 1)` lets objects block the sun. At the default budget one 2048-cell shadow grid covers the whole scene, so a shadow edge is about 1/2048 of the scene's width wide before softening. Where the scene is at least four times wider than the camera is far from its target (a small set on a wide floor), a second 2048-cell grid covers the surroundings of the target, as far out as the eye is from it rounded up to a power of two, and shadows there are that much finer. Where the scene is at least twice as wide again, a third grid of four times that reach lies around the second, for what stands behind the target. Each point takes the finest grid that covers it, and the step in sharpness from one to the next is visible if it falls in view. WebGL reuses each unchanged grid. Changing a caster or the projection may require up to three fresh shadow passes. A scene that large with a distant camera still gets coarse shadows. The sun and one spot cast shadows. Where two faces meet, film frames allow for the other face's slope in the sun's shadows as they do for spots and lamps, so no dark line runs along the join. WebGL does not yet do this for the sun: a faint dark line one pixel wide can show along such a join, on about 0.2% of a picture's pixels in the test room, varying with the graphics card. A surface the sun grazes is allowed more depth before it counts as shadowed, in proportion to its slope to the sun, and the sun's shadows fade out over the last 12 degrees before a face is edge-on to it; a face turned from the sun on a smoothed mesh takes no shadow, since its smoothed normals already dim it. Together these keep curved land and smooth balls from shading themselves in stripes where their lit side ends. The cost: a shadow cast onto a face within those 12 degrees of edge-on is lighter than it should be.
- A part given `mesh.opacity(amount)` is see-through in every 3D picture: film frames, stage games and the playground, lit or not. Solid parts are drawn first. Objects with see-through parts follow, the farthest first by the object's position, and each is mixed over the picture by its amount. Without bloom the mix is in display values, as Three.js mixes into a canvas; with bloom it is in light, before the tone curve. A see-through part shades what is behind it from the sun, a spot or a lamp that casts shadows: at `0.4` it takes 0.4 of the light a solid part there would take, where Three.js casts a solid shadow from it. Limits: the shade has no color of its own; where several see-through parts stand in the light's way only the one nearest the light counts; a see-through part takes solid shadows but not another see-through part's shade; of one object only the nearest see-through surface shows, so a glass box shows its front and not its back; objects are ordered by position, so two that pass through each other, or a large one around a small one, can mix in the wrong order; the amount is one value per part, not an image. Two see-through cases (`transparent` materials in Three.js) are in the comparison below.
- `.withGround(color)` gives the sky light a second color from below, at the sky's strength. A matte surface receives the sky color where it faces up, the ground color where it faces down and an even mix of both where it faces sideways (Three.js's `HemisphereLight`; one such case is in the comparison below). The shine of a `material()` surface shows the sky where the mirrored view direction points up and the ground where it points down, so a metal ball gets a horizon; the band between them is as wide as the roughness. Limits: it is two colors, not an image, so nothing in the scene is mirrored; the horizon is level whatever the floor does; the shine has no Three.js comparison and is checked against the software frame only.
- `.withSkyImage(image, strength = 1, shown = false, blur = 0, shownAt = 0)` reads an equirectangular `Texture`. Straight up is the top row, −Z is the centre and +X is to the right. Rotate a Three.js environment by 90° around Y for the same orientation. The sky colour and intensity multiply the image in linear light. Choose a positive `strength` up to 16 for ordinary textures and up to 4 for HDR files. The image needs at least 4 pixels on each side and must be an input or a constant.
- Enable `shown` to draw the environment through the camera wherever no geometry covers it. Orthographic cameras see a single direction. `shownAt` can set a different background intensity. Zero reuses `strength`. A `blur` of 0–1 softens only the background. An image replaces the ground colour. Fog still fades toward its own colour.
- Specular reflections use a table of projected GGX averages. Riffglass integrates in linear light, weights sky cells by solid angle and turns the lookup toward the surface normal as roughness rises. Each level halves the rectangle until another reduction would take it below 8 × 4. Very small maps offer few levels. The sharp levels use a bounded angular window. At roughness 1 the filter covers the visible hemisphere. Matte lighting uses a 16 × 8 cosine average. These lighting tables are shared by software and WebGL.
- `input sky: Texture = skyFile("sky.hdr")` reads Radiance RGBE with top-down rows. A sun can be thousands of times brighter than white. Each channel tops out at 65,504. Files must fit 1024 × 512 and 4 MiB, and count toward the target’s 8 MiB texture limit. HDR skies are lighting inputs only. Regular images are 8 bits per channel.
- Rasterized skies can use [soft contact shadows](#soft-contact-shadows). They do not reflect scene geometry. Add a matching sun and `.withShadows()` for directional shadows. The [picture comparisons](benchmarks/README.md#clear-coat-and-environment-lighting) include striped, noisy and photographed skies.
- `input sky: Texture = daylight(sunFrom, turbidity = 10, rayleigh = 2, haze = 0.005, clouds = 0)` works a sky out from where the sun stands: `sunFrom` is a point in the sun's direction from the origin, as `.lit()` takes, so give both the same point. The picture follows the formulas of Three.js's `Sky` object, taking its `turbidity` (1 to 20), `rayleigh` (0 to 4) and `mieCoefficient` (`haze`, 0 to 0.1) with `mieDirectionalG` at 0.8: blue overhead, pale at the horizon, red with a low sun, and the sun's own disc. `clouds` from 0 to 1 is how much of the sky clouds cover (Three.js's `cloudCoverage`, which starts at 0.4 there), with its other cloud settings left as they start and its clock at 0. It holds light like a sky file, 1024 × 512 (2 MiB of the target's textures), so pass it to `.withSkyImage(sky, strength, true)`; like Three.js's it is far brighter than white, and `.graded(0.5, "aces")` is a usual companion. Limits: the sun is fixed for the whole target, so there is no sunset over time; below the horizon the picture is the horizon's color; clouds do not drift; no stars or moon; the sun's disc, half a degree across, is drawn about a pixel and a half wide and dimmer to match; the picture has been compared with Three.js's by eye only.
- A mesh with `.mirroring(ripple)` mirrors the other objects. Before a frame, the scene without its mirroring objects is drawn once more as seen from below the level plane through the first mirroring object's place, with everything under that plane cut away; a mirroring surface then reads that picture at its own pixel, pushed aside by `ripple` times how far its normal leans, and where the picture holds a surface its shine shows that surface's light in place of the sky. A place that stands over the level plane reads the picture where the plane is seen along its line of sight. Where a pushed read finds nothing, water without `drifting()` reads again half as far aside, then not aside at all, then one and two pixels lower, so ripples at the foot of a low wall show the wall and not specks of the sky over it. The software renderer and WebGL read the same pixel. The picture keeps light, so a bright object stays bright in the water, unlike Three.js's `Water`, whose mirror picture stops at white. Water uses a single level through the first pool. Ripple distortion follows the normal. Wave height and roughness do not change the blur. At the edge the read clamps to the last pixel. A reflection needs another view of the scene, and without floating-point targets WebGL falls back to the sky. For a wall or a tilted surface, see [moving mirrors](#moving-mirrors). With `.clear(sight)` after it the mirror is water to see into: a second picture, of what lies under the water, is read where the line of sight lands once bent into the water by the law of refraction, and shown where the water does not mirror, fading with depth, and the water's waves gather the sun on what lies below; a frame then costs about three times the drawing. [pond.rg](examples/pond.rg) is a tiled pool seen this way. With `.drifting(normals)` after it the mirror is open water: fine ripples drift over it, it mirrors more at a glance than from above, and it glints toward the sun, by the formulas of Three.js's `Water`. [ocean.rg](examples/ocean.rg) is the scene of Three.js's `webgl_shaders_ocean` example built this way. `benchmarks/ocean-difference.mjs` measures that frame against Three.js's: a mean of 2.2 code values with Three.js's normal image and a flat sea, 9.2 as the example ships, with `ripples()` and waves of its own.
- [`.underwater(surface, visibility = 18m, scatter = "#08677d", caustics = 1, shafts = 1, scale = 5m, speed = 1)`](underwater.md) absorbs red, green and blue at different rates below a water level. The same world-space patterns cross moving animals, architecture and the seabed. The clock follows shots, gameplay and interpolated takes.
- [`.withMist(distance, tint = "#ffffff", anisotropy = 0.35, steps = 16, level = 0m, fade = 0m)`](mist.md) scatters sunlight and local lights along the camera ray. Enable shadows to see beams through gaps. At full density, `distance` metres leave about 37% of the original surface radiance. Use a positive `fade` to clear the sky above the mist.
- `.withFog(color, start, end, space = "linear", falloff = "linear")` fades surfaces toward a color between two distances along the view direction. Use `falloff = "smooth"` to ease both ends with smoothstep. The background keeps its original color.
- `.withHaze(color, density, space = "linear")` fades surfaces toward a color by distance along the view direction, slowly at first and then fast: the share of the color is 1 − exp(−(density × distance)²), as Three.js's `FogExp2` has it, with `density` a meter above 0 and up to 10. It takes the place of `.withFog()`; a scene has one or the other. The background is not hazed; give it the haze color.
- Fog and haze mix in linear light by default. Choose `space = "srgb"` to mix sRGB values, which keeps distant dark slopes darker. Both options mix before exposure, tone mapping and bloom. Choose `space = "display"` to mix after the tone curve on a direct render. Mirrors and bloom first render to linear floating-point targets, so their mix uses exposed linear light before the final grade. To match Three.js `Fog` on a direct render, use `space = "display", falloff = "smooth"`. For exponential haze on a baked texture, the sRGB option with unit exposure and no tone curve also works. [Matched terrain](benchmarks/README.md#matched-terrain).
- `.withPanel(at, toward, width, height, color = "#ffffff", strength = 1, roll = 0deg)` adds a rectangular studio light to a lit scene or shot. Aim the bright face from `at` toward a different point. Width and height run from 1 mm to 1,000 m. Roll turns the horizontal axis toward the vertical as on a camera. Strength is linear radiance from 0 to 4,096. Doubling the width spreads the reflection and doubles the total power. Up to four panels can light a shot. Raster panels light diffuse and glossy surfaces, including [brushed finishes](path-tracing.md#brushed-reflections) and clear coat. Use [shadow spheres](#soft-contact-shadows) for contact shadows or [path tracing](path-tracing.md#rectangular-studio-lights) for mesh shadows, bounces and reflections through glass.
- `.withLamp(at, color = "#ffffff", strength = 1, reach = 10m, shadows = 0)` adds a light at a point. Its light falls with the square of distance (`strength` is what a facing surface receives at 1 m) and fades to nothing at `reach`. `.withSpot(at, toward, color, strength, reach, angle = 30deg, soft = 0.2, shadows = 0)` limits a lamp to a cone of half-angle `angle`, fading over its outer `soft` share. A scene holds up to 8 lamps and spots. Up to four spots and two lamps in a scene can cast shadows: `shadows` from above 0 to 1 is the share of that light that objects block. A casting spot needs an `angle` of 75deg or less and draws the scene's depths once more per frame. A casting lamp shines all round, so it draws them six times more, once down each axis. A spot's shadows are measured on a 1024-cell grid across its cone, so a wide cone far from its objects gives coarse edges. Where two faces meet, such as a wall and a floor, the shadows of a spot or lamp allow for the other face's slope, so no dark line runs along the join. In WebGL a thin dark line can still show where one object passes through another: a pixel on that join is shaded once for each object, at a point that may lie inside the other, in its shadow. Film frames do not show it, and ending objects where they meet avoids it.
- `.withBloom(strength = 0.5, threshold = 1)` spreads light brighter than `threshold` (after exposure, before the tone curve) onto nearby pixels. In WebGL it needs floating-point render targets; a browser without them draws the scene without bloom.
- An object can play joint and shape tracks at once. Name both clips `"call"`, then use `.playing("call")`. The face and body share a start time, loop and crossfade. Give a second instance its own `.shaping("smile", [shapeKey(0s, 0), shapeKey(1s, 1)])` to change just its expression. [Animation rules](language.md) and [stage take transforms](formats.md#stage-take-transforms) also apply when filming a replay.
- `object3d(...).withDetail(beyond, mesh)` shows a lighter mesh, such as one made by [`mesh.simplify`](language.md), once the object is at least `beyond` from the camera. Up to 4 calls add further levels, each further away. Distance is from the camera's eye to the object's position, divided by its scale, and the camera is the one the picture is drawn from, so `withView` and `withViews` change the choice. Orthographic views always show the full mesh. A take records the full mesh, so a film cut from a game is not held to the game camera's choice. The switch is immediate, so an object sitting at the boundary can flip between two meshes. For a skinned character supply the same ordered joints, parents and rest transforms on every level. Vertices, weights and materials can change. The full mesh supplies the motion. Use `object3d("manta", Hero, at).withDetail(20m, Manta).playing("cruise")` with [Pelagic](examples/pelagic/README.md). Animated GLB exports keep full resolution across the whole shot. A frozen frame uses its own camera’s choice.
- Lit frames are compared in CI with Three.js renders of the same triangles, sun, sky and materials (`MeshLambertMaterial` for paint, `MeshStandardMaterial` for `material()` parts, PCF shadows). Matte, tone-mapped, emissive, lamp, spot and spot-shadow cases agree within 2 code values on at least 99.5% of pixels; a metal highlight differs by more than that on about 1.1% of pixels. CI makes the Three.js picture on a software GPU; a run by hand with Three.js drawing on an NVIDIA T4 gave the same figures, so the metal difference is in the shading, not the rasterizer.
- `.graded(exposure = 1, tone = "aces")` scales light and applies a tone curve: `"aces"` (the Hill fit that Three.js uses), `"neutral"` (Khronos PBR Neutral) or `"none"`. Without `graded()` light above full brightness clips.
- Software, WebGL2 and WebGPU share lighting equations. Rasterizer coverage and antialiasing can differ at silhouettes. A game take records the light at each tick. See the [lit example](examples/lit-yard.rg) and [browser profiles](webgpu.md).
- A scene supports 1,024 parts across distinct meshes, including detail levels. The [repeated scenery](#repeated-scenery) limits are 16,384 placed parts and 4,194,304 triangles before culling. The triangle limit applies above 256 nodes or 1,024 placed parts. Takes and appearance replacements follow the same work limits. For PNG and film delivery, select the software renderer, `--renderer webgl` or `--renderer webgpu`.

The Kinetic Signal source shows reusable procedural assets, a parented rotor track, and two camera projections. The Docking Bay source shows repeatable game state, an authored collision rule, capture and reframing. The baked stage format stores unique meshes with per-tick object poses, view, and events. It allows spawning, removal or repaints by recording the visible objects at each tick.

[Stage template](../templates/stage/main.rg) · [Automated scene and browser checks](../test/scene.test.mjs)

### Derive effects from captured motion

Use `take.positionAt("car", time)` to read the world-space pivot at the last recorded tick at or before `time`. The end time includes the final pose. Use `take.speedAt("car", time)` to read the average speed in meters per second over the tick interval starting at that pose. The time is on the original take clock.

Match the result with `Some(value)` or `None`. Both queries return `None` outside the recording or when the object is absent at that tick. Speed also returns `None` at the final tick or when the object is absent or has changed meshes at the next tick. Speed measures straight-line displacement, including any jump.

Collect positions at `take.startTime() + seconds(i, 60fps)` for a 60 Hz capture. Pass a continuous list to [`ground.trail(points, width)`](fields.md#trails-across-a-slope) for tire marks. To animate a spray mesh in an authored scene shot, make pose keys from the sampled positions and use the measured speed to size the spray. A take window plays its recorded objects. Place new 3D objects in an authored scene shot and use `overlay` when you want to combine two rendered pictures.

### Moving mirrors

In [Orbit](examples/mirror.rg) the brass frame and the mirror turn together. The planet stays still. Watch the thin band around it travel across the disk.

```riffglass excerpt=examples/mirror.rg
const face = disk(1.38m, 128).reflecting(1.2px).rotate(90deg, 0deg, 0deg)
```

Start with a disk or a sheet. Apply `reflecting()` to the face before merging the frame. The face points up before rotation. Turn it toward the camera or use `doubleSided()` to reflect on both sides. A thin ring or leaf in front of the mirror may need `doubleSided()` too. The virtual camera can see its other side. Position the face anywhere in its object, including off the hinge. Animate the object or its parent in three axes. The renderers find the plane from the transformed face, reflect the camera, and clip objects that lie behind the mirror. A rolled camera keeps its roll. A red ball just outside the real view can still appear in the reflection.

- Use `reflecting()` for a sharp reflection. For satin metal, try `reflecting(3px)`. This filters the reflected light and coverage together before grading, with a Gaussian standard deviation of three render pixels. The foreground and rim stay sharp. The width stays constant in pixels when the camera moves or the output size changes.
- The software rasterizer, WebGL2 and WebGPU each draw one extra view. A soft mirror adds two filtering passes. Uncovered areas use the usual environment lighting. WebGL2 needs floating-point render targets for the reflected image.
- A scene can have one reflecting object. Its reflecting parts must lie in one plane, with the same blur. You can combine the parts with `merge`. Keep deforming surfaces, refracting glass and water off the mirror face. Use a separate shot for a second mirror or a pool. Reflections do not recurse.
- A GLB keeps the geometry and base material. The extra reflected camera and pixel filter belong to the Riffglass raster renderers. For path tracing use metallic material and tune roughness for the desired spread.

See the [comparison against Three.js Reflector](benchmarks/README.md#moving-mirrors).

### Soft contact shadows

Give a ball, a round fruit or the hub of a wheel a shadow that follows it under the sky and rectangular lights. Cast it from the mesh origin and set the radius in the object's local units.

```riffglass
const centre = point3(0m, 0m, 0m)
const view = perspective(point3(0.63m, 0.42m, 1.12m), centre, 36deg)
const stage = scene3d([
    object3d("felt", box(4m, 0.05m, 4m).paint("#186454"), point3(0m, -0.025m, 0m)),
    object3d("pearl", sphere(0.15m).smooth().paint("#ffefcc"), point3(0m, 0.15m, 0m))
], view).lit(point3(0m, 1m, 0m), sunStrength = 0, skyStrength = 0.28)
    .withPanel(point3(-0.6m, 0.85m, 0.4m), centre, 1.4m, 0.32m, strength = 6)
    .withShadowSphere("pearl", 0.15m)
```

- `.withShadowSphere(subject, radius, strength = 1)` follows the object's world position and scale, including parent transforms and interpolated game poses. A radius can range from 0.001 m to 1,000 m. Strength goes from 0 to 1.
- A scene and its shot share a limit of eight subjects. Set the same ID again to change that shadow. For example, `sceneShot(stage, 1s).withShadowSphere("pearl", 0.15m, 0.5)` halves its influence for one shot. Zero disables it. An object outside the picture can still block light. A hidden or absent object, or a mesh with casting disabled on every part, contributes nothing.
- The software, WebGL2 and WebGPU rasterizers measure how much diffuse light the sphere blocks. The shadow softens as the object moves away from a receiver or the panel grows. There is no extra depth pass. Cost grows with the number of spheres, lit pixels and panels.
- For a single sphere and a uniform sky, the calculation integrates the visible cap above the receiver's horizon. For a rectangle it clips that cap against the light. Keep the sphere between the receiver and the emitting plane, clear of both. A panel passing through the sphere can produce incorrect shadows. Overlapping shadows multiply their visible fractions. A textured sky, ground tint, specular reflection and clear coat use the diffuse fraction as an approximation.
- Sun, lamp and spot shadows keep their own controls. The [path tracer](path-tracing.md#rectangular-studio-lights) traces the actual mesh and ignores these spheres. A GLB reports the omission under shadow settings.

### Moving a light during a shot

For a moving reflection on metal, give the softbox a track. The key light here moves from one side of the camera to the other while its face narrows, rolls and cools. The clip can also come from a stage recording.

```riffglass
const aim = point3(0m, 0m, 0m)
const eye = perspective(point3(0m, 0.3m, 4m), aim, 37deg)
const copper = sphere(0.92m, 56).smooth().paint("#e79a69").material(1, 0.19)
const set = scene3d([object3d("orb", copper, aim)], eye)
    .lit(point3(0m, 1m, 0m), sunStrength = 0, skyStrength = 0.04)
const sweep = [
    panelKey(0s, point3(-2m, 0.6m, 2m), aim, 1m, 3m, "#ffe7cf", 3),
    panelKey(2s, point3(2m, 1m, 2m), aim, 0.2m, 4m, "#91d5ff", 6, 30deg)
]
video Polish {
    sequence [sceneShot(set, 2s).withPanelTrack(sweep, space = "target")]
}
export Polish to "polish.mp4" at 24fps
```

`panelKey(time, at, toward, width, height, color = "#ffffff", strength = 1, roll = 0deg, easing = "inOut")` creates a `PanelKey`. Set 1–64 keys in increasing order. Each later key chooses the move into it with `"linear"`, `"in"`, `"out"` or `"inOut"`. The panel holds at either end. Its center, width and height interpolate separately. The orientation follows the shortest rotation between the two aimed rectangles. Changing color or strength interpolates emitted light in linear RGB.

`.withPanelTrack(keys, space = "world")` adds one panel to the shot. Its clock starts at zero when you attach it. Trimming or retiming later cuts or scales its motion with the rest of the shot. Trimming first starts the track at the new beginning. Use `"target"` to follow the camera aim or `"camera"` to move with the eye.

## Picking an object

Click the sphere to mark the contact point. The same scene supplies the
geometry for the hit test and the picture. The camera is free to roll.

```riffglass
const origin = point3(0m, 0m, 0m)
const eye = perspective(point3(0m, 0m, 4m), origin, 42deg).rolled(12deg)
const orb = object3d("orb", sphere(1m, 32).smooth().paint("#265991"), origin)
const stage = scene3d([orb], eye)
record Mark(at: Point3)
system touch(state: Mark, input: WorldInput) -> Mark {
    if input.pointerPressed {
        match stage.pick(input.pointerX, input.pointerY) {
            Some(hit) { return Mark(hit.at) }
            None { return state }
        }
    }
    return state
}
const dot = sphere(0.06m, 12).paint("#ffd47a")
fn picture(state: Mark) -> Scene3D {
    return scene3d([orb, object3d("dot", dot, state.at)], eye)
        .lit(point3(-2m, 3m, 4m), sunStrength = 2.5)
}
game Pin { initial = Mark(origin) step = touch draw = picture tickRate = 30 }
export Pin to "pin.html"
```

- `view.project(at, aspect = 16 / 9)` returns a `ScreenPoint`. Its `x` and `y` are
  fractions of the picture from the top left. `depth` is signed distance
  along the camera's forward axis. `inside` checks the picture edges and
  the 0.05–50,000 m clip interval. Another object can still obscure the point.
  Coordinates can leave the picture. Exactly on the perspective eye plane
  the result is centered and outside.
- `view.unproject(x, y, depth, aspect = 16 / 9)` returns a `Point3` at that
  axial depth. To drag on a plane parallel to the picture, keep the
  original `view.project(hit.at).depth`. A square picture takes `aspect = 1`.
- `scene.pick(x, y, time = 0s, aspect = 16 / 9)` returns `Option<SurfaceHit>`
  for the nearest triangle inside the camera's clip interval. A point outside
  the picture misses. Pass `input.time` to query the pose for the current
  step, or `input.time - input.dt` to query the previous tick. See
  [pointer input](language.md#pointer-input) for taps, held drags and hover.
- `scene.raycast(from, to, time = 0s)` takes two world points. It searches
  the closed segment independently of camera clipping. A zero-length
  segment misses. The scene's camera still determines the mesh detail level.

Both queries follow parent motion, waves, shapes and joints. They intersect
both sides of the actual triangles, including clear materials. They ignore
the ground supplied by lighting, alpha, reflection images and the HUD.
Use a scene containing only selectable objects to pass through other geometry.
The [collision world](collision.md) remains useful for simpler gameplay bounds.

| `SurfaceHit` fields | Meaning |
|---|---|
| `id`, `part`, `triangle` | Object ID, named part key or empty string, and zero-based triangle in the sampled mesh. |
| `at`, `distance` | World position and distance from the ray origin. An orthographic pick starts on the eye plane. |
| `front`, `normalX`, `normalY`, `normalZ` | Whether the ray met the front face and the unit geometric normal in world space, following triangle winding. |
| `u`, `v` | Primary UV before per-map placements. Animated skins and shapes keep the rest layout. |
| `weightA`, `weightB`, `weightC` | Barycentric weights for the three triangle corners in order. |

Reuse an immutable scene and query several points at the same time to share
the spatial index. Each distinct mesh has one triangle tree. Animation
updates the bounds, and a second tree locates instances. Saved games,
traces and recordings use the same coordinates as offline play.

## Importing a camera and lights

A set from a DCC tool can supply its own lens and lighting in both a game and a film. Export binary glTF with cameras and `KHR_lights_punctual` enabled. Use the same file for three inputs.

```riffglass
input model: Mesh = meshFile("set.glb")
input camera: View3D = viewFile("set.glb", "Main")
input rig: LightRig = lightsFile("set.glb")
fn setView() -> Scene3D {
    return scene3d([object3d("set", model, point3(0m, 0m, 0m))], camera, "#11111a")
        .withLights(rig, gain = 1, shadows = 0.7)
}
video Inspect { sequence [sceneShot(setView(), 1s)] }
export Inspect to "inspect.mp4" at 24fps
```

The active scene supplies world positions and directions. The lens and lamps look along local −Z. Move the model independently if you want it to leave the lights behind. Use `lightsFile("set.glb", "Key")` for a named light or node. Multiple matching local lights can share a name.

- `.withLights(rig, gain = 1, shadows = 0)` appends point and spot lights. A directional light replaces the sun. An existing sky, grade and fog are preserved. An unlit scene starts with a black contribution from the sky and no other lights. Call `.lit(...)` first to set ambient light.
- Riffglass converts linear RGB to 8-bit sRGB colors. It divides lux (sun) and candela (local lights) by π to use the same diffuse normalization as the built-in lamps, then applies the nonnegative gain. Reduce gain for a very bright set until the sun is at most 16 and each local light at most 4096. One meter is one glTF unit. Local lights use inverse-square attenuation. An omitted range uses the 50 km far limit.
- The scene supports one sun and eight local lights. Shadows range from 0 to 1. Up to four spots with outer half-angles ≤75° and two points can cast shadows, in addition to the sun. For a larger rig, select the lamps that matter and call `.withLights` separately for shadowed and unshadowed groups.
- The game package embeds the resolved inputs. A capture stores the resulting view and lighting, so a later edit to the GLB cannot relight a previous take by accident.

## From a ski run to a tracking shot

[Rimepost](examples/rimepost/README.md) draws a 256 m course from forty terrain tiles. Pip’s skis, the flags, the houses and the tracks all use the same ground surface. Record the supplied run and open [the edit](examples/rimepost/main.rg) to see how a camera can follow the boots through a jump while a separate framing check keeps the head in view. The waltz, wind and delivery cues follow the recording through nine cuts.

## Selecting nearby scenery

[Markers](examples/markers.rg) places 4,096 objects along an eight-kilometre route. The camera moves 15 m/s. At each tick the game asks for a 40 m corridor, with a little extra at its sides and ends.

```riffglass excerpt=examples/markers.rg
const markers = objectGrid(range(4096).map(i =>
    object3d("post" + text(i), post, point3(2m, 0.8m, (2048 - i) * 2m))), 16m)

let eye = point3(0m, 1.4m, state.z)
let ahead = point3(0m, 1.4m, state.z - 40m)
let close = markers.along(eye, ahead, 3m)
```

- `objectGrid(objects, cellSize = 16m)` indexes up to 4,096 independent `object3d` nodes by their pivots on the XZ plane. Give each a unique ID and a fixed pivot. Parents, groups, floating objects and pose keys belong outside the grid. Shared meshes, detail levels and local animation stay intact.
- Keep an `ObjectGrid` in a constant. The `count` field gives its object count and `cellSize` its cell size (1–1,000 m). A cell close to a typical query radius is a useful starting point.
- `grid.near(at, radius)` returns a `List<Node3D>` inside a horizontal disc. `grid.along(from, to, radius)` uses the distance to a finite segment with round ends. Both include boundary points, ignore height and preserve source order. Keep pivot and query X and Z within ±10,000 m. Radius runs from 0 to 10,000 m.
- Allow space for large objects, their shadows and off-axis camera angles. Haze can hide distant transitions. These queries use pivots, so even part of a visible mesh can disappear if you choose a short range.
- The grid stays in memory. Pass up to 256 nodes to `scene3d`, or pass independent rigid results to `.withInstances()` within the [scene limits](#repeated-scenery). A game take records only the objects selected for each tick. For a wider film camera, include extra scenery when recording.
