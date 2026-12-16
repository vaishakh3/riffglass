# Outer hair silhouette

Does the dense hair reach the same outline against the backdrop in the source
and the reconstructed frontal view? This image comparison complements the
[fringe check](check_portrait_groom.py), which measures the traced hairline
at the forehead. It uses two rasters and no annotation, renderer, identity
cache or fitted camera data.

## Run

Use the neutral, zero-yaw [source view](PORTRAIT.md#inspect-the-fitted-camera)
for each fictional adult. Keep its original framing and inspect the inputs.
Use a level head with dark hair filling the upper arc against a plain light
backdrop. Check for clipped hair, occlusion or dark objects on the background.
The checker can catch some violations but cannot establish pose or provenance.

```sh
p=benchmarks/presenter
# Point root at a directory with one front/0000.png per identity.
root=../inspections
for id in mara simone nari; do
  python3 -B "$p/check_portrait_crown.py" "$p/portrait/fixtures/$id/$id.png" \
    "$root/$id/front/0000.png"
done
python3 -B -m unittest discover -s "$p" -p test_portrait_crown.py
```

Freeze the geometry, grooming and render settings before running the check.
Retain every report, including failures, with the exact stills. Each report
records both file hashes. An unresolved primary measurement exits with code
1 and carries no score. Invalid inputs exit with code 2. To test specificity,
repeat with each mismatched source and still as separate controls.

## Interpret a report

- Work in the oriented 4:5 frame, at least 320 pixels wide. Smooth sRGB luma
  with a Gaussian of standard deviation 0.0025 image widths. Estimate the
  background from the two outer 4% strips in the upper 41% of the image.
- Cast 161 rays at one-degree intervals from 50% width and 40% height.
  Zero points up. The extremes point 80° either side of vertical. There
  is no alignment step. On each ray, search inwards from 820/1120 to
  180/1120 image widths, stepping by 1/1120 of the width.
- Interpolate the first crossing below 65% of median background luma that
  persists for nine samples. This suppresses sparse wisps. Every ray must
  have a crossing inside the frame. Repeat at 55% and 75% to expose
  sensitivity to contrast. Keep the primary setting fixed.
- Subtract original radius from rendered radius, in original image pixels.
  Positive bias means the render extends farther out. The top covers ±30°.
  Left and right refer to the image. Mean and p95 absolute error weight
  all directions equally. Adjacent rays are correlated measurements.

## Optional Cycles finish

The outer edge is separate from the seven reserved landmarks and excluded
from the geometric fit. We used these three portraits to develop
`--settle-crown`, so their results are exploratory. Reserve new subjects
for an independent test.

For a matched pair, render once with `--portrait-hair`, then add
`--settle-crown` and use a different output folder. Keep all else fixed.
The finish works on the Cycles curves before calculating their flow
directions. It leaves the guide archive, meshes, new fringe strands, radii
and pigments alone.

The fitted display head and ears bound 91 supporting planes, spaced every
two degrees about the head's vertical cross-section. Move only free
controls more than 4 mm beyond that envelope, easing the movement up to
3.6 mm. Fade near the ears, rear and front. Keep each root, second control
and tip fixed. Pin the softened fringe and ease over 13 mm on either side. Apply
the existing bend and length limits. This check concerns control points.
It cannot exclude collisions between cubic strands or certify the groom
against every pose.

Framing, head size, lighting and hair volume all affect these distances.
They do not measure individual fibres, hidden geometry, identity recognition
or perceived realism. Use [a separate blinded review](panel/LIKENESS.md)
to assess how the portrait and speech look to viewers.
