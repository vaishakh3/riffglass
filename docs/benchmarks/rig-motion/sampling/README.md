# When to keep Blender’s animation keys

**Use Actions with forced sampling and animation optimization both off** when returning these three rigged assets from Blender 4.3.2 without editing. This preserved all 1,140 stored channel timestamps, used the fewest bytes, and met the 1 mm target on every clip. The two options changed together. The study cannot tell which one caused each difference.

If baking is necessary, 50 and 100 Hz both met the same limit. Both dropped hundreds of stored times, even though they captured every authored peak. Preserve the native GLB for further edits.

## Position error and file size

Each cell is the maximum Euclidean corner displacement in mm. Both files use the same Riffglass decoder, so this measures the effect of the Blender round trip. [The first study](../README.md) used the original source as reference. Its two failed readings stand.

| Return | Hero cruise | Hero glide | Grass sway | Chime ring | Sum of three GLB sizes in bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
| Archived 25 Hz | **8.268060** | 0.006556 | 0.014539 | **9.828288** | 1,212,716 |
| Actions at 25 fps | 0.019200 | 0.006552 | 0.014524 | 0.000091 | 1,165,420 |
| Baked at 50 Hz | 0.019207 | 0.006556 | 0.014539 | 0.192610 | 1,259,664 |
| Baked at 100 Hz | 0.019207 | 0.006556 | 0.014539 | 0.049144 | 1,353,508 |

Each row measured 55,349,904 indexed corners across 2,796 clip times. The [registered follow-up](../../../../benchmarks/rig-motion/SAMPLING.md) combined a 5 ms clock, the earlier 20 ms checks, the final millisecond, endpoints and channel timestamps from all files. The archived return passed 2/4. All three alternatives passed 4/4. The complete run exited 1 because the control failed.

## Timing and interpolation

| Return | Authored times kept | Stored times kept | Times added | Interpolation changes |
| --- | ---: | ---: | ---: | ---: |
| Archived 25 Hz | 550/708 | 594/1,140 | 2,486 | 1 |
| Actions | 708/708 | 1,140/1,140 | 0 | 0 |
| Baked at 50 Hz | 708/708 | 792/1,140 | 5,158 | 1 |
| Baked at 100 Hz | 708/708 | 896/1,140 | 10,794 | 1 |

Count a timestamp separately for each channel. Stored times include subdivisions in the native GLB. Times match within 0.01 ms. All three alternatives reproduced Chime’s `open` weight of 0.8 at 500 ms. Baking changed weight interpolation. At 50 Hz, the worst ring error on the old clock was 0.03705 mm. The additional samples found 0.19261 mm at 10 ms. Sampling the original peaks alone would miss that difference.

## Repeat the comparison

Use the six files, manifest and report extracted by the [first study instructions](../README.md#inspect-and-repeat). Keep `original` set to the resulting directory. Start in a Riffglass checkout containing both revisions. Use Node 24.22.3 and stock Blender 4.3.2 on Linux x64. This run used the original engine and the seven added comparison files. Each fresh export started with factory settings on one thread. The Actions test kept 25 fps. Each baked test set the new rate before import.

```sh
revision=b2cd6b5e4474d6b8f1d7fae10b43d4c2db429e4d
digest=b33a43c1c1f4ae8ccca6daf25a7bb1d78837409c8daf48f99d5ed6433f9fe9b6
workspace=$(mktemp -d)
mkdir "$workspace/engine"
git archive 69ada11 -- src templates package.json package-lock.json kernels | tar xf - -C "$workspace/engine"
git archive 0f21ed6 -- benchmarks/rig-motion | tar xf - -C "$workspace/engine"
git archive "$revision" -- benchmarks/rig-motion/SAMPLING.md 'benchmarks/rig-motion/sampling*' | tar xf - -C "$workspace/engine"
cd "$workspace/engine"
npm ci --ignore-scripts
node --test benchmarks/rig-motion/sampling.test.mjs
runner=benchmarks/rig-motion/sampling.mjs
node "$runner" --smoke "$workspace/smoke"
node "$runner" --freeze --revision "$revision" > "$workspace/freeze.json"
echo "$digest  $workspace/freeze.json" | sha256sum -c -
node "$runner" --revision "$revision" --sha256 "$digest" --previous "$original" "$workspace/study"
(cd "$workspace/study" && sha256sum -c SHA256SUMS)
```

The [input manifest](freeze.json) and [compressed report](report.json.gz) retain every file hash, inventory, route setting, timestamp, missing key and worst pair. The uncompressed report SHA-256 is `2026c316e31632a4c16bfd052bc46ed0cc96d8546b355925586ecc284ecf25c3`. A rerun will record new timestamps. Check the scores and inventories separately from the hashes. This comparison covers unedited clips on one engine version. Recheck edited curves, other exporters and other readers before applying the settings generally.
