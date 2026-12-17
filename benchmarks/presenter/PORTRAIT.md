# Bake once, direct another line

[Reference and tracing](portrait/fixtures/mara/) · [First script](lines/mara-a.rg) · [Second script](lines/mara-b.rg) · [Validation](validate_portrait.py)

This experimental workflow fits one **annotated** near-frontal portrait to
the [adult head template](source/). A single fit creates a reusable
three-dimensional head, articulated mouth and eyes, moving brows, hair guides,
neck and sweater. Change the line, camera or acting without supplying a portrait
again. The output is still recognizably synthetic.

[Build and check both takes with one command](PAIR.md) or run the stages below separately.

## Two speaking takes

Run the [presenter setup](README.md#make-your-first-shot) first. Use a fresh
output directory. On Linux, setting `OPENBLAS_NUM_THREADS=1` avoids thread
contention during fitting.

```sh
export OPENBLAS_NUM_THREADS=1
p=benchmarks/presenter
ref=$p/portrait/fixtures/mara
m=../mara-study
python3 -B "$p/reconstruct.py" "$ref/mara.png" "$ref/landmarks.json" "$m/identity" --review
for take in a b; do
  python3 -B "$p/read.py" "$p/lines/mara-$take.rg" "$m/$take" --identity "$m/identity" --no-player
done
python3 -B "$p/validate_portrait.py" "$m/a/project" "$m/b/project" --identity "$m/identity"
```

Omit `--no-player` to build each local WebGL player as well. Check a new
script and all cached playback files with `read.py SCRIPT --identity DIR --check`.
Use `--speech` for a [prepared aligned recording](NARRATION.md) with matching
words. Without it the example synthesizes a stock Flite voice locally.

```rg
use "presenter.rg"

const Shot = Reading(
    Presenter.Portrait("mara"), "Maybe Bob prefers blue.",
    camera = Framing.Handheld(), delivery = Delivery.Candid()
)
```

`Presenter.Portrait` takes a stable ID, never a file path. The constrained
[Reading schema](lines/presenter.rg) and compiler bind it to `--identity`.
The generated project uses the existing Mira target and adult rig. Its identity
field in `performance.json` distinguishes this fitted performer from stock
Mira. The second example changes the text to “We were really early.”

For softer side lighting, add `--native-fill` to `read.py` for both takes.
The native window covers more of the courtyard and a lower reflector returns
light to the shadow cheek. The player and native movie use the same three
panels in `main.rg`. This changes the frame cache key and records
`nativeFill` in `performance.json`. Reuse the same identity. Cycles has its
own lighting controls.

Use `--native-shade` to test that fill with local shading. The broad
reflector brightens the teeth and the whites of the eyes because the native
preview misses part of the shadow from the lips and lids. The shot applies
a fixed tint to each globe and each dental arch, including the gums. It also
softens reflections across the eye rig, including the lash and glint geometry.
The tongue, speech, motion and six cached GLBs stay unchanged. Look for
`nativeFillShade` and `nativeFill` in `performance.json`. This approximation
does not track the lid or lip aperture. Exported scene materials inherit it.
Cycles uses its own cornea and enamel shaders.

To render each native 432 × 768 movie at 24 fps and check the decoded delivery
against its own speech and pose timing, continue at the checkout root.

```sh
for take in a b; do
  node --expose-gc --max-old-space-size=1680 "$p/web/render-proxy.mjs" \
    "$m/$take/project" "$m/$take-native" --cache "$m/frames" --posters 0,5,10,21,24,54,119
  node --expose-gc --max-old-space-size=1680 "$p/web/render-proxy.mjs" \
    --verify "$m/$take-native" "$m/$take/project"
  python3 -B "$p/filmcheck.py" "$m/$take-native" "$m/$take-review" --tracks "$m/$take/timing.json"
done
```

Each delivery includes `build/native.mp4` and a lossless `build/native.wav`.
The frame cache key includes the rendered project fingerprint and quality.
For a high-quality offline render use the [Cycles instructions](cycles/).

### Apartment preview

Use a separate scene mesh to frame the actor in the browser or the native
renderer. Both scripts below use the same baked portrait. The window, chair,
leaves, wall and floor stay fixed in world space as the camera moves.

```sh
python3 -B "$p/pair.py" ../mara-set --identity "$m/identity" --native-shade --native-room --site ../window-seat
# Or build one editable reading with an existing identity.
python3 -B "$p/read.py" "$p/lines/mara-a.rg" ../take-at-home \
  --identity "$m/identity" --native-room --native-shade
```

`--native-room` implies the native window. Its 6,122 extra triangles and
256 × 352 wall lighting map are stored in `seat.glb`. The map bakes fixed
daylight and leaf shadows. It cannot respond to a moving light. The seated
actor does not cast a dynamic shadow onto the wall. For relighting or an
offline camera view, leave off this flag and build the [Cycles set](cycles/).

The six meshes in `performance.json` identify the performer. A separate
`nativeRoom` record binds the seventh mesh by size and SHA-256. Staging a
new room invalidates the shot without changing the reconstructed face.
The portrait checker compares the room's indexed geometry to the SDK
capture and checks for accidental motion during seeks.

## Prepare another portrait

Use a rights-cleared image of a fictional adult in neutral pose with both
eyes and the mouth visible. Begin with closed lips, no glasses and diffuse
lighting. The single-view prototype assumes a similar hair arrangement,
exposed ears and a near-level camera. The hidden head and teeth come from
the rig. [Draft the points locally](portrait/TRACE.md#start-from-one-still) or
[edit an existing trace](portrait/TRACE.md). For manual annotation, follow
these steps.

1. Supply one opaque PNG, JPEG or WebP, up to 8 MP, 6,000 pixels on either axis
   and 32 MiB. Images with an embedded RGB profile are converted to sRGB.
   Otherwise the loader assumes sRGB. Draw on the EXIF-oriented image.
2. Copy the [manual template](portrait/fixtures/mara/landmarks.json), replace
   the image width, height and SHA-256 of the original bytes. Choose a lowercase
   ASCII ID of 1–32 characters beginning with a letter. Digits and hyphens can
   follow. Enter a lens prior in pixels. For example, multiply the focal length
   by the raster width and divide by the width of the sensor crop in the same units.
3. Trace the 29 [anchor groups](portrait/fit.py) in oriented pixel centres, origin
   at the upper left. Right and left mean the subject's own sides. Reserve
   evaluation landmarks before fitting. Mark uncertain points with lower
   confidence and occluded points with `visible: false`. The two inner and outer
   eye corners, both lip corners, nasal tip and central seam must be visible.
4. Draw the hairline from image left to right, followed clockwise by the cheeks,
   chin and jaw. The outline starts with that exact hairline. Trace closed
   brow, eye and nostril boundaries in image order. Add the lip boundary,
   seam and two iris centres. The centres must be at least 80 pixels apart.
   Keep the original and annotated data together for any future rebake.

## What the fitter measures

The first solve uses the four canthi for weak-perspective initialization and
then fits perspective scale, translation, Euler rotation and a regularized
focal length. A robust second solve adds bounded regional changes and a
scanline contour objective. Confidence scales landmark residuals. Alternating
horizontal probes and reserved landmarks stay outside that objective.
A late silhouette pass fits `jawContourShift` and `cheekContourWidth` to
the original training scanlines, keeping the camera and mouth fixed.
The depth prior comes from the existing hand-shaped adult template. No
recognition model or external face-model weights are loaded.

`fit.json` reports the camera-only and fitted results separately. NME is mean
Euclidean landmark distance divided by observed pupil spacing. The two iris
proxies here use eyelid anchors. They are distinct from optical gaze.
The geometry check compares signed projected triangle areas with each
original pose and requires a stationary neck seam. It cannot detect every
self-intersection. The skin maintains its original index correspondence and
the eight face channels retain the existing shape budget.

### Catch folds inside the mouth

Each lining triangle has a corresponding triangle on the stock head. Take
their edge cross products `F` (fitted) and `D` (donor) at the same pose.
The signed area projected onto the donor normal, relative to that donor,
is `dot(D,F) / dot(D,D)`. A negative ratio signals a reversal. An upper
bound constrains the projection only. It cannot rule out all distortion
or intersections.

Along a straight blend from neutral to one shape, the two normals are
quadratic in the weight. The lower and upper tests become polynomials
of degree at most four after multiplying by the squared donor normal.
The fitter bounds their Bernstein coefficients over the entire blend.
It bisects unresolved intervals with de Casteljau subdivision. An
unresolved, invalid or nonfinite result fails the check.

For unsafe intermediate motion or compressed endpoints, restore a fraction
of each affected triangle's neutral donor edge spacing around its fitted
centre. Average the proposals at shared vertices. Cap the displacement at
0.35 mm per vertex. Every absolute pose gets the same correction. Lip rings,
landmarks, exposed skin, attachments and neck remain fixed. Each candidate
must clear the stricter interval (0.30, 3) over all 796 lining triangles.
The original whole-head gate still checks every endpoint against (0.25, 3)
and rejects folds. The interval check covers the pose basis supplied to
the fitter. Supplying only neutral geometry omits the expression checks.

The four [automatic fits](portrait/TRACE.md#compare-the-four-portraits) and
three manual fits exposed different failures. At 88% open, Nari's manual
fit had a ratio of −0.297 even though every endpoint passed. Simone’s
automatic fit reached 3.52 near that same weight. Dev’s widest vowel
compressed four triangles, reaching 0.105 in one. Relaxing nose length
helped Dev at full opening but left a partial vowel at 0.195, and missed
Nari’s fold. The local edge correction handled all three without moving
the outside of the face.

| Fit | Moved interior vertices | Largest shift in mm | Least ratio at a full pose or neutral, whole head |
| --- | ---: | ---: | ---: |
| Mara, automatic | 0 | 0 | 0.640 |
| Mara, manual | 0 | 0 | 0.611 |
| Nari, automatic | 6 | 0.055 | 0.470 |
| Nari, manual | 9 | 0.172 | 0.437 |
| Simone, automatic | 3 | 0.038 | 0.622 |
| Simone, manual | 3 | 0.033 | 0.647 |
| Dev, automatic | 12 | 0.174 | 0.434 |

Baking Nari or Simone with this change gives a new identity hash. Retain
the original actor folder to replay older studies. Use the updated fitter
to produce a new pair before comparing its two readings. Both original
Mara fits retained identical head positions.

### Fit the upper ear rim

Run the same reconstruction in a new folder with `--fit-helix --review`
for a frontal portrait with both ears exposed. The [solver](portrait/helix.py)
checks each side independently. The flank and lobe must be visible fit
points with confidence of at least 0.4. Automatic drafts currently skip
this step. Inspect `helixFit` in `fit.json` for the lift or skip reason.
An applied fit also enters `identity.json`.

Four vertical scans one projected millimetre apart locate a sustained
transition to a warm rim. The median gap above the mesh drives a lift of
at most 3.8 mm. It tapers to zero within 11 mm of the donor crest. All
eight absolute poses share the neutral correction. Local triangle area and
orientation limit each step. The [tests](test_helix.py) check stationary ear
anchors, scalp samples, neck and the crest angle at 0° and ±15° yaw.

The solver reads four intervening columns per ear only after choosing
the lift. Erasing them leaves the geometry unchanged. These are mean
absolute vertical gaps in original pixels on the intervening columns.
Subject right appears on image left.

| Development portrait | Right lift (mm) | Right before → after (px) | Left lift (mm) | Left before → after (px) |
| --- | ---: | ---: | ---: | ---: |
| Mara | 3.80 | 20.31 → 4.64 | 3.80 | 28.27 → 12.53 |
| Nari | 3.32 | 14.36 → 1.11 | 3.80 | 25.53 → 9.67 |
| Simone | 1.75 | 9.00 → 2.49 | 3.37 | 16.04 → 3.70 |

The comparison shares the fit's colour heuristic. It measures the projected
mesh. Inspect the rendered silhouette separately as smoothing or hair may
change it. This experiment can only raise a crest. It can miss dark or
low-contrast rims and mistake jewellery or a warm background for skin.

### Experimental nose fit

For a paired comparison, run the same `reconstruct.py` command in a new
folder with `--alar-fit --review`. Compare the wireframe and untextured
front and side views before rebuilding the speaking takes. The [local
solve](portrait/alar.py) adjusts the spacing of the openings independently
of the outer wings. It uses the tip, both wings and both nostril centres.
All five must be visible fit points with confidence of at least 0.5.
The fitter leaves the hand-traced nostril polygons out of this solve.

The camera, depth, mouth, eye rings and neck seam stay fixed. The same
offset of at most 2 mm moves each vertex in neutral and all eight absolute
poses. The step shrinks if a local triangle would turn too far or change
area excessively in any pose. Check `alarFit` in `fit.json` for the six
coefficients in mm and peak shift, or the reason for skipping. An applied
fit also enters `identity.json`. Omit the flag for the original bake.

The [paired tests](test_alar_fit.py) compare seven reserved landmarks
and the visible inner lining against each traced opening. These are
development examples. The hand trace follows the dark region in the
image and can differ from the anatomical opening under another light.
The projected lining still extends too low toward the outer margins.

| Portrait | Mean held error in px, original → fitted | Lining IoU, subject right | Lining IoU, subject left |
| --- | ---: | ---: | ---: |
| Mara | 6.951 → 6.711 | 0.395 → 0.424 | 0.320 → 0.340 |
| Nari | 7.279 → 6.755 | 0.321 → 0.374 | 0.286 → 0.291 |
| Simone | 7.317 → 6.641 | 0.386 → 0.397 | 0.429 → 0.447 |

### Check the lip contour

A final, local solve holds the camera and broad fit fixed. It aligns the mouth
horizontally and adjusts Cupid’s bow width and the exposed lip heights.
A separate `mouthLift` refinement aligns the seam and both bow peaks with a
confidence-weighted common shift of at most 0.6 mm. All poses share these
five offsets. When both bow peaks are visible
fit points, three more controls tilt, indent and taper the dry upper roll.
The peak-to-centre height ratio of 1.29 is a weak prior from a
[selected cohort](https://doi.org/10.1007/s00266-024-04299-1). A fitted
`upperLip` point disables the central dip prior.
The inner three contact rings move together with the lining. Bake a new
identity to use these adjustments. Existing caches retain their geometry.

The stock fixtures reserve both central lip marks. Their upper roll uses
the observed bow peaks relative to the central seam. The lower roll targets
1.25 times the upper midline height, subject to a displacement limit.
This is a rough adult prior based on [two measured age groups](https://doi.org/10.1590/1807-3107bor-2024.vol38.0105)
and [another adult cohort](https://doi.org/10.1097/GOX.0000000000004942).
Individual proportions vary. Marking a visible lower lip as a fit point on a
new portrait replaces that estimate and changes the evaluation split.

Inspect `fit.json` under `vermilion`. The evaluator compares the hand trace
with the projected neutral skin where the authored lip pigment weight
crosses 0.5. That contour approximates the material region before painting
or lighting. The fit never reads this trace. The texture stage uses it as
a mask. The `broad` and `fitted` entries compare the same camera with the
local lip controls off and on. Each entry includes mean and 95th percentile
symmetric nearest distances in source pixels using 2,048 equal arc-length
samples per closed curve, and raster intersection over union (`iou`) on a
shared grid. See `atLimit` for saturated controls and `lowerSource` for
the lower lip measurement or fallback.

The separate `lipSeam` check records the mean and 95th percentile vertical
error along 256 columns of the closed seam. A positive `biasDownPx` means
the projection lies lower in the photo. `centredMeanAbsPx` removes that
common vertical bias to distinguish a misplaced mouth from an error in its
shape. The traced seam stays out of the solve. Its central landmark is
part of the fit.

### Fit a closed seam from the source pixels

For a controlled frontal portrait with a closed mouth, try a separate bake.

```sh
python3 -B "$p/reconstruct.py" "$ref/mara.png" "$ref/landmarks.json" "$m/seam" --fit-seam
```

`fit.json` records the decision in `seamFit`. At 33 positions across the
central 16 mm of the lips, compare the depth-tested lip contact with dark
troughs in the photograph. Weak contrast falls back to the central `seam`
fit mark. An unreliable mark, a large or inconsistent displacement, or
missing surface coverage skips the update. The same correction reaches all
poses, with a local area and normal check. The total `mouthLift` stays
within ±0.6 mm. The camera and all other controls stay fixed.

Keep the three measurements separate. The stock portraits reserve both
`upperLip` and `lowerLip` points. `fitted.landmarks` still scores vertices
363 and 493. `lipCrossings` compares the projected half-pigment boundaries
against the same marks. `lipSeam` scores the visible contact curve. Neither
held landmarks nor hand-traced lip curves enter the solve. The source
pixels and central fit mark are shared with the evaluation image.

On Mara, Simone and Nari the mean absolute seam error fell from 2.53,
7.40 and 2.68 px to 1.58, 6.17 and 1.79 px. Mean training landmark error
rose by 0.06–0.09 px. These neutral-view checks leave speech and appearance
to be judged separately.

### Transfer appearance

The [paint step](portrait/texture.py) rasterizes the fitted skin both in the
source camera and UV space. Depth and facing reject hidden samples. Separate
masks protect the eyes, nostrils, brows, mouth seam and background. Local
illumination estimates reduce broad shadows and highlights. This is a pigment
estimate under an assumed skin swatch. It cannot recover true albedo from
one photo. A source-specific brow fit generates individual moving fibres.
The hair, iris pattern, cloth, oral anatomy and unobserved skin come from
procedural priors.

The [regional pass](portrait/surface.py) measures broad swatches on each
lip, beside each mouth corner and above and below each eye. It binds pigment to the moving rings, leaves the
closed seam out of the samples and protects a margin around each eye.
`regional-film/v3` estimates separate diffuse targets for the upper and
lower rolls under the studio softbox. It measures the already projected UV
colour before applying the correction in linear light. A manual skin swatch
disables the automatic dye. Inspect the two lip medians, dry base, targets
and gains under `tissue.patches`. Each `arch` measurement adjusts only the
skin beneath its brow. The `corner` measurements can darken the outer
commissures while leaving the inner lip rings untouched. The `lid` entries
record a second bounded correction where the blended lower lid has
enough samples away from the wet margin. Missing measurements fall
back to the base pigment.
Only directly observed areas contribute to the estimated fine normal
detail. The inferred relief is limited to ±20 micrometres. Coverage
tracks visibility separately from the material estimate. Inspect
`transfer.json` under `tissue` and `periphery` before approving a bake.
Use `--stock-pigment` on `reconstruct.py` for a control.

### Measure the dry upper lip

On a neutral, closed-mouth portrait in soft frontal light, try a separate
`--upper-lip` bake. Keep the default regional pass enabled. The dry-band
median from each side supplies one bounded linear RGB gain for the raised
upper roll. Each channel can darken by at most 36% in linear light. The
gain tapers before the skin boundary, both corners and the contact lining.
It leaves the lower lip, roughness, normals, geometry and articulation alone.
No pixel pattern or line is copied onto the lips.

Check `tissue.upperVermilion` in `transfer.json`. A weak seam mark, clipped
or inconsistent samples, a flagged skin estimate or a manual swatch keeps
the prior material. A changed map gets its own identity digest. Keep both
caches for comparison.

```sh
python3 -B "$p/reconstruct.py" "$ref/mara.png" "$ref/landmarks.json" "$m/roll" --upper-lip
# Render both identities as neutral source views under --portrait-light front.
python3 -B "$p/check_upper_lip.py" "$ref/mara.png" "$ref/landmarks.json" \
    "$m/front" "$m/roll-front"
```

Pass two Cycles inspection folders with `render.json`, `0000.png` and the frame receipt.
The checker compares each band's median sRGB against the same source,
reporting dry lip, rim and adjacent skin separately. The dry band calibrates
the gain. These are in-sample colour errors under one light. Inspect side
lighting and speech separately. A slope or seam alignment error needs a
geometry correction.

### Test the lower lip colour

Use `--lower-lip` on its own or alongside `--upper-lip`. Both require
regional pigment. This pass looks for a consistent change in the ratio
of green to blue below the closed lip. It samples 37 columns across
the central 18 mm. At least ten columns on each side must agree.
A weak seam, clipped light, deep shadow, inconsistent slopes or poor
registration can leave the atlas unchanged.

The fitted rings define the dry strip. Move the colour boundary by at
most 1.2 mm within that strip and leave the geometry, teeth, contact
and all expression deltas fixed. Preserve linear luminance before 8-bit
rounding. Inspect `tissue.lowerVermilion` in `transfer.json` for the
measured edge offset, applied shift and changed texels or a skip reason.
`lipCrossings` in `fit.json` always describes the original projected
ring locations, independently of the colour adjustment.

In an atlas study on the three manual fits, a first version overshot
Nari’s rim. Limiting the adjustment to half the remaining log colour
difference gave the following results. Each row compares the same
visible strip with pixels used to estimate the colour. It includes
unchanged samples. The error is mean absolute log(G/B) difference.

| Portrait | Shift in mm | Projected pixels | Error before → after |
| --- | ---: | ---: | ---: |
| Mara | 0.742 | 1,167 | 0.0542 → 0.0409 |
| Nari | 0.715 | 1,043 | 0.0226 → 0.0192 |
| Simone | skipped | 1,682 | 0.0644 → 0.0644 |

The hand trace served as a separate check. All 708 altered projected
samples fell inside it for Mara. For Nari, 27 of 490 fell below the
trace. Inspect the edge in a lit neutral view and in motion before
choosing this material. This option stays off by default.

### Calibrate materials

Under even, neutral frontal light, [eight skin patches](portrait/swatches.py)
provide a common exposure and colour anchor for face, ears and throat.
The calibration uses the response of the stock skin under the `front`
setup described below. Speculars, shadows, heavy makeup and colour casts
can bias that estimate. Inspect the reported medians, patch positions and
spread in `transfer.json`. The `review` flag highlights weak support or a
wide spread. At least five of the eight patches must be usable.

To adjust the result add `"skinExposureEV": -0.25` to the top level of the
annotation before baking. A one-stop increase doubles the estimated linear
skin reflectance, up to the display gamut. Range is −2 to +2. For direct
control of the procedural base, use `"skin": "#af7154"` instead. Local
pigment still transfers. Choose `"teal"`, `"forest"` or `"slate"` for `sweater`
to change the default mulberry knit. Omitting `crew` keeps the original high roll neck.
Set `"crew": {}` for a ribbed crew neck, or `"crew": {"rise": 1, "band": 0.5}`
to raise the shoulders and tighten the centre band. Each control accepts 0 to 1.
Add `"neckSpreadMm": 4` inside `crew` for a broader neck. Values from 0 to 6
set the approximate extra width on **each** side in millimetres. The offset
tapers into the jaw and shoulders. This is manual art direction on the
assembled body. It changes the face and outfit GLBs together after fitting,
so the pre-rig neutral hash stays the same and the baked asset hash changes.
The default of zero preserves the existing fit.

The `groom` setting defaults to `"knot"`. Alongside `"coil"`, three styles
are available for a measured hairline. `"loose-knot"`, `"textured"` and
`"ponytail"` [fit the root line](portrait/groom.py)
to the trace in the estimated camera. See [Simone](portrait/fixtures/simone/)
and [Nari](portrait/fixtures/nari/) for complete examples. To repeat the
paired study, use the corresponding reference directory and PNG in the bake,
then change `Presenter.Portrait("mara")` in both scripts to the new ID.
Keep `presenter.rg` beside the scripts. The actual curl pattern and the bun
or tail behind the head are generated, including in regions the picture
cannot show.

For those three traced styles, try `reconstruct.py --native-roots` in a fresh
identity folder. This experiment mixes the fitted skin colour into the first
32 rows of the 512-row hair atlas in linear light. Dark fibres cover the
skin sooner. The shared texture also affects roots behind the head and the
backing visible between Cycles strands. For a loose knot, the exported
ribbons retain every third long temple loop to reduce the halo at phone
resolution. Neither change depends on the camera, frame or script.
Compare `hair.glb` and the identity digest against a bake without the flag.
The neutral face and `guides.npz` should match. The original Cycles guide
curves retain every loop. Check the temples and the bun in oblique views.

Run `python3 -B "$p/check_portrait_groom.py" "$ref/simone.png" "$ref/landmarks.json" --density 0.68`
with `ref=$p/portrait/fixtures/simone` or substitute Mara's or Nari's directory and filename.
The diagnostic measures the nearest visible hair edge at the traced hairline
on the neutral fit. Mean distances in original pixels at half-resolution rasterization
on the three examples follow (`ca96b57` with `"loose-knot"` for Mara). The reference knot and each new groom use the same head.

| Subject | Dense panels, knot → fitted | With fine wisps, knot → fitted | Native triangles, fitted |
| --- | ---: | ---: | ---: |
| Mara | 2.34 → 1.89 | 2.68 → 1.95 | 41,686 |
| Simone | 7.18 → 2.23 | 6.29 → 2.19 | 38,326 |
| Nari | 24.31 → 2.59 | 24.60 → 2.64 | 41,382 |

These are in-sample fitting checks.
A small distance to a single strand does not establish convincing curl density,
shape or shading in a rendered movie.

The [iris sampler](portrait/iris.py) searches for the limbus in both
annotated apertures. It excludes the pupil, lids and bright reflections,
samples two bands of the lower iris, then adjusts exposure with a bounded
gain based on the nearby eye white. Both eyes share the accepted pair
of colours. Low resolution, obstruction, inconsistent radii or incompatible
palettes retain the prior brown colours. See `transfer.json` for fallback
reasons. Striations and wet surfaces remain procedural.

Use `--fit-iris` during reconstruction to estimate a shared visible iris
diameter. The [fitter](portrait/iris.py) compares the two observed radii
with a 5.95 mm template projected at the depth of each eye opening. It
rejects untrusted swatches, inconsistent radii, high scatter and changes
below sampling uncertainty. It limits the scale to 0.91–1.04 because one
portrait cannot establish the true depth. Inspect `irisFit` in `fit.json`
for the input radii, estimate or fallback reason. The observed diameter is
a fitting input and cannot independently validate the reconstruction.

The accepted change travels with the baked eye textures for both lenses.
Cycles reads the same `irisScale` to adjust the clear aperture, light passing
through it and the limbal transition. The pupil, globe surface, eyelids and
gaze animation stay fixed. Compare neutral and turned views with the same
camera, eye direction and lights. Check for halos at the iris border.

The baked eye pivots follow the fitted opening. Each eye moves up by
`clamp(0.48 × gapMm − 3.12, 0, 1.32)` millimetres to let the upper lid
cover more of the iris. The constants are rig choices. The [calibration](eyes.py)
uses the undeformed lid edges, without fitting the annotated pupil positions.
Use `--stock-pivots` during reconstruction for a paired comparison.
Existing caches retain the calibration with which they were built.

## Files and invalidation

- `identity.json` binds the v1 ID and rig, source and annotation hashes, template,
  resolved controls, estimated lens, appearance, eye calibrations and resource
  digests. The neutral digest covers sorted donor positions in metres before
  assembly. Changing a file in the baked rig breaks its digest. Rebuild the
  asset from the source after changing landmarks, fit code or surface generation.
- `face.glb`, `eyes.glb`, `oral.glb`, `brows.glb`, `hair.glb` and `outfit.glb` hold
  the playable geometry and materials. `eyes-studio.glb` is an alternative
  convergence calibration selected for studio framing. `guides.npz` supplies
  the offline strands. Reusing the cache verifies the assets before copying
  the six selected models. The original portrait is unnecessary for playback.
- `albedo.png`, `surface.png`, `normal.png` and `coverage.png` are inspection
  copies. Editing the PNG alone does not change the embedded GLB. The default
  atlas is 1024². Use `--size 512` for a smaller bake. The [coverage codes](portrait/texture.py)
  are 255 for observed, 128 for uncertain and 0 for procedural or unused texels.
  Codes 64 and 192 are reserved. Single-view fitting does not mirror a mole
  onto the other cheek. `transfer.json` reports counts and projected distortion.
- `--review` writes the input crop, manual overlay, projected wireframe and
  `review/clay/overview.png`. The last compares untextured skin before and
  after fitting from nine angles at the same camera. Empty sockets and neck
  openings are expected in this isolated skin view. The optional review
  contains source pixels. Keep it private for non-public input.
- Each reading separately owns its transcript, stereo WAV, timing, acting,
  captions, camera and generated `main.rg`. A new line needs a new performance.
  The cached identity has no speech data. The eye meshes are the only model
  change when switching between the two supported lenses.

## Keep a short vowel visible between lip closures

Compare the same reading with and without `--short-vowels` on `read.py`.
This optional articulation pass redistributes opening around a short vowel
between two bilabials. It does not change the recording or the fitted
identity. Check both the tooth exposure and the duration of the neighbouring
contacts. See the [24-take study](LIP-MATRIX.md) for the observed tradeoff.

## Vary the front teeth

Add `--incisal-wear` to `reconstruct.py` to shape the cutting edges and
the contacts between adjacent lower teeth. The [two-line comparison](INCISORS.md)
measures what becomes visible behind the teeth and checks lip clearance.

## Bring the lower lip toward the incisors on F and V

Try `--labiodental` with a fitted identity and compare against the same
unaltered take. This optional study adds a small pitch joint under the head
on the face mesh. A smooth weight field rolls the inner shelf and outer lip
together around a pivot derived from the neutral mouth. It uses the existing
eight face shapes and leaves the six cached models and other actors alone.
The effect is subtle at phone resolution.

```sh
python3 -B "$p/read.py" "$p/lines/mara-a.rg" "$m/f" --identity "$m/identity" --labiodental --no-player
node --expose-gc --max-old-space-size=1680 "$p/cycles/sample.mjs" . \
  "$m/f/project" Mira 540 960 1 > "$m/f540.bin"
python3 -B "$p/validate_portrait.py" "$m/f/project" --identity "$m/identity" --capture "$m/f540.bin"
python3 -B "$p/cycles/check_clearance.py" "$m/f540.bin"
```

Each displayed frame starts on an exact 2,000-sample boundary. Only starts
inside aligned F or V intervals get a nonzero pitch, with zero guards for
interpolation and priority for nearby full seals. Phones shorter than a
frame can go unsampled. If nothing qualifies, the usual rig is emitted.
Inspect `performance.json` under `labiodental` for the active track and
under `lipContact.labiodental` for projected gap and tooth visibility.

The paired audit also checks the pitch against alignment and the exported
rotations. Clearance encloses the rotating lip between keys on both meshes,
then measures the shortest native 3D gap from the weighted lip triangles
to the upper arch. An active frame over 1 mm away fails this experiment.
The 0.01 mm separation test still applies. These are engineering thresholds.
For each uninterrupted F or V, the builder tests the posed mesh at every
active frame and each intervening authored shape key during the hold.
A jaw key between display frames can briefly bring the lip closer to the
upper incisors. The builder backs off in half-degree steps until the lip
clears the arch by at least 0.18 mm and each affected triangle retains over 35%
of its original area projected onto its pre-roll plane. If no pitch
qualifies, the builder reports the first frame of the hold. The clearance
audit still needs to check the intervals between frames and subdivision.
Review new faces and lines separately, especially at strong smiles and
tightly spaced consonants.

[Nari’s measured F section](../../docs/benchmarks/portrait/nari-lip-study.md) compares
the same frame with no roll, a fixed angle and a geometry-calibrated hold.

## Lift the tongue on L, T, D and N

Use `--tongue-lift` on a fitted take to raise the blade behind the upper
incisors. For example, listen for both L sounds in “We were really early.”

```sh
python3 -B "$p/read.py" "$p/lines/mara-b.rg" "$m/l" --identity "$m/identity" --tongue-lift --no-player
node --expose-gc --max-old-space-size=1680 "$p/cycles/sample.mjs" . \
  "$m/l/project" Mira 540 960 1 > "$m/l540.bin"
python3 -B "$p/validate_portrait.py" "$m/l/project" --identity "$m/identity" --capture "$m/l540.bin"
python3 -B "$p/cycles/check_clearance.py" "$m/l540.bin"
```

This opt-in English study also recognizes syllabic EL and EN. The builder
uses the aligned sample intervals, anticipates the nearest display frame
to each midpoint, and blends neighboring gestures by their maximum.
Jaw opening limits the pitch to 19.25–23.5°. A lip seal suppresses the
lift. After a B as in “blue”, the tongue can finish rising on the following
frame. These timings are procedural estimates. The rig has no hard palate
or measured tongue trajectory. Check new speech and strong smiles separately.

The generated `tongue` joint only affects the `OralTongue` part. It follows
the existing jaw morphs, keeps the tongue root anchored and leaves the teeth,
face shape budget and six cached models unchanged. If no gesture qualifies
the ordinary rig is used. Combine it with `--labiodental` or `--short-vowels`
on the same take. The motion lives under `tongueLift` in `performance.json`.
`lipContact.tongueLift` records visibility at active frame starts. At each
of these starts, the tongue must clear the lining and both arches by at
least 0.18 mm. The SDK audit checks the rotation at all 120 display starts
and seeks back to the peak gestures. Run the continuous clearance command
above to test both native and subdivided surfaces between keys.

## Inspect the fitted camera

Capture each performance once. These commands keep the header and motion
bytes together. Diagnostics and normal film deliveries have separate manifests.

```sh
c=$p/cycles
for take in a b; do
  node --expose-gc --max-old-space-size=1680 "$c/sample.mjs" . \
    "$m/$take/project" Mira 540 960 1 > "$m/${take}540.bin"
done
python3 -B "$p/validate_portrait.py" "$m/a/project" "$m/b/project" --identity "$m/identity" \
  --capture "$m/a540.bin" --other-capture "$m/b540.bin"
blender --factory-startup -b --python-exit-code 1 --python "$c/look.py" -- \
  "$m/a540.bin" "$m/a/project" "$m/views" --source-view "$m/identity" \
  --source-height 701 --source-fixate --source-pose neutral --source-pose blink --source-pose brow \
  --source-pose seal --source-pose smile --source-pose open --detail --samples 16
```

Inspection uses the fitted pinhole lens and neutral bind matrices. A neutral
pose differs from an authored first frame. Add `--yaw 15` or `--yaw -15` for
turns in new output folders. The optional `--source-fixate` adjusts the
existing gaze channels to look at the fitted frontal lens, independent of
turns. Omit it to inspect the exact neutral eyes from the chosen rig. Rotate the studio emitters with `--source-light-yaw`.
`--source-smooth` includes production smoothing. Keep the original phone
sensor option for film renders. The still sequence is deliberately ineligible
for movie encoding.

## Controlled light and eyelids

Use the same SDK capture and fit for a matched lighting test. The lights move
around the stationary subject. Left and right are the viewer's sides.

```sh
for light in front left right overhead warm cool rim; do
  blender --factory-startup -b --python-exit-code 1 --python "$c/look.py" -- \
    "$m/a540.bin" "$m/a/project" "$m/light-$light" --source-view "$m/identity" \
    --source-height 701 --source-fixate --source-smooth --lid-follow --lid-fit \
    --detail --eye-glint --iris-light --portrait-light "$light" --samples 16
done
```

The [lighting rig](cycles/portrait_light.py) replaces the room. Each setup
uses the same exposure, fill, neutral backdrop and key distance. A brighter
area at the centre of the softbox moves with the key. The tear film and
iris use the new emitter positions. The three frontal variants keep incident
luminance fixed as the RGB balance changes. These colours are approximations.
The room, pane and studio rotation options conflict with this test.
The option also works with the moving film camera apart from `--source-view`.

For fitted heads try `--portrait-surface` on `look.py`. This enables detail,
lip film and eye glints with portrait-specific settings. Compare the same
capture with `--detail --lip-film --eye-glint` to see the combined changes
to the materials, brows and lashes. The optional finish does not modify the cached meshes.

The [ear material](cycles/ear_detail.py) binds a second chart to the fitted
rim, lobe, inner ridge and temple on each side. It adds smooth bump relief,
warmer recesses, pores and a local film response. The procedural folds share
a template across identities. Their detailed shape is an estimate. The
silhouette, baked textures and exported geometry stay unchanged. To inspect
the near ear, add `--portrait-surface --yaw 60 --source-height 1402` to a
source-view take with `--portrait-light right`.

The [portrait brow pass](cycles/portrait_strands.py) estimates local coverage
from the widths and lengths of nearby shafts in the fitted rest pose. The
groom tapers crowded groups near the bridge and spreads hairs along their
moving cross sections. Original roots stay anchored. Tips shift sideways by
at most 1.4 mm. A small additional lift keeps shafts clear of the forehead.
The Cycles groom shares each guide's width with a second layer of fine
hairs. A local linear fit estimates the arch height, spread and growth
direction. Each new root and all five free controls follow the original
forehead triangles using fixed barycentric weights and animated normals.
We discard guides whose controls lack a 0.5 mm margin in the protected
skin patch. Hair colour is an estimate for dark brows under the studio light.
Explicit `--brow-fibres` selects the stock comb instead. To sample the fitted
roots and free shafts against the animated forehead, run
`python3 -B "$c/check_brow_fibres.py" "$m/a540.bin" "$m/a/project" --portrait-surface`.

The [portrait lashes](cycles/lashes.py) vary length, taper and curl by tuft.
Every follicle stays on its original triangle. The outer hairs fan towards
the temple. The two lower layers leave the skin at different angles to
clear the upper lid as it closes.

[Check both readings](cycles/check_lashes.py) without Blender. This samples
the film geometry for `--portrait-surface --lash-fan --lid-fit`.

```sh
for take in a b; do
  python3 -B "$c/check_lashes.py" "$m/${take}540.bin" "$m/$take/project" --keys --taps 3
done
```

The default checks displayed frames. `--keys` adds the other SDK poses.
Match `--taps` to the shutter setting on `look.py` to include its exposure
times. Each lash centre line must leave the skin once in the first span,
then stay clear of the moving skin and eyeballs. The check approximates
each curved span with three straight segments. It can miss contact between
samples. Add `--radius` to test the full cubic shaft with a 2 µm clearance
margin against the globes, and against skin from the first free control.
Inspect open eyes and blinks in the render as well.

The fitted lens can require a stronger downward gaze than the readings.
Check all independent smoothed poses, including that fixation, separately.

```sh
python3 -B "$c/check_lashes.py" "$m/a540.bin" "$m/a/project" \
  --source-view "$m/identity" --source-fixate --radius
```

Omit `--source-fixate` to check the bind gaze. The report identifies the
inspection poses and gaze solution. These stills have no shutter taps or SDK
timeline. The fixed-lens correction recesses the upper, outer sclera on
deep downward glances after the lid fit. The film path is unchanged.

On fitted identities `--lid-fit` uses a smaller correction to the fitted
aperture. Stock Mira and Inés keep their own corrections. Use
`python3 -B "$c/check_lid_follow.py" "$m/a540.bin" --fit portrait`
to measure the lid change on the decoded performance.

New portrait bakes fit each eye opening separately after the camera and
broad face solve. The [fitter](portrait/eyelid.py) samples 19 columns of
each marked eye, smooths the errors and moves both free edges in the
original mesh. The same field moves the blink and cheek poses. Eye corners
stay pinned. On a narrow opening, the upper edge keeps extra room for
upward gaze and convergence. This can leave a larger gap than the trace.

The pass skips an eye with an ambiguous trace or a hidden, reserved or
low-confidence lid landmark. It never uses the marked pupil positions.
In `fit.json`, `apertures.right` and `apertures.left` compare the broad and
final projected edges with the same training traces. These are in-sample
geometry measurements in the oriented source image. The Cycles display
pass, lashes and lighting can all change the apparent opening.

For the prior geometry use `--stock-lids` on `reconstruct.py` and build
a fresh identity and take. Globe calibration still runs against that
geometry unless `--stock-pivots` is also set. Existing bakes are unchanged.

For a new bake the [fold sampler](portrait/eyelid.py) looks for a narrow
dark trough above each traced upper lid. It samples at the fitted eye-plane
scale. A trough must have a lighter strip on each side and run across all
three central bands of both eyes. `upperLidFold` in `identity.json` records
heights in mm at 30%, 50% and 70% of lid width from the inner corner,
subject right first. Confidence is a heuristic based on the visible trace
and its contrast. The depth of the fold is procedural. Makeup and shadows
can still mislead this test.

The Cycles `--detail --lid-fit` combination moves the upper skin around
these bands and relaxes the change on a blink. The free margin, lashes,
neutral GLB and gaze controls stay fixed relative to the usual lid pass.
Mara and Simone have distinct usable creases. Nari, older bakes and
low-confidence fits keep the original profile. To compare against that
profile on the same portrait, pass `--stock-folds` to `reconstruct.py`,
then rebuild the take and SDK capture in fresh folders.

### Experimental lower crease

For a neutral portrait under diffuse front light, add `--lower-crease` to
`reconstruct.py`, then rebuild the performance and SDK capture. The
[sampler](portrait/lower_crease.py) follows the lower lid from nose to
temple. It looks for a narrow trough between lighter strips of skin
1.25 mm on either side. A reliable pair adds `lowerLidCrease` to the
identity with five offsets in mm per side and two log brightness
contrasts, subject right first. A weak, interrupted or one-sided trace,
a held or hidden landmark or a small source image can leave this field
absent. Check `fit.json` for the measured pair or `null`.

Use `--detail --lid-fit --portrait-surface` in Cycles and add
`--source-smooth` for a fitted camera review. A shallow normal perturbation
and a local colour adjustment follow the cheek as it lifts and the eye
closes. Only the position and contrast come from the source. The relief
and its response to expression are estimates. Check a neutral pose, smile
and blink for exaggerated marks, especially under hard side light. The
GLB, lid margin and lashes stay unchanged. Older assets render as before.

### Experimental brow projection

For a near-frontal portrait under soft front light, add `--orbital-support`
to `reconstruct.py` and compare with an ordinary bake. The
[estimator](portrait/upper_plate.py) compares linear luminance 5.5–8 mm
above each upper margin with the cheek 12–17 mm below the lower margin.
If both sides are reliably bright it tapers the donor brow ridge back by
up to 2.4 mm before attaching the brow hairs. All absolute poses share
the depth offset. The free edges, socket lining and eye pivots stay fixed.

`fit.json` records the requested peak displacement as `orbitalSupportMm`.
Zero leaves the original shape intact. The setting is an appearance prior.
A single image cannot distinguish a shallow ridge from makeup, reflectance
or a different light direction. Check both profile and relighting before
adopting a changed identity. No runtime or render option is needed.

[Review likeness, expression and timing locally](panel/LIKENESS.md) to inspect
matched source views alongside independently rated clips. The packet has
no real-person controls. It cannot establish perceptual equivalence.

## What the paired audit covers

The paired audit requires all six GLBs, hair guides and neutral head to match, while speech,
PCM and mouth controls change. The manifest's neutral hash covers fitted donor positions
before assembly. The second hash collapses UV splits in the actual head GLB after fitting
the neck. Each is checked at its own stage. The program measures displacement, direction
and locality and detects duplicate channels. It reports stationary collar parts and the
socket's shading-only blink separately.

Contacts use measured central lip crossings and require screen-frame seals near aligned
M, B and P sounds. A line with none skips the seal probe. Both eyelids and ordinary lens
gaze are checked at all 120 frame starts. Optional SDK streams add all-frame weight checks
and per-triangle comparisons of neutral and target positions. On selected frames the
independent source evaluator reconstructs root lift, head rotation and blended neck weights
and compares every world-space triangle corner to the decoded SDK pose within 0.001 mm
per axis. The checker repeats the probes in sorted, event, reverse and seeded shuffle order.
Pose hashes verify equality within a run. They can vary across platforms.

For a fitted actor add `--lining` to `validate_portrait.py`. This checks the
actual speech track in the generated project. A set of safe individual
poses can still fold when added together. The checker takes the union of
the open, wide, round, seal and smile key times. On each adjacent interval it
[checks projected area](#catch-folds-inside-the-mouth) across the full linear
mixture, before joint motion. It rejects changes to the generated face
bindings or the interpolation rules. At 120 display instants it also checks
all 796 triangles after the lip joint, base and head blend and vertical lift.

With `--capture` (and `--other-capture` for the second reading), that last
step compares all three corners of every lining triangle with the motion
stream at every displayed frame. The threshold is 0.001 mm per axis.
The post-skin test covers display instants only. Read the interval count,
extremes and largest position error in `takes[].performance.lining`.
The ratio bounds are 0.25 to 3. They measure area along the corresponding
donor normal, so a pass can still hide tangential stretching.

For the [automatic Dev pair](PAIR.md#dress-and-voice-a-fourth-actor) with
Flite RMS, the fitted identity began `bd601f24`. Both lines reused it.

| Line | Before-skin intervals | Displayed ratio range | Frame of minimum | Largest coordinate error in mm |
| --- | ---: | ---: | ---: | ---: |
| Maybe Bob prefers blue. | 141 | 0.517–1.151 | 25 | 0.00002463 |
| We were really early. | 91 | 0.635–1.133 | 28 | 0.00001915 |

These checks cover the authored geometry and the decoded motion stream. They do not certify
likeness, natural acting, rendered pixels, all possible intersections or visual realism.
