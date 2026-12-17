# Inspect Mara’s pigment in WebGL2

Build a single local page from a [Mara study](MARA.md) identity and its
matching five-second take. It shows the fitted moving facial surface.
It deliberately omits hair, eye globes, teeth, body and source photography.

From the checkout root, set `identity` to the baked folder and `take` to
the directory containing `project/` and `timing.json`. Use the presenter
Python environment with NumPy, SciPy and Pillow.

```sh
PYTHONPATH=benchmarks/presenter python3 -B -m splats.skin_view \
  "$identity" "$take/project" mara.html --oracle mara-reference.gz
```

Open the new HTML file locally in a browser with WebGL2 and gzip
`DecompressionStream`. The page makes no network requests. It contains
derived face depths, pigment samples and motion. Treat it as a copy of the
actor data. Keep the optional reference file separate. It holds the CPU
result for quantitative comparison and is never loaded by the viewer.

## Controls

- Move the slider between stored poses. Rest is the original undeformed
  mesh. The default set adds frames 0, 30, 60, 90 and 119 plus the first
  confirmed lip seal and widest opening. `--frames 10 21` selects a smaller
  set. At most 12 distinct displayed indices can be included in addition
  to rest. The viewer skips directly between these samples.
- Select a turn to see the same pose with an extra −15°, 0° or +15° around
  the head pivot. These are independent 3D projections.
- **Clay** shades the visible mesh from the depth field. **Attached**
  composites the premultiplied pigment over that opaque base in linear
  light before the same illustrative shading. **Coverage** shows alpha
  on the visible surface, with brighter amber indicating denser coverage.
- **Coverage** as a percentage counts mesh pixels with alpha ≥ 0.5.
  **Leaks** counts pixels with nonzero pigment off the face, shown in pink.
  **Lip gap** is signed along the original film axis. A negative value
  indicates overlap of the two probe landmarks in that projection.

The Python generator runs the actual rig, transports bound pigment,
projects the ellipses and rasterizes the nearest mesh depth once per
sample. Each seek draws the stored records afresh in the [WebGL2
pass](WEB.md). It uses the same 1 mm receiver bias as the CPU. A depth
gradient supplies approximate normals for display. The comparison measures
the linear premultiplied pigment before display shading. There is no dynamic
reconstruction, browser rig evaluation or continuous yaw interpolation.

## Verify

With Node 22+, Playwright and `RIFFGLASS_CHROME` pointing to Chromium, run

```sh
RIFFGLASS_SKIN_VIEW=mara.html RIFFGLASS_SKIN_ORACLE=mara-reference.gz \
  node --test benchmarks/presenter/splats/skin.test.mjs
```

The test checks the packed data digest against the separate reference,
then opens the local page offline with SwiftShader. It compares every
RGBA32F readback against the CPU result rounded once to float32, rejects
off-face fragments, revisits three poses bitwise and changes the visible
controls. The diagnostic reports mean and maximum channel error over all
pixels including transparent background, plus the number of channel errors
over 0.0001. Host readback time includes synchronization and CPU copying.
The test skips without all three environment variables.

## Local result for “Maybe Bob prefers blue.”

On Chromium 159.0.8154.6 with SwiftShader, the 96 × 120 pass used Mara
binding `a66efc4d6556` and take `7c5f7b54d381`. All 24 combinations of
eight sampled poses and three turns were checked. Three out-of-order
revisits returned identical RGBA32F bits. There were zero off-face leaks.
Of 89,508 visible face pixels across these views, 47,540 reached half
opacity. This measures the density of the pigment pass.
The clay remains conspicuous on the scalp, ears, eyes and inside the mouth.

| Pose | Yaw | Mesh pixels | Alpha ≥ 0.5 | Maximum linear channel error |
| --- | ---: | ---: | ---: | ---: |
| Rest | 0° | 3,640 | 56.6% | 1.79e−7 |
| First seal, frame 10 | 0° | 3,641 | 56.6% | 1.55e−6 |
| Open, frame 21 | −15° | 3,865 | 49.5% | 1.25e−6 |
| Open, frame 21 | 0° | 3,724 | 55.4% | 1.37e−6 |
| Open, frame 21 | +15° | 3,757 | 53.3% | 1.67e−6 |

The aggregate mean absolute channel error was 1.83e−8. Six of 1,105,920
channels differed by more than 0.0001. A separate float32 rounding probe
predicted both outliers. At frame 0 with −15° yaw, the three-standard-
deviation cutoff changed sides at pixel (33, 73). At frame 30 with 0° yaw,
a 1.2e−8 m depth margin at (36, 76) rounded to a tie. The latter produced
the largest observed error, 0.0031221. Retaining the opaque-depth tie rule
prevents background pigment from winning a tie. The test limits maximum
and sparse errors separately from the mean. The thresholds cover this
specific low-resolution study and need rechecking on other assets.

The compressed input was 1,896,913 bytes. Each pose uploaded 72,640 bytes
for 415 instance records and its depth raster. The pass reused 256,960
bytes of GL payload. These sizes exclude driver overhead and JS objects.
One shared-core Linux run used 9.7 CPU seconds to import, bind, project
and pack the samples with the CPU reference. The browser check including
startup and two screenshots used 42.5 CPU seconds. This provides no
estimate of live frame rate on a hardware GPU.
