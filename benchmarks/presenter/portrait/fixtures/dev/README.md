# Dev

[Original portrait](dev.png) · [Manual observations](observations.json) · [Automatic draft](points.json) · [First-run protocol](protocol.txt)

Dev is a fictional, clothed adult created with OpenAI image generation on
17 December 2026 for this fourth-portrait test. The brief described a
38-year-old South Asian man in a forest green sweater, with dark swept-back
hair tied low, a neutral expression and even studio light. The generator
supplied one 1122 × 1402 still. It supplied no geometry, motion, depth,
lens calibration or auxiliary views. The 85 mm lens and 1.15 m distance
in the brief were artistic direction. The 3,900 px focal length is a prior.

The original observation coordinates and [detector](../../../detect_portrait.py)
were fixed before running inference. The 29 manual marks live in oriented
source pixel centres. Subject right is image left. The four ear and lobe
handles are excluded from measurement. `observations.json` is evaluation
data with no contour or confidence inputs. Only `points.json` goes into
the fitter.

The initial fit failed. Four internal mouth triangles compressed below
a quarter of their original projected area during the open vowel. See the
[comparison and first run](../../TRACE.md#compare-the-four-portraits).
The first-run detector test is independent of the three development portraits.
Subsequent fitter changes used this failure. Treat Dev as a regression case
for those changes.
