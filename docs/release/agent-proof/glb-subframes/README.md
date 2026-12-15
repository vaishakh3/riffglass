# Breeze rotation between GLB keys

A fixed 45 RPM rotor turns on a stand that makes one full revolution in four seconds. The world-space rotor origin travels on a curve, and its axis moves while the blades roll. A GLB player interpolating between the 24 Hz poses can cut across that curve.

Four subdivisions reduced the largest sampled rotor vertex error by **16×** in both players, adding 22,824 bytes (+2.35%). The extra keys come from evaluating the original motion between displayed poses. They leave the film rate, shutter sampling, final hold and camera unchanged.

```js
const film = openProject(root).film('Breeze');
const bytes = film.animationGlb({ subdivisions: 4 });
// Choose a shorter, half-open frame range and camera aspect if needed.
const cut = film.animationGlb({ range: [5, 70], width: 640, height: 360, subdivisions: 4 });
```

Use an integer from 1 to 8. The default 1 keeps the existing positional API and sample grid. With N displayed frames and s subdivisions the clock has (N − 1) × s + 2 timestamps, including the held endpoint. A still has no animation channels. The 64 MiB channel limit still applies.

For comparison, a [fixed-axis turntable](../portable-subframes/) needed only one key per frame. Across six clips at 24 Hz, Blender’s worst sampled error between frames was under 0.01 mm. Added keys cost 2,840 bytes per Riffglass clip at 4×. The extra samples helped more on the fan’s changing axis and curved path.

## Same four exports in both viewers

| Subdivisions | Keys per track | GLB bytes | Three.js max (mm) | Blender max (mm) | Median export CPU (ms) | Median elapsed (ms) |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 97 | 971,580 | 0.245015 | 0.245023 | 395 | 1,547 |
| 2 | 192 | 979,204 | 0.061193 | 0.061212 | 331 | 1,128 |
| 4 | 382 | 994,404 | 0.015306 | 0.015310 | 439 | 1,592 |
| 8 | 762 | 1,024,812 | 0.003829 | 0.003854 | 468 | 2,521 |

[Three.js measurements and timings](results.json) and [Blender readback](blender.json) include each GLB's SHA-256 and separate errors at the displayed poses, half, quarter, eighth and sixteenth positions, and the hold. Errors at all 96 displayed frame starts and throughout the last hold stayed below 0.00008 mm in both players. The omitted option and explicit 1 produced identical bytes. Each setting's four timed exports were byte-identical. Khronos validation reported no errors or warnings.

The replay probes use 1,537 samples from 0 to 4 seconds inclusive at 384 Hz. Each compares all 1,706 distinct local rotor vertices transformed by the player against their expected world coordinates. At time t in seconds, capped at 95/24, the stand faces −26° + 90° × t. The axle sits 81 mm ahead of the pivot and turns by 12° + 270° × (t + 0.037). Blender checks the imported vertices against the GLB position table and converts Z-up to Y-up before comparison. The Node loader skips texture decoding. No frames or materials were rendered in this test.

These are sampled maxima for one rigid assembly. They do not bound the error between probes or establish fidelity for every camera, rig or player. Three.js and Blender are independent readers of the same Riffglass bytes. No competing animation authoring pipeline was timed.

## Reproduction

Use a trusted checkout with dev dependencies and Blender on PATH. The measured host used Node 24.22.3, Three.js 0.187.0, gltf-validator 2.0.0-dev.3.10 and Blender 4.3.2 on Linux x64, AMD EPYC 7763. Choose an available logical CPU.

```sh
cpu=4
out=$(mktemp -d)
export OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 LP_NUM_THREADS=1
taskset -c "$cpu" node --max-old-space-size=140 --max-semi-space-size=2 \
  benchmarks/glb-subframes.mjs "$out/glbs" > "$out/results.json"
taskset -c "$cpu" blender --background --factory-startup --disable-autoexec -t 1 \
  --python-exit-code 1 --python benchmarks/glb-subframes.py -- \
  "$out/glbs" "$out/results.json" "$out/blender.json"
```

The [Node harness](../../../../benchmarks/glb-subframes.mjs) warms up twice, then times just the in-memory export in four counterbalanced blocks, one run per setting per block. Timings exclude hashing, disk writes, validation and replay. CPU time counts user plus system time. The shared host was busy and elapsed times varied considerably. Four measurements cannot establish a speed advantage. The [Blender script](../../../../benchmarks/glb-subframes.py) checks each GLB against the new run's hash before import. [Regression tests](../../../../test/glb-subframes.test.mjs) cover fractional rates, trims, incompatible cuts, memory limits and intermediate poses.
