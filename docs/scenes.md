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
- Draw functions with signature `(State) -> Scene3D` use a `system(State, WorldInput) -> State` step. Inputs expose directional buttons, action, tick, exact elapsed time, and exact tick duration. The prototype has an explicit fixed-tick profile with up to 120 Hz and uses held samples for captured game motion.
- `scene.lit(sunFrom, sun = "#ffffff", sunStrength = 1, sky = "#ffffff", skyStrength = 0.3)` lights a scene with one sun and an even sky. `sunFrom` is a point; the sun shines from its direction toward the origin. A surface shows its paint or texture multiplied, in linear light, by the sky plus the sun times the cosine of the angle between the surface and the sun; results above full brightness clip. Strengths range from 0 to 16. The software renderer and WebGL agree within one code value inside a face. A 3D game's take records the light at each tick. There are no shadows, no reflections, and `material()` values are not used yet. A scene without `lit()` keeps the fixed built-in light.
- The scene profile uses opaque procedural meshes, one directional light and depth testing. It allows up to 256 nodes and 1024 mesh parts per scene. For PNG and film delivery, select the software renderer or `--renderer webgl`. Visual edge coverage differs with GPU antialiasing.

The Kinetic Signal source shows reusable procedural assets, a parented rotor track, and two camera projections. The Docking Bay source shows repeatable game state, an authored collision rule, capture and reframing. The baked stage format stores unique meshes with per-tick object poses, view, and events. It allows spawning, removal or repaints by recording the visible objects at each tick.

[Stage template](../templates/stage/main.rg) · [Automated scene and browser checks](../test/scene.test.mjs)
