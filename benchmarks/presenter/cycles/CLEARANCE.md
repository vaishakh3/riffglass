# Check mouth clearance

Run the check once per captured presenter shot. Use the binary written by
[sample.mjs](sample.mjs) for the performance under review. Only Python and
NumPy are needed. The check reads the captured positions, normals, skinning,
shape deltas and motion curves directly. It does not export an SDK scene or
invoke Blender.

```sh
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1
python3 -B benchmarks/presenter/cycles/check_clearance.py CAPTURE.bin
python3 -B -O benchmarks/presenter/cycles/test_clearance.py -v
```

## What a pass establishes

The tool checks the face exterior and mouth lining against each dental arch
and the tongue. It checks each pair of oral parts once because the same
oral mesh serves the native and subdivided paths. Both facial surfaces are
checked twice, once with the captured triangles and once with the Cycles
subdivision used by the shot. The lining shares a seam with the lip. These
two facial materials are never tested against each other.

Every compared pair must clear **0.01 mm** throughout each consecutive
interval of the captured motion grid, including authored subframe cues.
The printed counts are candidate triangle pairs after a swept bounding-box
test. The checker removes the common head and body motion after validating
the two rigs. It bounds residual neck motion using a cap around the captured
head quaternions and propagates vertex error radii through the convex
subdivision stencils. Each mesh also gets 0.0001 mm of numerical padding.

The optional lower-lip and tongue joints use separate sets of sine and
cosine terms on the same shape curves. For a pitch step `h` in radians,
radius `r` and linear change `d` of the point relative to the pivot,
`(h²r + 2|h|d)/8` bounds the deviation from linear interpolation. The
checker adds a reserve for quaternion interpolation and weight rounding.
It rejects tongue influence on either dental arch. A pass does not check
tongue self-contact or contact with an anatomical palate.

Projection bounds first cover groups of intervals. Within one interval
the same separating axis and direction must work at both endpoints, which
also separates every linear intermediate pose. If that fails, the checker
bisects up to 12 times. An unresolved pair reports triangle indices and the
original key interval, and exits with a failure. A conservative bound can
fail even if the surfaces do not intersect.

Each arch contains eight crowns and a gingival cuff. Root contact with the
cuff is intentional. The checker verifies winding, closure, target normals,
rigidity of each jaw target and mutual separation of the crowns. The printed
adjacent gaps are measured at rest. A common affine fit and residual bound
also constrain those gaps throughout the captured motion, keeping them
above 0.01 mm and below 0.5 mm.

These checks describe the captured meshes and their recorded interpolation.
They do not establish visibility, appearance, self-intersection within a
single shell, or safety of new control values. Check a fresh capture after
editing the performance.
