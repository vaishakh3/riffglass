# Can a three-picture review catch a one-frame light cue?

Run `node benchmarks/panel-inspection/run.mjs` on each revision with this fixture unchanged. It only writes to a temporary project. The reference selector is [169d725](https://github.com/vaishakh3/riffglass/commit/169d72589b1c11471a1680768c2d428ff7beb16c).

- Use a stationary matte box, camera and rectangular light. Vary only the light's strength. In a five-second shot at 20 fps, test every possible interior frame from 1 through 98. The strength is zero one frame before and after the peak. The two endpoints stay dark.
- Request three 96 × 64 pictures with the box as subject. Keep the first and last frames, a single camera and pose, zero subject travel and 16 thumbnail probes. The primary score counts how often the chosen middle picture captures the peak.
- Establish the expected time from the source clock. Independently render the peak and both adjacent frames as individual layout previews. Check that the peak changes at least 100 pixels, both neighbors match, and the unlabelled pixels of the selected picture equal the corresponding bright or dark reference.
- As negative controls, point the same panel away from the box at offsets 7, 17 and 92. Both neighbors and the peak must match. A tile tagged as visual change or any differing picture counts as a false positive.
- With only endpoints reserved, the previous 16 probes fall at `round(99 × i / 15)` for i from 0 through 15. Expect 14 of 98 hits and no false positives before changing selection. The target is 98 of 98 at the same budget, with no false positives.

These are phase offsets of one controlled shot. They measure temporal coverage of a single keyed pulse in layout previews. They do not measure arbitrary flash detection, final tracing quality or motion in a busy scene.
