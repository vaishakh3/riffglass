# Closing the Breeze turntable loop

At 45 rpm the blades make three full turns as the stand makes one in four seconds. For continuous replay, use `film.animationGlb({ subdivisions: 4, loop: true })` or add `--glb --glb-subdivisions 4 --glb-loop` to `riffglass render Breeze`. Set the player to repeat the animation. For a one-shot film the default hold preserves the last displayed pose until the clip ends.

On the same six GLBs, Three.js r187 and Blender 4.3.2 reproduced all 96 displayed poses within **0.00009 mm** at the four blade tips. The choice of endpoint mattered in the final 1/24 second. The table compares sampled motion with the authored turntable continuing to spin through that last interval.

| Rotor | Export | Keys per track | GLB bytes | Three.js peak error (mm) | Blender peak error (mm) | Blender end-to-start gap (mm) |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 45 rpm | 1× hold | 97 | 971,580 | 29.56608 | 29.56608 | 29.56638 |
| 45 rpm | 1× loop | 97 | 971,624 | 0.24065 | 0.24065 | 0 |
| 45 rpm | 4× hold | 382 | 994,404 | 29.56608 | 29.56608 | 29.56638 |
| 45 rpm | 4× loop | 385 | 994,688 | 0.01519 | 0.01519 | 0 |
| 65 rpm | 4× hold | 382 | 994,408 | 39.62089 | 39.62089 | 202.01342 |
| 65 rpm | 4× loop | 385 | 994,692 | 217.14927 | 217.15439 | 0 |

**Choose a cycle that returns to its starting pose.** At 65 rpm the blades make 4⅓ turns. The exported loop closes the gap by moving a tip 213.81 mm over the last 10.42 ms in Blender, compared with 7.40 mm at 45 rpm. Increasing subdivisions leaves less time for that correction. For a four-second shot, a multiple of 15 rpm gives this rotor a whole number of turns. The export option cannot align arbitrary motion.

## What the two players did

Both scripts find the farthest indexed vertex in each of the four vane materials. The expected world position uses the time in seconds, the stand yaw of −26° + 90° × t, a pivot at (139, 260, 0) mm, an 81 mm forward offset and a roll of 12° + 6° × rpm × (t + 0.037). Blender converts its Z-up coordinates back to the GLB's Y-up basis. Each result is the maximum Euclidean distance over the four matching tips. These are sampled transform checks on one rigid assembly. They say nothing about lighting or pixel fidelity.

* The final-frame peak covers frame 95 through 95.9375 in 1/16-frame steps plus a request at 95.99999. Blender reports that request at 95.99999237 and returns the last key. Three.js still interpolates near the boundary. Blender's exact frame 96 is measured separately against frame zero for the gap column.
* Three.js uses `AnimationMixer` with `LoopRepeat`. Blender holds the endpoint past frame 96 on import. The second Blender pass adds a Cycles modifier in `REPEAT` mode to each F-curve, leaving all keys untouched. The script samples one frame on either side of frames 96 and 192, including both boundaries at 1/16-frame spacing. The 45 rpm 4× loop matched the continuous path there within 0.01520 mm. The two repeated boundaries matched frame zero exactly.
* At a quarter, half and three quarters of the final 4× step, the largest distance **between players** was 0.000046 mm or less on the matching loop. At 65 rpm it reached 4.3321 mm. Three.js interpolates rotations spherically. Blender imports linear component curves for the quaternion. A large forced rotation can expose that difference even when both endpoints agree.

[Three.js 45 rpm 1×](45-1.json) · [Three.js 45 rpm 4×](45-4.json) · [Three.js 65 rpm 4×](65-4.json) · [Blender readback](blender.json)

## Reproduce

From the Riffglass root with development dependencies installed, use a fresh directory. The measurements used Node 24.22.3, Three.js r187, gltf-validator 2.0.0-dev.3.10 and Blender 4.3.2 on Linux. The Node script validates the exports, replays the clips without decoding textures and saves the exact GLBs it tested. The Blender script verifies their SHA-256 values before import, resets an empty background scene for each clip and writes a new result. No graphics device or rendered frames are required.

```sh
set -e
out=$(mktemp -d)
node benchmarks/glb-loop.mjs 1 45 "$out" > "$out/45-1.json"
node benchmarks/glb-loop.mjs 4 45 "$out" > "$out/45-4.json"
node benchmarks/glb-loop.mjs 4 65 "$out" > "$out/65-4.json"
blender --background --factory-startup --disable-autoexec -t 1 --python-exit-code 1 \
  --python benchmarks/glb-loop.py -- "$out" "$out/blender.json"
```
