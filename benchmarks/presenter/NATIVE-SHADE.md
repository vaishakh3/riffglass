# Optional native portrait shading

The default build keeps the original six models. Select the mouth, the eyes,
or both to add fixed, geometry-derived contact shadows for native preview.
The treatment uses ordinary glTF attributes and the existing Riffglass
materials on both the web stage and the native proxy.

Use a fresh destination for each build. With the presenter dependencies
installed, run from the repository root.

```sh
python3 -B benchmarks/presenter/test_native_shade.py -v
python3 -B benchmarks/presenter/build.py ../ines-base --performer ines --camera phone --delivery candid
python3 -B benchmarks/presenter/build.py ../ines-shaded --performer ines --camera phone --delivery candid --native-mouth --native-eyes
```

For an exact narration match add the same `--speech DIR` to both builds.
Compare `performance.json` in the two projects. Only the selected entries in
`models` should have new hashes. The shaded project's `nativeShade` records
the options. Rebuild any web take and proxy together from the same project.

- `--native-mouth` changes only `oral.glb`. The distance behind the lips,
  depth of the jaw and direction of each vertex normal set a lookup on
  two 64 × 2 ramps. The pigment ramp reduces the direct panel contribution
  and the occlusion ramp reduces sky light. Original vertex paint remains
  available to the Cycles enamel material. The shadow travels with the
  teeth and tongue. It cannot reflect changes in aperture or studio lights.
- `--native-eyes` changes only `eyes.glb`. The two globe surfaces gain
  vertex colors from the neutral lid geometry, softened over five gaze
  directions. The original iris texture, catches and lashes stay intact.
  The gradient moves with the globe. It cannot track a moving waterline
  during a blink, squint or large glance. Cycles ignores eye vertex paint
  and continues to calculate lid occlusion on its animated geometry.

Compare matched frames at an open vowel, a near closure, a full blink and
a side glance. Check incisor separation, shadow at the back teeth, and
catchlights against the unshaded controls. Verify that a full seal shows
no extra tooth exposure. Lighting alone cannot fix an incorrect lip pose.

## Window light

`--native-window` replaces the studio light directions, room colours and exposure on the generated scene. The broad panel faces the performer from camera left. The two others represent the rear pane and the room return. The player still evaluates three panels. It has no room geometry, area shadows from the window frame or traced light bounces. Expect the iris and the middle of the forehead to differ from Cycles. Keep the framing, time, pose and materials fixed when comparing the two lighting setups.

## Hair in the player

`--native-hair` follows the long-wave guides with tapered, pigmented ribbons. It also roots short hairs at the hairline of both performers. Two-sided shading on the loose bob closes the gap where the lifted curl exposes its inner surface. It can increase the amount of visible surface to shade. Check it at an oblique angle as well as from the front. The browser reads `hair.glb` and the path tracer grows its strands from the original `guides.npz`.

For Inés, each of 50 outer locks narrows to a tip and splits into three finer ribbons. Shorter hairs bridge the left temple. These details add 2,568 vertices and 2,204 triangles to the native bob, bringing the hair to 30,663 vertices and 37,044 triangles in two meshes. The texture maps and material slots stay the same. The exported cap and the triangles supporting the offline groom keep their original positions, normals and tangent frames.
