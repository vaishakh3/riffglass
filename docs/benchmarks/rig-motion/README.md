# Two missed poses in 54.8 million corner measurements

**14 of 16 readings passed. The registered run failed.** All four native clips stayed within 0.0061 mm of their Riffglass source in each of three readers. Two drifted by more than 8 mm after a return trip through Blender. Checking only frame starts would have missed both failures.

## Maximum position error in millimetres

| Motion | Three.js | Blender | Riffglass import | Blender export then Riffglass import | Worst time on return |
| --- | ---: | ---: | ---: | ---: | ---: |
| Hero cruise | 0.002830 | 0.003138 | 0.002834 | **8.268065** | 2,100 ms |
| Hero glide | 0.000423 | 0.000885 | 0.000495 | 0.006554 | 1,200 ms |
| Grass sway | 0.006015 | 0.006048 | 0.006008 | 0.014650 | 1,240 ms |
| Chime ring | 0.003761 | 0.003922 | 0.003778 | **9.824581** | 500 ms |

The [protocol](../../../benchmarks/rig-motion/PROTOCOL.md) required all 16 readings to pass a 1 mm limit plus motion, endpoint, structure and shape checks. Each reader measured 13,705,536 indexed corners at 658 clip times. The reference was the posed source Mesh before export. The clock included each 25 fps frame start, the halfway points, the last millisecond before the end and the endpoint. The bind comparison allowed cyclic shifts of a triangle's corners and vertex splitting. Correspondence was fixed for the entire clip.

The first three readers evaluated fractional frames. Blender's default export instead wrote one sample per 40 ms. At frame starts, Hero cruise stayed within 0.019130 mm and Chime within 0.003956 mm on return. Both worst poses were halfway between those samples. The Chime shape weight reached only 0.796262 at 500 ms, outside its 0.8 ± 0.001 limit. An [independent calculation](diagnosis.md) reproduces the returned position at one corner in each failed clip within 0.001 mm. It uses just the neighboring key values and original bind data. It does not rescore the run.

**What else changed.** All six files had zero validator errors. Each Blender return had one `NODE_SKINNED_MESH_NON_ROOT` warning. The three returns lost nine metadata entries, added 89 tracks and resampled 32. Chime's weight interpolation changed. Its `chime/west` material name disappeared despite all three slots remaining. Grass lost `KHR_materials_emissive_strength` and Chime lost `KHR_mesh_quantization`. This study scores motion. It does not establish visual or material equivalence.

## Inspect and repeat

The [sealed report](report.json) includes every reading, file hash, changed channel, warning, per-time-class error and worst corner. The [input manifest](freeze.json) pins the implementation. The [model archive](models.tar.gz) contains the six files at their original relative paths. To check the loss locally with Python 3, run these commands from the repository root.

```sh
d=docs/benchmarks/rig-motion
(cd "$d" && sha256sum -c SHA256SUMS)
original=$(mktemp -d)
cp "$d"/{report,freeze}.json "$original"
tar xzf "$d/models.tar.gz" -C "$original"
python3 -B "$d/diagnose.py" "$original" | cmp - "$d/diagnostics.json"
python3 -B "$d/one_joint.py"
```

The study used Linux x64, Node 24.22.3, Three.js 0.187.0, gltf-validator 2.0.0-dev.3.10 and stock Blender 4.3.2 on one CPU. Use [engine 69ada11](https://github.com/vaishakh3/riffglass/tree/69ada11) and the [original runner at 0f21ed6](https://github.com/vaishakh3/riffglass/tree/0f21ed6/benchmarks/rig-motion), including its tests. The Blender wrapper starts with factory settings in background mode, one thread and `--python-exit-code 1`. The original run took about 18 minutes. Repeat into a new directory.

In the [5 ms follow-up](sampling/) all three alternative Blender settings passed the four motions. Actions with forced sampling and optimization off preserved all 1,140 stored channel times. The follow-up compares two GLBs in a common reader. The original two failed source comparisons remain.
