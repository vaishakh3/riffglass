# Did the fitted cast survive the GLB round trip?

Three.js r187 reproduced each actor’s poses closely. The largest position
difference across 36 sampled poses was **0.000055 mm**. Fine skin detail
was more sensitive. The loader kept the face’s base tangent but skipped
all eight tangent targets. Applying the
[viewer helper](../../../docs/examples/three-tangents.mjs) after each mixer
update brought every sampled Face shading direction within 0.000005° of
the frozen SDK reference.

## Reproduce the six readings

Build the [three pairs](README.md#replay-a-fitted-cast-in-threejs) in fresh
folders. Use the same capture for both reports on each line. The two checks
write a SHA-256 digest of the GLB payload, excluding the capture header.
For older reports without this field, repeat the checks on the saved capture.

```sh
c=benchmarks/presenter/cycles
node --test "$c/portable-totals.test.mjs"
node "$c/portable-totals.mjs" ../mara-portable ../nari-portable ../simone-portable
```

Each folder supplies `identity/identity.json`, both projects’ `performance.json`
and `speech.json`, plus `a-replay.json`, `a-portable.json`, `b-replay.json` and
`b-portable.json`. To keep reports separately, append all twelve report paths
in that order for each folder. The command accepts three distinct identities
sharing the same ordered pair of lines. It checks the alignment digest, actor,
line, models, frame choices, dimensions and matching GLB digests. It reads
only JSON and trusts the reports produced by the checkers. Keep the original
captures to repeat the underlying measurements.

## Results

The portraits used the fit at `5cd8b50` with orbital support and lower creases.
The checker at `03437ae` used Node 24.22.3 and glTF Validator 2.0.0-dev.3.10.
A is “Maybe Bob prefers blue.” B is “We were really early.”

| Actor | Line | Indexed corners | Visible Face samples | Stock over 1° | With helper over 1° |
| --- | --- | ---: | ---: | ---: | ---: |
| Mara | A | 2,208,420 | 481,948 | 2,579 | 0 |
| Mara | B | 2,208,420 | 482,106 | 3,111 | 0 |
| Nari | A | 2,202,948 | 505,843 | 2,161 | 0 |
| Nari | B | 2,202,948 | 506,144 | 2,590 | 0 |
| Simone | A | 2,148,156 | 477,073 | 1,997 | 0 |
| Simone | B | 2,148,156 | 477,283 | 2,782 | 0 |
| **Total** | | **13,119,048** | **2,930,397** | **15,220** | **0** |

The validator reported zero errors, zero warnings and 60 notices about image
dimensions. Shape weights agreed exactly at 2,715 stored times. The largest
absolute weight difference across 720 frame starts was 0.00000135. Every
reverse, shuffled and repeated seek matched the first evaluation across
1,458 checks. The three A takes preserved full seal weight at all 33 distinct
M/B/P boundaries, counting each take separately. B has no such contacts.
The six source model hashes matched within each pair. A adds an F joint to
the exported face rig.

## What the numbers cover

The corner count includes all 28 parts and repeats shared vertices at each
triangle. The SDK froze frames 0, 21, 10, 5, 104 and 119 for A and 0, 24, 27,
5, 104 and 119 for B at 540 × 960. B uses frame 27 as a fallback. The
separate `--joint-peaks` check stays outside these totals.

The angular check uses visible pixel centres on the Face primitive, with
matching depth, UV coordinates and base-level normal-map samples. Both
variants had zero invalid directions. Stock Three exceeded 1° at 0.52% of
these samples and reached 6.25°. This CPU comparison measures the direction
used for shading. It cannot tell how noticeable the difference is in a
finished film, certify lip contact, establish GPU image parity or rank speed.
