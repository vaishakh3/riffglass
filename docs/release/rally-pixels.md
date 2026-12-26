# Rally film pixel audit

**The largest practical gaps are local.** In Pursuit the road in shadow loses detail even as tree and reflection edges exceed the reference average. In Optics a large bright rectangle and dark surroundings dominate the exposure. In Storm the overall mean brightness looks close, but the camera stays with the cars through several changes of viewpoint in the reference. Address those differences before using a global grade. This is a comparison of encoded films with different action, assets and framing. Pixel distance cannot isolate renderer quality or establish photorealism.

## Reproduce locally

From the repository root with Python 3.10+, NumPy, FFmpeg and FFprobe on PATH, supply the local master. This run used FFmpeg 8.1.1 and NumPy 2.3.5. The reference SHA-256 is `9aa18d2ee4062a0ee37b3711ca3cc9200a585b4f952171a0c1c69fc83dbf4957`.

```sh
python3 benchmarks/rally-pixels.py /path/to/iEs-xS3X0XZjyfd8.mp4 /tmp/rally-audit
```

The [benchmark](../../benchmarks/rally-pixels.py) decodes only video stream 0, writes no imagery and requires no network access. `reference.csv` profiles all 1,096 frames. The four comparison CSVs contain 1,037 frame pairs covering 767 distinct reference frames. `summary.json` records input hashes, formats, versions and arithmetic means. Add `--extra-pursuit /path/to/test.mp4` to compare a further chase of up to 270 frames. Use constant-rate inputs.

### Shot mapping

Indices start at zero. Both ends in the table are inclusive. Candidate files live under [Sable Pass](../examples/sable-pass/).

| CSV | Reference | Candidate | Native frames | Size and fps | Held rows |
| --- | ---: | --- | ---: | --- | ---: |
| tail | 0–269 | sable-pass.mp4 | 60–143 | 768×432 at 24 | 186 |
| pursuit | 0–269 | blackwater-pursuit.mp4 | 0–86 | 960×540 at 24 | 183 |
| optics | 300–539 | blackwater-optics.mp4 | 0–59 | 240×136 at 30 | 180 |
| storm | 745–1001 | sable-storm.mp4 | 0–89 | 960×540 at 30 | 167 |

The dawn comparisons use the rear views only. The first 60 Sable frames show a front view. Pursuit moves from side to rear while the reference moves from rear to side. Optics compares the focus study to the approach into the bead. The storm comparison spans a two-car view (745–806), wheel detail (807–868), frontal splash (869–930) and a passing car (931–1001). Only the first view closely corresponds in subject. The transition into debris (270–299), bead exit, roll and intervening drift (540–744), and ending including fade (1002–1095) have no assigned counterpart.

For source index i in [a,b] and candidate range [c,d], use c + round((i−a)(d−c)/(b−a)), ties upward. This preserves endpoints and forward order. Each pair records both indices and candidate seconds. Reference seconds are i/60. A hold means the mapping repeated a frame. These repeats arise from duration and cadence differences and do not diagnose playback stutter.

## Full-frame differences

FFmpeg scales the full coded rectangle to 1920×1080 using bicubic interpolation with accurate rounding and RGB24 output. All five streams signal limited-range BT.709. The 240×136 image gets a 0.74% horizontal stretch relative to uniform scaling. No spatial alignment, color matching, watermark exclusion or synthesized motion is applied. The small preview limits Optics detail. Its separate 1280×720 still is outside this test.

| Film | RGB MAE | RGB MAE p95 | Y MAE | Y RMSE | ΔY MAE | Change, film / source |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Tail | 76.25 | 91.12 | 77.69 | 93.78 | 13.28 | 3.12 / 11.37 |
| Pursuit | 59.02 | 72.66 | 60.05 | 76.44 | 15.72 | 6.00 / 11.37 |
| Optics | 55.46 | 65.71 | 54.78 | 69.93 | 6.35 | 0.67 / 5.87 |
| Storm | 70.62 | 89.95 | 70.37 | 87.82 | 13.74 | 4.24 / 10.64 |

