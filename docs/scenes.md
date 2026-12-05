# Author a 3D scene, game, and replay cut

The stage template includes **Kinetic Signal**, an animated sculpture with two cameras, and **Docking Bay**, a small 3D game with its movement, gate, goal, materials, and camera written in Riffglass.

```sh
riffglass init docking-bay --template stage
cd docking-bay
riffglass play DockingBay
riffglass render KineticSignal --frame 36
riffglass capture DockingBay --input solve.json
riffglass render DockReview
```

Open the HTML path printed by `play`. In the game, move the gold module onto the violet switch, press **Action** or **Space**, cross the gate, and reach the turquoise dock. The packaged game runs offline. It uses WebGL2 instancing for repeated meshes and shares a depth-tested software renderer with frame previews. Losing the GPU context falls back to software while keeping game state.

Open **Save progress** to store a checkpoint or download a portable save. Restoring redraws the scene at the saved tick. [Save compatibility](language.md#save-progress)

The cargo sweeps against the barricade and closed gate as it moves. The switch and dock are sensor volumes, and their typed events still drive the edit. Changing the gate mesh also changes its collider on the next capture. [Collision and take compatibility](collision.md#docking-bay)

The included input script unlocks the gate on tick 3 and reaches the dock on tick 11 at 12 Hz. Both actions trigger distinct spatial sounds. `DockReview` selects the docking event, sets a different camera on the baked take, and puts the arrival and its cue at 0.5 seconds, the start of frame 12. The 30-frame cut starts with the audible tail of the gate sound. Replaying the input script verifies the executable version and state digests, and the film uses the baked picture and sound. [Game audio and takes](language.md#game-audio-and-takes)

Rendering with `--size 640x360` and probing the MP4 yields 30 H.264 frames and 1.250 seconds of stereo AAC at 48 kHz. The conformance test also verifies that mixing the cut at frame 12 and joining the two PCM ranges yields the same samples as mixing it continuously. [Scene conformance test](../test/scene.test.mjs)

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

- The world is right-handed, Y up, and measured in meters. An object has a stable ID, optional parent, local translation, yaw about Y, and positive uniform scale. A group can carry a transform without a mesh. Parents resolve before children, and cycles or missing parents fail with a source span.
- Keyframes use exact time. Position and scale interpolate linearly, or with smoothstep easing. Yaw takes the shortest arc and uses the negative arc at a 180-degree tie. The first and last keys hold beyond the track bounds. Child transforms inherit parent translation, yaw, and scale.
- Perspective cameras specify a vertical field of view in degrees. Orthographic cameras specify a vertical span in meters. Both aim from an eye to a target and use clipping planes at 0.05 m and 50,000 m from the eye. `withView(view)` overrides the camera for a scene shot or a 3D take clip.
- `clip.withViews([viewKey(0s, wide), viewKey(2s, close, "out")])` moves the camera during a scene shot or a 3D take clip. The eye, the target and the field of view (or orthographic height) each go in a straight line from one key to the next, shaped by the later key's easing: `"linear"`, `"in"`, `"out"` or `"inOut"` (the default). The first view holds before its key and the last view holds after its key. Key times count from the start of the shot or take window as it was when `withViews` was called, so a later `trim` keeps each view on the picture it was set for, and `retime` speeds the move up with the picture. A track takes 1–64 keys of one projection, and a move that would carry the eye through its target stops with `RG308`. There is no curved path between keys, no roll, and no camera that tracks an object; an arc needs several keys. Of `withView` and `withViews`, the one called last applies.
- `clip.withViews(keys, "curved")` carries the eye and the target along a smooth line through every key instead of straight from one to the next, so a camera can swing around a subject through four or five keys without turning a corner at each. The speed through a key is the average of the moves either side of it; each move is still shaped by its key's easing, and `"linear"` on every key gives one unbroken motion. The field of view still goes straight from key to key. The default path is `"straight"`.
- `clip.aimedAt(object, lift = 0m, lag = 0s)` keeps the camera looking at a named object of a scene shot or a 3D take clip as it moves, at `lift` above the object's origin. The eye stays where the view or the view keys put it; only the direction changes. A child object is followed in world space. While a take has no object of that name on screen, the view keeps its own target. A name the clip never has is `RG305`, with the names it does have. With a `lag` up to 5s the camera looks at the object's average place over the last two lags instead of where it is now: it trails steady motion by the lag, lets a sudden start or stop reach the picture gradually, and catches up once the object rests. The average never reaches back before the start of the scene or the take.
- `clip.travelingWith(object)` carries the camera along with a named object: the view's eye and target, or those of its view keys, are measured from the object's origin instead of the scene's. The object's turning does not turn the camera. With `aimedAt`, the eye travels with one object and looks at the other.
- Draw functions with signature `(State) -> Scene3D` use a `system(State, WorldInput) -> State` step. Inputs expose directional buttons, action, tick, exact elapsed time, and exact tick duration. The prototype has an explicit fixed-tick profile with up to 120 Hz and uses held samples for captured game motion.
- `scene.lit(sunFrom, sun = "#ffffff", sunStrength = 1, sky = "#ffffff", skyStrength = 0.3)` lights a scene with one sun and an even sky. `sunFrom` is a point; the sun shines from its direction toward the origin. Light is computed per pixel in linear light. A part without `material()` is matte: its paint or texture times the sky plus the sun times the cosine of the angle to the sun. A part with `material(metallic, roughness, emissive)` adds a sun highlight (GGX), a reflection of the even sky, and its emissive color. `smooth()` normals are interpolated across faces. Strengths range from 0 to 16. A scene without `lit()` keeps the fixed built-in light, and the methods below need `lit()` first.
- `.withShadows(strength = 1)` lets objects block the sun. One 2048-cell shadow grid covers the whole scene, so a shadow edge is about 1/2048 of the scene's width wide before softening. Where the scene is at least four times wider than the camera is far from its target (a small set on a wide floor), a second 2048-cell grid covers the surroundings of the target, as far out as the eye is from it rounded up to a power of two, and shadows there are that much finer. Where the scene is at least twice as wide again, a third grid of four times that reach lies around the second, for what stands behind the target. Each point takes the finest grid that covers it, and the step in sharpness from one to the next is visible if it falls in view. Every grid is drawn each frame, so such a scene pays for up to three shadow passes. A scene that large with a distant camera still gets coarse shadows. The sun and one spot cast shadows.
- `.withFog(color, start, end)` fades surfaces toward a color between two distances along the view direction. The background is not fogged; give it the fog color.
- `.withLamp(at, color = "#ffffff", strength = 1, reach = 10m)` adds a light at a point. Its light falls with the square of distance (`strength` is what a facing surface receives at 1 m) and fades to nothing at `reach`. `.withSpot(at, toward, color, strength, reach, angle = 30deg, soft = 0.2, shadows = 0)` limits a lamp to a cone of half-angle `angle`, fading over its outer `soft` share. A scene holds up to 8 lamps and spots. Lamps do not cast shadows. One spot in a scene can: `shadows` from above 0 to 1 is the share of its light that objects block, and needs an `angle` of 75deg or less. Its shadows are measured on a 1024-cell grid across the cone, so a wide cone far from its objects gives coarse edges.
- `.withBloom(strength = 0.5, threshold = 1)` spreads light brighter than `threshold` (after exposure, before the tone curve) onto nearby pixels. In WebGL it needs floating-point render targets; a browser without them draws the scene without bloom.
- `object3d(...).withDetail(beyond, mesh)` shows a lighter mesh, such as one made by [`mesh.simplify`](language.md), once the object is at least `beyond` from the camera. Up to 4 calls add further levels, each further away. Distance is from the camera's eye to the object's position, divided by its scale, and the camera is the one the picture is drawn from, so `withView` and `withViews` change the choice. Orthographic views always show the full mesh. A take records the full mesh, so a film cut from a game is not held to the game camera's choice. The switch is immediate, with no blend, and an object sitting at the boundary can flip between two meshes; skinned meshes cannot have levels.
- Lit frames are compared in CI with Three.js renders of the same triangles, sun, sky and materials (`MeshLambertMaterial` for paint, `MeshStandardMaterial` for `material()` parts, PCF shadows). Matte, tone-mapped, emissive, lamp, spot and spot-shadow cases agree within 2 code values on at least 99.5% of pixels; a metal highlight differs by more than that on about 1.1% of pixels. CI makes the Three.js picture on a software GPU; a run by hand with Three.js drawing on an NVIDIA T4 gave the same figures, so the metal difference is in the shading, not the rasterizer.
- `.graded(exposure = 1, tone = "aces")` scales light and applies a tone curve: `"aces"` (the Hill fit that Three.js uses), `"neutral"` (Khronos PBR Neutral) or `"none"`. Without `graded()` light above full brightness clips.
- The software renderer and WebGL use the same formulas. In the test scenes they agree within one code value inside faces; edges differ by antialiasing, which the software renderer does not have. A 3D game's take records the light at each tick. Not available yet: point and spot lights, environment images, reflections of other objects, transparency, bloom. [Lit example](examples/lit-yard.rg).
- The scene profile uses opaque procedural meshes, one directional light and depth testing. It allows up to 256 nodes and 1024 mesh parts per scene. For PNG and film delivery, select the software renderer or `--renderer webgl`. Visual edge coverage differs with GPU antialiasing.

The Kinetic Signal source shows reusable procedural assets, a parented rotor track, and two camera projections. The Docking Bay source shows repeatable game state, an authored collision rule, capture and reframing. The baked stage format stores unique meshes with per-tick object poses, view, and events. It allows spawning, removal or repaints by recording the visible objects at each tick.

[Stage template](../templates/stage/main.rg) · [Automated scene and browser checks](../test/scene.test.mjs)
