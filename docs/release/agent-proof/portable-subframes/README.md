# How many keys does a turntable need?

For these three single-axis turntables, **keep one key per displayed frame for interchange**. All six Riffglass clips at the original 24 Hz passed Blender’s 0.1 mm frame-start check. Resampling the archived five-key Three.js quaternion tracks to 24 Hz also passed all six. Extra keys improved Blender’s interpolation between frames. In Three.js r187 the original sparse tracks were already the most accurate of the tested settings.

This follow-up uses the same [three designs and color edits](../portable/). It leaves the original scores, movies, criteria and files unchanged.

## What changed

The plan compiler at [55d945d](https://github.com/vaishakh3/riffglass/tree/55d945d77459ddb0d93dbdbd5ac087043decf20a) differs from the archived one (`02d88701…` vs `bf356e94…` in the [report](probe/three.json)). Even so, all six generated source files, six rest-model GLBs and six 1× animated GLBs matched the archived hashes. The Three.js 1× derivatives reproduced all six [public 24 Hz control](../portable/blender-24hz.json) hashes. The other densities are new exports or derivatives. Every clip retained its own parent’s geometry, topology, materials and binary prefix before animation. Full SHA-256 values and per-file byte counts are in [three.json](probe/three.json).

The Blender readback matched all 24 original and control frame-start maxima, pass states and worst frame numbers. The six sparse cases still failed, with maxima at frame 45 of **10.545 mm** on the float, **14.720 mm** on the bench and **16.987 mm** on the sign, each repeated after recoloring. All 54 other Blender readbacks passed. All 60 passed the existing Three.js inspector and Khronos validation gave no warnings or errors. The recolors have the same underlying motion, so there are only three distinct designs.

## Interpolation and storage

Values are worst vertex errors in millimetres across six clips. The frame-start columns use the original 48 samples and formulas. The interior columns cover 705 additional times strictly between frame starts 0 and 47, at 1/16-frame spacing. These are sampled maxima. Only the original frame starts determine pass or fail.

| Animated GLB | Keys | Motion bytes per clip | Total bytes for six GLBs | Three.js starts | Blender starts | Three.js interior | Blender interior |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Three.js sparse original | 5 | 100 | 86,760 | 0.000052 | 16.986772 | 0.000052 | 17.305735 |
| Blender original | 49 | 980 | 81,092 | 0.000580 | 0.001031 | 0.000552 | 0.010159 |
| Riffglass 1× original | 49 | 980 | 66,904 | 0.000203 | 0.000644 | 0.000190 | 0.009819 |
| Three.js 1× bake | 49 | 980 | 92,064 | 0.000203 | 0.000641 | 0.000190 | 0.009820 |
| Riffglass 2× | 96 | 1,920 | 72,660 | 0.000203 | 0.000644 | 0.000215 | 0.001372 |
| Three.js 2× bake | 97 | 1,940 | 97,832 | 0.000203 | 0.000641 | 0.000215 | 0.001367 |
| Riffglass 4× | 190 | 3,800 | 83,944 | 0.000164 | 0.000644 | 0.000293 | 0.000521 |
| Three.js 4× bake | 193 | 3,860 | 109,364 | 0.000164 | 0.000641 | 0.000292 | 0.000512 |
| Riffglass 8× | 378 | 7,560 | 106,508 | 0.000164 | 0.000644 | 0.000187 | 0.000520 |
| Three.js 8× bake | 385 | 7,700 | 132,412 | 0.000164 | 0.000641 | 0.000180 | 0.000533 |

One clock value and four quaternion components cost 20 bytes per key. Riffglass 4× adds 2,840 bytes per file including metadata and alignment. Total sizes also depend on geometry and exporter conventions. With only one rotation axis, Three.js spherical interpolation follows a constant-speed turn closely even when keys are 90° apart. Blender’s sparse error is consistent with normalized linear interpolation of quaternion components. At the higher densities the small residuals are sensitive to floating-point precision. Neither family has a meaningful accuracy lead at equal density here.

**Final pose.** The displayed poses end at frame 47, or 352.5°. Riffglass repeats that pose at the two-second endpoint. Blender and both Three.js sources continue to 360°. The protocol accepts both. The final 16 samples use each source’s own policy and are reported separately, avoiding a false comparison across endpoints. This also explains why the denser tracks have different key counts.

**Sampling between frames.** At 8×, a 1/16-frame grid probes keys and midpoints only. Midpoints can mask quaternion interpolation error. A follow-up sampled all ten [original-color sign tracks](dense/blender-signal-initial.json) at 1/64-frame resolution. The largest Riffglass interior errors in Blender at 1×, 2×, 4× and 8× were 0.009899, 0.001453, 0.000566 and 0.000520 mm. Three.js bakes measured 0.009893, 0.001452, 0.000563 and 0.000533 mm. The sparse sign reached 17.306250 mm in Blender and 0.000052 mm in Three.js. We repeated only the original sign in Blender. It has the largest rotation radius.

**Scope.** These results concern rigid turns with a fixed axis. They do not extend to the [Breeze test](../glb-subframes/), where the rotor axis moves and the origin follows a curve. No film, human, language-model, speed or native-renderer study was rerun.

## Reproduction

The [method](../../../../benchmarks/portable-subframes/METHOD.md) defines the probes. Run from the repository root after `npm ci --ignore-scripts`. The archived report records each script and module hash. A second run at `e2ebc5c` reproduced all 60 GLB hashes and every measured value in the Node report after the [SDK gained a control sheet](../../../javascript-api.md#give-an-agent-the-available-controls). Only the hash of `src/api.mjs` changed. The measured versions are Node v24.22.3, Three.js 0.187.0, gltf-validator 2.0.0-dev.3.10, and Blender 4.3.2. Use a new local folder and choose a free CPU.

```sh
cpu=4
out=$(mktemp -d)
bench=benchmarks/portable-subframes
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 LP_NUM_THREADS=1
taskset -c "$cpu" node --max-old-space-size=98 --max-semi-space-size=2 "$bench/run.mjs" "$out/run"
for design in buoy stool signal
do
  for variant in initial revised
  do
    taskset -c "$cpu" blender --background --factory-startup --disable-autoexec -t 1 \
      --python-exit-code 1 --python "$bench/readback.py" -- "$out/run" "$design-$variant"
  done
done
taskset -c "$cpu" node "$bench/summary.mjs" "$out/run"
```

The optional [sensitivity script](../../../../benchmarks/portable-subframes/sensitivity.py) creates a new `benchmarks/portable-64/` in your checkout. Use a disposable copy for this check. It fails on an existing directory. Run the copied Node harness with a new output folder, then the copied Blender reader once with `signal-initial` on that folder. The [dense Node report](dense/three.json) includes both sign variants. Only the original was replayed in Blender for this follow-up.

Raw results use pairs `[maximum millimetres, frame]` for displayed, interior and tail probes. The original Blender criterion in the case files retains its original metre units. Static geometry, color and source checks are prerequisites. No generated source is executed as JavaScript or Python.
