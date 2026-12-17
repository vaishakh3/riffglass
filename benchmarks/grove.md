# Dense WebGL2 grove

Run the ordinary stage harness from the repository root after installing the
project's dependencies and Chromium for Playwright. The suite renders the
[typed grove](grove.rg) in a web game stage. It measures camera movement
through a fixed set of rigid actors. It excludes game logic, scene sampling,
loading, matrix construction for the static controls and startup.

```sh
node --test test/grove.test.mjs
mkdir -p build/grove
for n in 1000 4096
do
  for mode in chunks single stream
  do
    node benchmarks/run.mjs --view grove --instances "$n" --three "$mode" \
      --size 640x360 --output "build/grove/$n-$mode.json" \
      --image "build/grove/$n-$mode.png"
  done
done
```

Add `--smoke` for a harness check, `--chrome /path/to/chrome` to choose the
executable, `--swiftshader` for software WebGL2 or `--gpu` for a Vulkan trial.
Read the actual adapter and samples in the output. Compare runs with the same
adapter, size, antialiasing and `profile.layoutHash`. Report all three controls.

- **chunks** uses standard Three.js InstancedMesh, with one static transform
  buffer and one conservative bounding sphere per 8 × 8 grid cell. The
  renderer culls chunks using its own perspective camera. This is the default.
- **single** uses the same setup and a single conservative bound for the
  entire grove. This is a low draw-call baseline for the wide views.
- **stream** uses the existing Three.js stage control with the Riffglass
  per-object frustum test, grouped transforms and compact upload. This
  isolates renderer overhead under matched culling. It is a shared algorithm,
  so it cannot establish an advantage over independent Three.js culling.

The compiler varies Count and Side in the source before evaluation. Exactly
one shared, four-part, 66-triangle mesh and one transform table feed all
renderers. Camera samples and transforms are serialized once, outside timing.
Only the instance input of the shared stage shader changes for the static
controls. A unit-scale Y rotation and translation come from instanceMatrix.
The same vertex colors, normals, projection math and fragment shader are
used throughout. The Three.js camera supplies the frustum for native culling.
Both renderers receive the whole layout on every view. No precomputed
visible list is supplied.

Each 30-view group includes ten wide, ten crossing, nine edge and one
fully offscreen view. The camera moves through four groups before repeating.
The inherited Riffglass, Three.js, Three.js, Riffglass order measures
60 warmup and 360 recorded frames per run. The report separates CPU
submission, animation frame intervals, GPU queries when supported and
completed wall time using batches of 30 frames fenced by readback. The
completed measurements include the clear-only offscreen views. Use
`grove.phaseCPU` to inspect their CPU contribution separately.

`comparison.checks` records eight untimed camera samples spanning all four
conditions. Each requires mean RGB channel error at most 0.1 out of 255,
matching clear-only behavior and coherent draw and triangle counts. Both
engines must paint visible pixels on each nonempty sample. The stream
control must submit exactly the same work as Riffglass. A partially visible
chunk can submit extra instances, so compare submitted counts per engine
instead of assuming that every submitted prop contributed pixels. The
standard geometry field is the last frame of each timed run. Pixel checks
cover sampled frames only. Timing alone cannot establish a general ranking.
