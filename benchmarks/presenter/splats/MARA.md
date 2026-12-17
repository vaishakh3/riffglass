# A skin-only Gaussian study with Mara

This optional experiment binds samples of the fictional adult's estimated pigment to her existing animated face. It reads the baked identity and a measured five-second project. It runs entirely on the CPU without the original portrait, image inference, external avatars, research checkpoints, Blender or a browser.

To inspect the samples at three angles in an offline browser, [build the WebGL2 viewer](SKIN.md). You can toggle the clay surface, pigment and coverage map at the same pose.

From the repository root with the presenter's NumPy, SciPy and Pillow environment, point `take` at a Mara take with sibling `project/` and `timing.json`.

```sh
export PYTHONPATH=benchmarks/presenter
python3 -B -m unittest splats.test_mara
python3 -B -m splats.mara "$identity" "$take/project" --check --sheet skin.png > check.json
python3 -B -m splats.mara "$identity" "$take/project" --frame 21 --yaw 15 > open.json
```

`--frame` takes a displayed index 0–119 at 24 Hz or `rest` for the undeformed GLB. `--yaw` adds a world Y turn around the head pivot in degrees, up to ±15°. `--height` accepts 96–192, default 120. Each individual frame uses the [reference schema](README.md), including the opaque depth field, premultiplied linear CPU pixels and stable input IDs for the [WebGL pass](WEB.md). In the neutral case `frame` is JSON null.

## What moves

1. Verify the portrait manifest, the face and both atlas digests, and the take seal. Use the source camera in metres. Scale its two axes independently to preserve both edges when rounding the raster width.
2. On a fixed 120 px tall staggered grid, find the nearest triangle at each sample. Divide the raster barycentrics by vertex depth and renormalize before interpolating the 3D position and UV. Accept only nearest texels classified observed (255). Decode sRGB once. The coverage label allows some blended fallback in this pigment estimate.
3. Invert the local perspective derivative to get two tangent axes of 1.4 px standard deviation in the rest image. Reject lengths over 9 mm. Freeze their edge coefficients and barycentrics, then carry both with the deformed triangle. Use 0.15 mm thickness along its unit normal. This matches [triangle_transform](reference.py) including stretch and shear.
4. Evaluate the real GLB shape keys, lip joint and head motion with `validate_portrait.world`. Project the current covariance, sort by centre depth, and composite bounded fragments in stable order. A ray missing the mesh blocks all tails. On the skin a 1 mm receiver bias lets attached pigments survive depth equality. The projected depth plane can cross the receiving surface within a single footprint. The rejection counts describe individual fragments. A partly hidden ellipse may still contribute elsewhere.
5. Evaluate three states and two turns, then revisit four of the poses out of order. Compare exact digests of the means, covariances, depth and RGBA for repeat visits within the process. The separate binding digest covers triangle IDs, barycentrics, tangent coefficients, sampled texels and fixed colors. Compare the signed centre lip gap on the original film's up axis to `timing.json` independently of the source-view turn.

## Measured on “Maybe Bob prefers blue.”

Mara identity `ae54c1eb524a`, take `7c5f7b54d381`, 96 × 120. Two independent initializations agreed on binding `a66efc4d6556`. The 415 anchors span 393 triangles. All contributed at least one fragment on each probe. Four out-of-order replays matched exactly. The maximum horizontal or vertical error returning the rest anchors to the sampling grid was 1.43 × 10⁻¹⁴ px or less. This is a camera arithmetic check. It says nothing about likeness to the portrait.

| Sheet order | Signed gap (mm) | Blended fragments | Behind skin | Off surface |
| --- | ---: | ---: | ---: | ---: |
| Neutral GLB | — | 21,872 | 3,371 | 72 |
| First seal, frame 10 | −0.679 | 20,681 | 3,051 | 65 |
| Widest opening, frame 21 | 12.557 | 20,584 | 3,289 | 178 |
| Frame 21 with −15° | 12.557 | 19,105 | 3,173 | 374 |
| Frame 21 with +15° | 12.557 | 19,979 | 3,224 | 234 |

The negative value is overlap of the two projected lip landmarks on the film up axis. At 192 px height on the −15° pose, the first 32 anchors matched the scalar compositor with zero maximum absolute channel difference. A single shared-host Linux process used 0.67 CPU seconds to read and bind after imports, then 4.65 CPU seconds to evaluate nine probes and save the sheet. Imports took 12.27 CPU seconds in that run. Times varied widely under load.

The 3× nearest-neighbour sheet shows the opening and side turns, a sparse forehead, dark eye and mouth gaps, and weak cheek edges on the far side. The display background shows through missing coverage. This is an unlit test with a face-only depth receiver. It omits the eye globes, mouth lining, teeth, hair, wardrobe, specular response and scattering. Estimated albedo can retain source lighting. A useful next comparison would put the same samples over a complete depth-tested head and measure silhouette leaks and color shifts on oblique views.
