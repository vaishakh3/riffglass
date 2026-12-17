# WebGL2 splat comparison

This research pass checks the raster stage with synthetic data. It takes
`presenter.splats/1` projections from [fixture.py](fixture.py). Deformation,
camera projection, filtering and ellipse bounds remain on the CPU. The
renderer reads `camera`, `splats`, `rgba` and `meshDepth`. The test keeps
the reference pixels separate from those inputs. No external asset,
reconstruction model or runtime change is required.

## Reproduce

From the checkout root, use Node 22+, Playwright with Chromium, and Python
with NumPy. Set `RIFFGLASS_CHROME` to the Chromium executable. To run the
analytical check and the 64 × 64 comparison together, use

```sh
RIFFGLASS_SPLAT_PYTHON=python3 node --test benchmarks/presenter/splats/gl.test.mjs
```

Without a Python setting the browser tests only the small analytical case.
Without a browser setting only record packing and validation run. Chrome
uses SwiftShader, so these numbers describe software rendering. Each report
includes the browser version, shader precision, workload, target format,
allocation sizes, upload bytes, timings, errors and repeatability.

## Pass contract

```js
import { createSplatPass } from './gl.mjs';

const gl = canvas.getContext('webgl2', { antialias: false, depth: false });
const pass = createSplatPass(gl, { width: 64, height: 64, capacity: 6, precision: 'auto' });
try {
  const work = pass.render(frame);
  const { pixels, readbackMs } = pass.readback();
  console.log(pass.info, work, readbackMs, pixels.length);
} finally {
  pass.dispose();
}
```

Use a dedicated context. Each call replaces the previous picture. Dimensions
are fixed at creation and must match the CPU camera. To change the scale,
project again at the new resolution and regenerate the mesh depths so the
filter still describes one pixel. The experimental allocation limits are
4,194,304 pixels and 262,144 projected records. They bound memory requests,
and give no guarantee of usable performance at either limit.

Each instance contains 16 float32 values. A triangle strip spans the
half-open bounds. The fragment shader evaluates the inverse covariance
at the pixel centre in top-left coordinates, truncates at three standard
deviations and uses the two depth slopes to compare view-space Z against
a nearest-sampled R32F texture. The source raster uses positive metres
and `null` for empty pixels. Zero represents clear in the texture. An
opaque surface wins a tie. The output is a transparent, linear,
premultiplied RGBA layer with row zero at the top after readback.
Composite a matching linear opaque image with `rgb + (1 - a) * background`.

The order is descending centre depth with source ID ascending on exact
ties, sorted before float32 conversion. Crossing translucent ellipses can
still be ordered incorrectly at individual pixels. This test exercises
synthetic opaque depth strips. Glass, self-shadowing and live mesh
depth conversion remain untested. A hardware depth buffer needs linearization first.

`auto` prefers RGBA32F when float targets and float blending are supported,
then RGBA16F with float render targets, then RGBA8. Request a format
explicitly with `rgba32f`, `rgba16f` or `rgba8` to reject a downgrade.
`prepareMs` measures validation, sorting and staging. `submitMs` measures
host submission and error checks. `readbackMs` includes any GPU wait,
row reversal and normalization. None is isolated GPU execution time.
`quadPixels` sums rectangle areas before any discards. `reusedBytes`
counts reused instance, depth and colour allocations, including storage
that gets new data. Unchanged depth skips its upload even across seeks.
Byte counts exclude driver overhead, shader binaries and JavaScript objects.

## Measured synthetic case

One Chromium 159.0.8154.6 SwiftShader run on Linux selected RGBA32F for
`auto`. Six ellipses at 64 × 64 covered 5,851 to 6,001 candidate rectangle
pixels including overdraw. The CPU reference rejected 1,272 to 1,278
contributions per frame behind the opaque depth strips. Errors below span
all linear RGBA channels including clear pixels over frames 0, 12 and 1.
The last column reports median host milliseconds across five seeks on
one heavily shared CPU core. Scheduling delays dominated the timings.

| Target | Max absolute error | Mean absolute error | GL payload bytes | Prepare / submit / read ms |
| --- | ---: | ---: | ---: | ---: |
| RGBA32F | 4.49e-7 | 8.37e-9 | 82,304 | 0.5 / 52.9 / 161.5 |
| RGBA16F | 3.61e-4 | 7.13e-6 | 49,536 | 0.2 / 27.0 / 231.1 |
| RGBA8 | 5.51e-3 | 3.88e-4 | 33,152 | 0.3 / 14.7 / 145.2 |

The seek order was 0, 12, 1, 12, 0. Reversing the input record order on
both repeated frames produced bit-identical readback within each format.
Each target reused 16,768 bytes of CPU staging. The initial upload was
16,768 bytes. Later frames uploaded only 384 instance bytes because the
mesh depth stayed fixed. A separate 3 × 3 case checks depth replacement,
a rejected depth edit, exact ties and a completely empty draw.
These measurements cannot establish real-time performance or accuracy
on dense assets. Float32 depth and support comparisons can change sides
near a boundary. Inspect those cases before extending this experiment.