Each frame uses every pixel, averaging absolute channel errors for RGB. Y = 0.2126R + 0.7152G + 0.0722B in display code values (0–255). Y RMSE takes the square root per frame. Columns average frame values except p95, the linearly interpolated 95th percentile of frame RGB MAE. Storm RGB MAE by successive view is 77.63, 55.28, 80.18 and 69.55. The wheel close-up scores better than the two-car shot despite the subject mismatch.

For temporal and spatial diagnostics, average each 2×2 Y block to produce 960×540. Change is mean absolute frame-to-frame Y difference on the mapped timeline, zero on candidate holds. ΔY MAE compares the signed change fields pixel by pixel. Skip each first pair and transitions into frames 807, 869 and 931. The independent reference profile retains all transitions. Candidate `motion` measures change from the preceding native frame, repeated on held rows. Filter to `held=0` before averaging it. Native changes are 10.10, 18.77, 2.70 and 12.35 respectively at the different frame rates. These quantities include camera motion, exposure, noise and subject movement.

## Exposure and texture

Entries give film / source. Contrast is the spatial standard deviation of Y. Dark and bright are fractions of the full image in percent. Edge is the average of the horizontal and vertical mean absolute neighbor differences at 960×540.

| Film | Mean Y | Contrast | Y < 16 | Y ≥ 235 | Edge |
| --- | ---: | ---: | ---: | ---: | ---: |
| Tail | 137.41 / 79.89 | 55.53 / 46.59 | 0.01 / 3.12 | 2.53 / 0.61 | 0.96 / 2.73 |
| Pursuit | 52.23 / 79.89 | 47.89 / 46.59 | 28.50 / 3.12 | 1.07 / 0.61 | 3.90 / 2.73 |
| Optics | 63.65 / 71.99 | 79.32 / 53.78 | 40.67 / 11.01 | 10.94 / 0.16 | 1.21 / 1.85 |
| Storm | 78.79 / 76.01 | 51.68 / 53.07 | 9.79 / 17.55 | 2.48 / 0.79 | 2.59 / 2.85 |

Storm source mean Y by view is 96.85, 59.23, 111.38 and 41.59. Review the first view separately when tuning the moving lights. For Optics, test a smaller, softer light source and inspect the bead during travel. Bright area alone cannot establish clipping.

### Spot checks

These independently selected frames revisit the [existing probes](blackwater-quality.md) using encoded motion. Coordinates are half-open at 960×540. The original box x 585–820, y 360–500 grazes the rear tire in Pursuit 37. The smaller box x 670–820, y 400–475 avoids that tire. Opening ratio uses median Y at x 500–650, y 0–100 divided by median Y at x 0–200, y 0–105 with a denominator floor of 1.

| Frame | Original box edge | Smaller box edge | Opening ratio |
| --- | ---: | ---: | ---: |
| Reference 213 | 3.67 | 5.01 | 9.86× |
| Reference 251 | 7.77 | 9.88 | 10.37× |
| Tail 88 | 0.52 | 0.50 | 1.70× |
| Pursuit 37 | 0.47 | 0.11 | 2.33× |

The Pursuit patch is in deep shade while the reference catches grazing light, streaks and airborne debris. Its sky patch also misses the strongest backlight. Compare lit and shaded road separately in a locked-camera test before changing material detail. The boxes move across subjects elsewhere in the films. Treat their CSV values as coordinates only. Shutter integration, compression and resizing differ from the single-sample PNG probes, so the earlier thresholds require their original measurement path.

## Native 60 fps pursuit

The same authored scene was sampled directly at 1920 × 1080 and 60 fps using six temporal samples and a 270° shutter, preserving the 12.5 ms exposure of the 24 fps baseline. Independent decode verified 218 limited-range BT.709 frames. The 218 source PNG digests are distinct. All 270 source rows in the pursuit window were compared again. The duration mapping held 52 rows, down from 183. Average displayed luma change rose from 6.00 to 10.37 code values per mapped row, compared with 11.37 for the reference. Full-frame RGB MAE was 59.20 versus 59.02 for the 24 fps version. Shot content, lighting and camera motion still differ.

```sh
node bin/riffglass.mjs render BlackwaterPursuit60 --project docs/examples/sable-pass \
  --preset 1080p --renderer webgl --temporal 6
```

[Full reference and four comparison CSVs](../benchmarks/rally-pixels/) · [Native 60 report](../benchmarks/rally-pixels/native-60.json)
