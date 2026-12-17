# Correct a portrait trace

Open a local editor for an existing v1 trace, including an automatic draft.
Start with the bundled fictional Mara portrait to try it.

```sh
p=benchmarks/presenter
m=$p/portrait/fixtures/mara
python3 -B "$p/trace.py" "$m/mara.png" "$m/landmarks.json" ../mara-trace.html
```

Open `../mara-trace.html` in a current browser. The file embeds the oriented
portrait, its annotations and any review notes. It works offline. Treat this
file as privately as the portrait. Edits live in the tab until you choose
**Download JSON**. Closing or reloading the tab discards unsaved edits.

## Start from one still

For an existing v1 trace, skip to [Check the face](#check-the-face).
For an unmarked portrait, use the [presenter setup](../README.md#make-your-first-shot)
and the optional local MediaPipe Face Landmarker. Supply an opaque PNG, JPEG
or WebP of a fictional adult you have permission to animate. The detector
cannot establish age, consent or identity. Use one near-frontal face, level
open eyes, gently closed lips, soft light and clear brows. Leave space around
the hair and ears.

### Install once

The measured setup used Python 3.12 on x86-64 Linux with MediaPipe 0.10.35,
the CPU delegate and the original FP16 task. Use a project environment.
On Debian the wheel also needed `libGLESv2.so.2` from `libgles2`.
The optional model stays outside the checkout.

```sh
python3 -m pip install 'mediapipe==0.10.35'
model=../face_landmarker.task
curl -fL https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task -o "$model"
```

Before loading the task, [the adapter](../detect_portrait.py) checks the
3,758,596 bytes against SHA-256
`64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff`.
[Google’s inventory](https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker#models)
links the [model cards](https://huggingface.co/litert-community/MediaPipe-FaceLandmarker/tree/cfb66f449dc5cb9f8dada3d52174d4cdae1c9ef1).
The three cards identify Apache 2.0, as does the
[Python SDK](https://pypi.org/project/mediapipe/0.10.35/).
Review dependencies separately before distributing a build.
[Google’s privacy notice](https://developers.google.com/edge/mediapipe/solutions/privacy)
describes on-device image processing and usage metrics. Block network access
after installation if you require offline operation.

### Inspect before baking

```sh
p=benchmarks/presenter
m=$p/portrait/fixtures/mara
python3 -B "$p/detect_portrait.py" "$m/mara.png" ../mara-points.json \
  --model "$model" --id mara --focal-pixels 3900 --groom loose-knot
python3 -B "$p/trace.py" "$m/mara.png" ../mara-points.json ../mara-draft.html
```

To try this without the model, supply `"$m/points.json"` in the second command.
The default `landmarks.json` in each of the first three examples is a separate
hand trace. The decoder applies EXIF orientation and uses sRGB. Use the
[oriented lens prior](../PORTRAIT.md#prepare-another-portrait) for your camera.
Groom and identity are author choices. A fresh JSON destination is required.

The detector requests up to two faces and rejects anything except one detected
face. It keeps 2D positions from 478 predictions. The Riffglass template supplies
depth. Local luminance helps locate the lip seam, nostrils, nose wings and hair
boundary. The hairline uses 29 outward rays with a forehead prior on weak edges.
Dark shadows, hats, glasses, bangs or light hair can move it substantially.
Point confidence values encode fitting weights. They are heuristic. Eye and lip
contours need review even when the model returned all points. Ear and lobe
handles start hidden on the face outline with zero weight.

## Check the face

1. Open **Review notes** if present. Right and left always belong to the
   subject. Their right eye appears on the left of an upright frontal image.
2. Select a landmark from the menu or click its mark. Drag it, click its new
   location, or type X and Y in oriented pixel centers. The top-left pixel is
   `0, 0`. Check the eye corners, nose tip and mouth before fine detail.
3. Green circles guide fitting. Amber diamonds are held out for evaluation.
   Hide occluded points or choose zero confidence to exclude them. A cross
   marks an excluded point. Preserve an independent holdout set across fits.
4. Switch to **Contours** to adjust appearance regions. Select a path and
   vertex, then move it, insert a point after it, or delete it. Trace the
   hairline from image left to right, then follow the cheek, chin and opposite
   cheek clockwise. Both paths update the same outline. The two iris centers
   and other contour vertices are independent of fit and holdout landmarks.
5. Correct any message in the inspector. A passing geometry check covers
   structural constraints. Check the actual placement visually. Downloading
   preserves identity, source digest, draft provenance and styling. It never
   certifies a draft as reviewed.

| Action | Shortcut |
| --- | --- |
| Move the view | Drag empty space, or hold Space and drag |
| Zoom around the pointer | Mouse wheel |
| Zoom to selection / fit portrait | F / 0 |
| Hide or show overlays | H |
| Step through landmarks or vertices | [ / ] |
| Nudge on the focused portrait | Arrows for 1 px, Shift for 5 px, Alt for 0.1 px |
| Undo / redo | Ctrl or ⌘ Z / add Shift |

## Check a saved edit

Use the downloaded JSON with the **original** source image. To continue
editing, run `trace.py` again with the downloaded file and a new output path.
For a 3D check, follow the [portrait setup](../PORTRAIT.md) and run the fit
in a fresh directory. Substitute the actual download path on your machine.

```sh
python3 -B "$p/reconstruct.py" "$m/mara.png" "$HOME/Downloads/mara-landmarks.json" ../mara-edited --review
```

## Test the editor

With Playwright and Chromium installed, run the browser check on the
unmodified Mara HTML generated above. Set `RIFFGLASS_CHROME` to an alternate
Chromium executable if needed.

```sh
node "$p/portrait/check-trace.mjs" ../mara-trace.html
```

The smoke test opens a single offline page, rejects unexpected requests and
checks original, edited and restored downloads. Embedded script and style
blocks use SHA-256 hashes in the content security policy. Update those hashes
after changing the corresponding block, including its leading and trailing
newlines. The JSON payload is inert and must escape literal `<` as `\u003c`.

## Compare the four portraits

```sh
p=benchmarks/presenter
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1
python3 -B "$p/check_detector.py" --saved "$p/portrait/fixtures" > ../saved.json
python3 -B "$p/check_detector.py" --model "$model" > ../local.json
```

Use `--case dev` for a single face. The first command uses the saved drafts
without model inference. The second reruns the detector. Keep the same
dependency versions for close comparisons. A rejection leaves the detector
errors in the report and returns a nonzero status. Other input errors stop
evaluation.

Mara, Nari and Simone were development examples. For [Dev](fixtures/dev/),
the code, 29 hand marks and camera prior were frozen before the first run.
All four use a 3,900 px lens prior. No hand marks enter a solve. The evaluator
opens those files after fitting, and uses manual pupil separation as the
denominator. `draftFit` measures mean Euclidean error in the 18 observed fit
positions before optimization. `projectedHeld` measures the fitted neutral
mesh at seven reserved locations against the hand observations. These locations
include iris *proxies* between eyelid anchors. The detector's own held points
share a predictor with the fit points, so a fit report alone cannot establish
accuracy. The separate lip pigment crossing is a boundary estimate and can
differ from its geometry proxy.


[First run](../../../docs/benchmarks/portrait/detection-before.json) ·
[After the lining repair](../../../docs/benchmarks/portrait/detection.json)

| Portrait | Draft, 18 fit points (px) | Draft, 7 reserved points (px) | Fitted mesh, 7 reserved points (px) | Fitted error / pupil spacing |
| --- | ---: | ---: | ---: | ---: |
| Mara | 3.40 | 4.00 | 7.89 | 2.91% |
| Nari | 3.88 | 2.48 | 8.42 | 3.38% |
| Simone | 4.31 | 3.93 | 8.25 | 2.72% |
| Dev | 6.20 | 8.37 | 10.25 | 3.71% |

All four mesh projections were farther from the hand marks than the
corresponding 2D estimates. The upper lip dominated the first three
projection errors, while Dev’s worst error was the left nostril rim. The fitter
uses anatomical proxies for the lip edges. In Simone’s case the lower
lip pigment crossing and geometry proxy differ by 23.8 px vertically.
Fixing the [interior mouth deformation](../PORTRAIT.md#catch-folds-inside-the-mouth)
made Dev usable without changing the detector or the three other subjects'
projected landmark scores. This is a small, controlled study. The numbers
measure source-view agreement and give no independent depth or realism score.

On the shared Linux CPU, fresh inference plus draft generation took
2.79 CPU seconds on the first case including initialization and
0.27–0.60 seconds per subsequent case. Fitting and checks took 4.07–7.41
CPU seconds per case in that run. These exclude appearance transfer, rig
export and rendering. Fresh and saved runs produced byte-identical score
files. Running detection on the same inputs with a different model, SDK
or CPU backend may change the drafts and dependent identity hashes.
