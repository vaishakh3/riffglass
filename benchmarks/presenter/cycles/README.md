# Render the presenter with Cycles

Make one performance in [Riffglass](../) and inspect the same voice, camera and animation in a second renderer. The SDK loads the project, resolves each control and exports one animated GLB with the authored motion times. The Python bridge evaluates the transforms, skin weights, shapes and camera. Blender Cycles handles the offline light transport. The [web version](../web/) and [native movie](../web/NATIVE.md) use the Riffglass rendering paths.

The studio adds a window, room, four area lights, a lens aperture, geometric hair, lashes, wet eyes, fine skin detail, cloth, mouth materials and a denoising pass. These additions belong to this particular setup. Opening the GLB on its own shows the portable character. Editing the lights in `studio.rg` affects the native look only. Changes to the actor’s motion and camera flow through both.

## Render a frame

Start at the repository root. Install the [project requirements](../README.md), including Node and the lockfile dependencies. The following commands use a POSIX shell, **Blender 4.3.2** with NumPy and CPU Cycles, and a fresh folder. Keep Node on PATH for the filter.

```sh
set -eu
p=benchmarks/presenter
c="$p/cycles"
out=$(mktemp -d)
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 PYTHONDONTWRITEBYTECODE=1
line="Be honest. Would you keep this take, or try one more?"
python3 "$p/delivery.py" "$out/voice" --line "$line" --emphasis keep --pause-after take=120
python3 "$p/build.py" "$out/actor" --performer ines --camera phone --delivery casual \
  --speech "$out/voice" --probe --refine --native-mouth --native-eyes
node --max-old-space-size=1680 "$c/sample.mjs" . "$out/actor" Mira 540 960 1 > "$out/shot.bin"
blender --factory-startup -b -t 1 --python-exit-code 1 --python "$c/look.py" -- \
  "$out/shot.bin" "$out/actor" "$out/images" 104
printf '%s\n' "$out/images/0104.png"
```

`sample.mjs` writes a one-line JSON header followed immediately by the SDK GLB. Keep standard error separate. The last argument selects one grid sample per frame in addition to the authored times. This capture is specific to the six-model presenter rig. Use `film.animationGlb({ width, height, motionKeys: true })` in the SDK for a standalone GLB without the header.

Run a second capture with a new actor folder to change the line, look or performance. Mira uses the same target name and this direction.

```sh
python3 "$p/delivery.py" "$out/second" --emphasis smile --pause-after Mira=100
python3 "$p/build.py" "$out/mira" --performer mira --camera phone --delivery candid \
  --speech "$out/second" --probe --refine --native-mouth --native-eyes
```

## Finish a take

Repeat the same render command with `--resume` and no frame numbers to complete the film. Single-CPU portrait frames can take minutes. Keep the process running. Reserve space for 120 RGB PNGs, temporary linear passes and the movie. Before a long run, inspect open speech, lip contact, a blink and the held smile. Frame numbers start at zero. `performance.json` records exact closures and blink times.

```sh
blender --factory-startup -b -t 1 --python-exit-code 1 --python "$c/look.py" -- \
  "$out/shot.bin" "$out/actor" "$out/images" --resume
node --expose-gc --max-old-space-size=1680 "$c/encode.mjs" "$out/actor" "$out/images" "$out/movie"
node --expose-gc --max-old-space-size=1680 "$c/encode.mjs" --verify "$out/actor" "$out/images" "$out/movie"
```

The [encoder](ENCODING.md) checks the render record, frame receipts, decoded video and the exact stereo WAV against the original project. For a restart keep `render.json` and the hidden `.frames` directory. Each completed image is published via a local hard link from a temporary directory, with a matching receipt. Use a filesystem that supports hard links. Existing mismatched frames, models or recipes stop the run. Pick another output folder for a different recipe. A stopped process can leave an ignored temporary folder. The CPU thread count and Blender’s `FIXED` or `AUTO` mode are part of the recipe. Keep the same `-t` value when resuming. For independent parallel workers, use `-t 1` with disjoint lists of frame numbers after the first worker has created the manifest. Small differences can survive denoising when sampling order changes. Keep the same machine, package versions and environment. The hashes cannot identify changes in a shared library or prove authorship.

When several workers share a memory limit, create one private directory with
`gate=$(cd "$(mktemp -d)" && pwd -P)` on a local Unix filesystem that supports directory
`flock`. Pass the same `--filter-lock "$gate"` to each worker. Use the
physical path without symbolic links and keep the directory in place until
every worker exits. The directory must belong to you with no group or
other access. Riffglass only opens it for reading. Each worker waits up
to five minutes for the filter. Path tracing can still run in parallel.
Reserve space for each worker’s scene and temporary EXR. The lock
coordinates scheduling only, so its path stays out of the render recipe.

### Check lash clearance

Use a project from a fitted portrait and its matching SDK capture. The stock actor above lacks the fitted eyelids required here. Set `portrait` to the folder containing `shot.bin` and the `project` subdirectory. The [lash check](check_lashes.py) assumes the fitted lid, orbital surface and upper lash fan. It runs on the CPU with Python, NumPy and SciPy.

```sh
python3 -B "$c/check_lashes.py" "$portrait/shot.bin" "$portrait/project" --keys --taps 3 --radius
```

Every displayed pose must have one outward centre-line crossing of the skin within each fibre's first span, no later crossing and no globe hit. The checker uses three chords per span. `--keys` adds the SDK keys except the terminal hold. Match `--taps` to the render to include its shutter samples.

`--radius` also checks the full width of the shaft against both eyes and, from control 1 onwards, the moving skin. Control 0 sits inside its follicle. This check bounds the cubic centre and radius together and subdivides any span whose clearance is uncertain. It requires a 2 µm margin. An error reports either a sampled overlap of a perpendicular disk or a clearance the test could not establish. The JSON records the capture and project hashes.

The circular envelope is conservative for Cycles ribbons. Check actual images at full resolution as well. These tests skip collisions between fibres and motion between sampled poses.

### Inspect a sequence for flicker

[Check the original pictures](check_flicker.py) before encoding. Use a front-facing phone take at 72 to 1080 pixels wide, its [timing report](../timing.py), NumPy and Pillow. The command below reads 24 consecutive PNGs, verifies each against the render receipt and scores frames 13 through 34. Omit the range to check a complete sequence. Only interior frames have two neighbors.

```sh
python3 -B "$p/timing.py" "$out/actor" "$out/timing.json" --capture "$out/shot.bin"
python3 -B "$c/check_flicker.py" "$out/images" "$out/timing.json" \
  --first 12 --last 35 > "$out/flicker.json"
```

* **Point** finds a brief bright or dark speck. At 540 pixels wide it must exceed both neighboring frames’ 7 × 7 ranges and the current 3 × 3 local mean by at least 28 levels in the same direction.
* **Patch** inspects 7 × 7 box averages for changes of at least nine levels beyond the two neighboring ranges. It also responds to intended expression changes. A blink may be the strongest change in the whole clip.
* Read `full.brightFrames` and `full.darkFrames` within each section for the count and largest excursion in each affected frame. Coordinates start at the upper left. Counts measure pixels across frames. The largest signed changes per window are listed even below threshold. Eye or mouth regions get a `Moving` suffix when the respective opening spans at least 1 mm over three frames.

Both checks use display luma on an 8-bit scale. The motion allowance scales with width. The filters and thresholds are fixed in pixels and code values, so compare takes at the same size and detector setting. Sample windows follow the eyes and mouth or use the wardrobe framing. They can include other materials. A glint, an occlusion or fast motion can produce a candidate. A persistent speck, a subtle color change or a reversal hidden by a nearby edge may escape detection. Review the actual triplets and [check the encoded film](../filmcheck.py) separately.

### Track skin detail through motion

Use [the surface check](check_skin_motion.py) with the same SDK capture and verified front-facing Cycles images. It needs NumPy, SciPy and Pillow. The default covers all 120 frames. To inspect a short run, list increasing frame numbers.

```sh
python3 -B "$c/check_skin_motion.py" "$out/shot.bin" "$out/images" > "$out/skin-motion.json"
python3 -B "$c/check_skin_motion.py" "$out/shot.bin" "$out/images" --frames 4 5 6
```

The checker places a 0.5 mm grid on three rectangles in bind-space XY, stores triangle coordinates on the subdivided face, then projects those 3D points through each frame’s animated camera. It rejects clipped, glancing and self-occluded samples. The patches avoid the eyes, lips and hairline by design. Check for foreground hair or props yourself. Display-only orbital corrections and shutter integration are omitted from the tracking model.

The signal is local contrast in 8-bit luma, measured by subtracting Gaussian filters with σ 0.22 and 0.95 mm after bilinear sampling. The outer 2 mm of each grid are discarded. At widths above 540 px a Gaussian prefilter uses σ = width / 1080 px. Match resolution, framing, model, lighting, shutter, sensor, filter settings and frame selection when comparing recipes.

* `detailRms` includes both texture and noise. `meanMapRms` measures the averaged map, and `temporalRms` measures departures from it. Their squared values sum to the squared detail RMS.
* `sharedPower` averages the pointwise product across **distinct** frames in squared luma levels. Independent zero-mean noise cancels in expectation. A negative value is possible. Persistent lighting and denoising artifacts can contribute as well.
* `pairs` shows the measured spacing, projected motion and contrast changes. Compare `trackedDeltaRms` against `screenDeltaRms`, which keeps the previous frame’s screen coordinates. Small motion weakens this control.
* Only consecutive selections receive `adjacent` metrics. With at least three consecutive frames, `triplets.middleErrorRms` compares each middle map with the mean of its two neighbors. Inspect the triplet around `peakFrame`. Shading, resampling, occlusion, motion blur and sensor noise can all raise this value. A smooth, featureless face can score zero.

To measure how much rendered contrast follows the face material, add `--material`. The checker reads the embedded base-colour PNG, interpolates **per-corner** texture coordinates across each original chart and samples the same contrast band in the atlas. The report gives the mean framewise Pearson correlation with that map in `regions.*.baseColor`. A control named `shifted` moves the image samples right by 4 px at width 540, scaled with image width. Constant samples have undefined correlation. Check `validFrames` for each result.

To compare an image folder rendered with `--skin-signal` to one without it, use `--against`. This includes the material check and the same verified frame indices on both sides.

```sh
python3 -B "$c/check_skin_motion.py" "$out/shot.bin" "$out/images" --material
python3 -B "$c/check_skin_motion.py" "$out/shot.bin" "$out/signal" --against "$out/control" --frames 4 5 6
```

The command requires the same capture, camera bridge, topology, subdivision, renderer build, denoiser and other render settings. Check `differentScripts` before attributing a change to one flag. Compare `regions` to `baseline.regions`. Report the motion residuals alongside the correlations. Pigment agreement does not measure pore relief, lighting quality or realism.

## Choose the look

| Control | Meaning |
| --- | --- |
| `--samples 12 --taps 3` | Total camera paths per pixel over a half-frame shutter. Three samples of the pose each get four paths. Disjoint offsets use one stable sequence. The first pose holds at the opening edge. `--taps 1` uses the frame start. |
| `--fstop 7.1` | Nine-blade aperture. Fixed focus at 0.678 m for phone and 1.18 m for studio. |
| `--density 0.45` | Scale the number of hair strands. Zero keeps the raster hair. Some root and flyaway counts are rounded. |
| `--filter 0.79` | Without another executable, use the Riffglass guide filter. Zero disables filtering. With `--oidn /path/to/oidnDenoise` this is the share of the denoised result blended into the filtered image in linear light. |
| `--subject-box .186 .103 .895 .677 --outer-samples 1` | Spend all paths inside a fixed shot rectangle. Outside it, trace one path per shutter tap by default. Requires at least two paths per tap. Set left, top, right and bottom as fractions from the upper left. |
| `--guide-detail` | Recover local fine detail where the traced luminance and the albedo or normal pass agree across neighbouring pixels. Requires a nonzero filter. Runs once on each filtered exposure before the phone sensor and AgX. Check the hair and cheeks in motion for shimmer. |
| `--portrait-surface` | Use the fitted eye, lash, skin and lip materials of a baked portrait. Includes `--detail`, `--lip-film` and `--eye-glint`. |
| `--skin-signal` | Include `--portrait-surface` and `--guide-detail`. Preserve small changes in skin pigment and relief after denoising. Needs a nonzero filter. Review pores, freckles and fine creases in motion. |
| `--compare` | Also keep the guide-filtered image with suffix `.png.rg.png`. Requires a nonzero filter and the optional denoiser. |
| `--detail` | Attach regional pore relief and oil to the moving face, shape orbital tissue, reflect the window through the cornea and add fine hair at the roots. A positive hair density enables the fibre pass. |
| `--specialize-skin` | With `--portrait-surface --lid-fit --skin-finish`, let Cycles simplify layers that can never contribute on a given triangle. Uses additional material slots, with the same mesh and samples. Compare a blink, an open vowel and a smile on your machine. Time savings vary and individual pixels can change. |
| `--skin-finish` | Include `--detail` and vary the surface film and subsurface response across the cheeks, nose and outer eyelids. The film follows the face and softens with compression. Check reflections in a smile and a turn. |
| `--skin-balance` | Add to `--skin-finish` to vary coat coverage over a smaller physical area while keeping the two reflection widths closer to the base roughness. Compare the same frame and light, especially the forehead and lower eyelids. The original finish remains available. |
| `--brow-detail` | For `--portrait-surface`, temper cool brow reflections and follow moving shafts through the existing HairFlow pass. Enables `--guide-detail`, needs a nonzero filter and excludes the stock `--brow-fibres` comb. Check side light and moving brows before use. |
| `--brow-fibres` | Comb the existing brow hairs in small groups along the performer’s arch. Each root keeps its original motion. Check the upright hairs near the nose and the thin outer ends as the brows lift. |
| `--lash-fan` | Spread the upper lashes to reduce the dark dots formed by tight groups on the lid. This leaves each root, length, pigment and lower lash in place. |
| `--lid-follow` | Move the upper and lower eyelids over each eye as fixation changes. Full blinks keep their original vertices. The animated GLB is untouched. |
| `--lid-fit` | Include `--lid-follow` and shape each arch for the performer. A lateral glance carries the arch partway across. A smile draws the outer rims together. With `--portrait-surface`, the upper lid takes its relaxed skin colour from the fitted texture. A measured pair of folds adds fine relief that fades as the eyes close. Without a reliable pair, this pass skips the crease. |
| `--round-rim` | With `--portrait-surface --lid-fit`, soften abrupt turns along the lower wet margin in head space. The correction is bounded to 0.18 mm vertically and fades to zero at full blink. Check a portrait capture with `check_lid_follow.py CAPTURE.bin --fit portrait --round-rim` and `check_lashes.py CAPTURE.bin TAKE/project --radius --round-rim`. |
| `--fabric` | Ease the neckline and shoulder folds with each breath. Use a paler reverse weave on the denim collar. This changes the display geometry, leaving the captured rig and its timing intact. |
| `--neck-drape` | Fit the [ribbed crew](#compare-a-crew-neck-in-a-fitted-portrait) and the exposed throat together. Works alone or after `--fabric`. |
| `--neck-balance` | Pull the fitted neck colour towards the original skin swatch under window light. Requires `--neck-drape` and `--portrait-surface`. |
| `--perfusion` | Anchor a fine branching vascular pattern to each face. Compression gently lightens skin and reduces the contrast of the surface vessels. This is a shading approximation. Check the nose, temples and cheeks for conspicuous lines or flashing color during speech. |
| `--lip-film` | Let the wet band move as the lips part. Lip creases respond to local stretch. Keep checking the lower lip for flashes in oblique views. |
| `--soft-limbus` | Soften the dark iris border with four extra taps on each globe texture. The pupil, transparent opening and recessed pigment remain fixed. Check for a pale halo on an open eye. |
| `--waterline-tint` | With `--portrait-surface --lid-fit`, limit the base colour under the tear film using the median of both lower lids in the fitted atlas. This changes only the thin strip at the lower margin. The moving reflections and inner corners keep their own materials. |
| `--trough-balance` | With `--skin-signal --lid-fit` and a fitted lower crease, reduce extra darkening and the two generic compression lines below shallow folds. Preserve the measured bump. The effect fades to zero as the stronger fold reaches 0.35 log contrast. Use `--source-smooth` for source views. |
| `--duct-balance` | With `--portrait-surface --lid-fit`, reduce the saturation of the inner corner by up to 8% when the lower lid is brighter. Diffuse luminance, tear reflections and the separate lower strip are preserved. Use `--source-smooth` for source views. |
| `--eye-glint` | Vary the reflected window with viewing angle, soften the sclera and integrate the reflected light over the wet lower lid. This affects camera rays at the rim. Check a blink and a change of gaze for flashes. |
| `--iris-light` | Include `--detail` and estimate the refracted light on the iris from area lights, cap normals and moving lids. The correction acts on the iris pigment and fades at the pupil and rim. It cannot recover fully blocked light. |
| `--pane-glint` | Limit the frosted reflection to the window opening and keep the indoor bounce separate from the sky. Includes `--window-light`, `--eye-glint` and `--detail`. The iris transmission estimate is a separate option. |
| `--parting` | Comb the roots to either side of a fitted line on the scalp before the hair starts moving. Requires positive `--density`. Inspect under side light for a bright gap or a ridge at the first bend. |
| `--hair-breakup` | Vary cuticle tilt and roughness in small groups and thin selected hairs as they emerge along the fitted hairline. Requires positive `--density`. The original anchors, pigment and lighting stay fixed. Check the hairline and grazing reflections during a turn. |
| `--portrait-hair` | Grow small groups of fine strands from a traced loose knot, textured knot or ponytail on a fitted Mira rig. Includes `--hair-breakup` and `--guide-detail`, requiring positive density and a nonzero filter. The extra HairFlow pass follows the visible strand directions, pigment and coverage through each exposure. Check the hairline and stray highlights in motion for shimmer. |
| `--settle-crown` | Include `--portrait-hair` and ease excess outer volume toward the fitted scalp in bind space. Leaves cards, original guides and rooted segments untouched. Inspect the [crown and temples](../CROWN.md) before using this optional finish on a new subject. |
| `--weathering` | Include `--hair-breakup` and soften positive gloss on the last third of long, loose, moving waves. The updo and the roots are unchanged. Compare flicker across several frames under the same light. |
| `--fine-locks` | Gather small groups along the existing shafts, vary their pigment and lift short curls. Requires positive `--density`. With `--parting`, this runs after the roots have been combed. Check the bright rim, the part and the tips during a turn. |
| `--dentine` | Vary reflectance, roughness and scattering across each crown and its cutting edge. |
| `--tongue-surface` | Reduce saturation and vary scattering over the tongue. A rougher upper blade fades into a wetter tip and central groove. The saliva film follows the existing bump detail. This also reduces tongue fill by 20%. |
| `--atelier` | Use the afternoon apartment with side light, a chair and leaf shadows. |
| `--window-light` | Include `--atelier` and light the face with a cooler sky, a dimmer courtyard and a narrow rear pane. A small frosted pane supplies the eye reflection. Framing, exposure and AgX stay fixed. |
| `--portrait-fill` | Add a 16.4 × 9.2 cm diffused light above the lens and a broad reflector to camera right. Reduce the upper sky contribution. The moving cornea and the skin see the same light. Includes `--window-light`, `--detail` and `--eye-glint`. This light replaces the eye reflection from `--pane-glint`. |
| `--phone-sensor` | Add a small optical spread and deterministic, frame-dependent shot and read noise to the integrated linear signal before AgX. This approximation assumes 250 lux and an equivalent quarter-size sensor. It has no measured phone calibration. |
| `--yaw 35 --pitch 5` | Rotate the inspection view around the head in degrees. This changes the physical view, leaving the performance and gaze directions fixed. |

For our two phone studies we use [Open Image Denoise 2.5.1](https://github.com/RenderKit/oidn/releases/tag/v2.5.1) on the CPU, `--filter 0.82 --taps 3`, Inés at `--samples 15 --density 0.58` and Mira at `--samples 18 --density 0.64`. Set these options from the first render. The SHA-256 of the upstream Linux x86-64 archive used here is `743c3e2aff8c220d5d70fe6cb970fb3d36f2702d2693c61d1d148e404cf37cd6`. The tool uses a trained image denoiser to reduce sampling noise from Cycles RGB, albedo and normal passes. There is no video generation model or external service. Use only trusted binaries and local projects.

The lighting is an artistic approximation. The mouth lining and tongue receive a small fill through the emission inputs. Eye and catchlight layers replace the native highlight geometry. Local hair lag is confined to Inés’s bob. The render uses the pinned facial topology for subdivision and ornaments, requires these exact part names, and does not model every rigid contact or facial muscle. Check edge sparkle, waxy skin, flickering highlights and mouth corners during speech.

### Inspect the fine skin pass

Compare a fitted head at the same resolution, angle and exposure with
`--portrait-surface --guide-detail` and with `--skin-signal`. The second
render records an extra Cycles pass. Red carries a relief signal, green
carries pigment luminance before scattering and blue measures coverage.
These fields follow the animated surface through the shutter. The filter
requires at least 99.5% coverage at the centre and in sixteen surrounding
samples. It tapers near large pigment and depth changes. A local contrast
correction scales linear RGB by at most +14.5% or −16.2% before display
conversion. It leaves alpha alone.

This is an artistic estimate of texture lost in filtering. Both measured
and procedural detail contribute. Check for exaggerated spots and short
streaks on the cheeks, particularly with a close crop or very little noise.
Compare the hairline, lips and moving eyelids against the control.

### Spend more paths on the subject

For a locked-off close-up, choose a box enclosing the **entire movement** of the head, hair and shoulders that need full detail. With `--samples 9 --taps 3 --subject-box .186 .103 .895 .677`, each tap traces one path everywhere, then the remaining two disjoint paths in a cropped pass. The weighted mean preserves the original samples inside the box. A smooth transition just outside it blends all raw camera and guide channels before one full-frame denoise.

The box stays fixed for the whole shot. Allow extra room for the denoiser near edges. Check the periphery and moving hair for noise in consecutive frames. Crop setup and extra temporary storage can outweigh savings on small images. Omit the box for uniform sampling or a moving subject that fills the frame.

## Compare a close-up

Generate the same Inés take with a fitted jaw and collar and separately animated cheeks. Keep the scene capture fixed and change only the lid pass. Use `oidn` to point to your optional denoiser or omit the `--oidn` argument on **both** renders.

```sh
python3 "$p/build.py" "$out/fitted" --performer ines --camera phone --delivery casual \
  --speech "$out/voice" --probe --refine --proportions --native-mouth --native-eyes --independent-cheeks
node --max-old-space-size=1680 "$c/sample.mjs" . "$out/fitted" Mira 540 960 1 > "$out/fitted.bin"
render_opening() {
  blender --factory-startup -b -t 1 --python-exit-code 1 --python "$c/look.py" -- \
    "$out/fitted.bin" "$out/fitted" "$@" --samples 15 --taps 3 --density .58 \
    --detail --dentine --atelier --filter .82 --oidn "$oidn"
}
render_opening "$out/relaxed" 104 59 --lid-follow
render_opening "$out/original" 104 59
python3 -B "$c/check_lid_follow.py" "$out/fitted.bin"
render_opening "$out/fitted-lids" 104 59 --lid-fit
python3 -B "$c/check_lid_follow.py" "$out/fitted.bin" --fit ines
python3 -B "$c/check_brow_fibres.py" "$out/fitted.bin" "$out/fitted"
python3 -B "$c/check_fabric.py" "$out/fitted.bin"
python3 -B "$c/check_hair_contact.py" "$out/fitted.bin" "$out/fitted" --density .58
```

Frame 104 holds a small smile. Frame 59 is the full blink of this specific reading. The images integrate three times around the frame start, so a matching closed pose need not produce identical pixels. [Check the opening](check_lid_follow.py) at display times, including the eye corners, full blinks, facing of the changed triangles and depth over the moving eye. [Check the fringe](check_hair_contact.py) at the captured shape keys. It tests the first segment of each new short strand against nearby scalp triangles. It does not test a strand’s full length, finite radius or contact with other hairs.

[Check brow attachment](check_brow_fibres.py) at each display frame. The check compares root positions, summed frontal area and weighted pigment with the original curves. It measures skin clearance at the controls and free segment midpoints. Examine the rendered image for gaps and clumps, especially after filtering.

[Check the fitted clothes](check_fabric.py) across signed breath weights from −1 to +1. The test checks triangle orientation, coincident seam copies and selected contacts for this wardrobe. It does not exclude collisions between every pair of surfaces. To compare the turned denim and the pale backing at the neck, try `render_opening "$out/denim" 104 59 --lid-follow --fabric`. Compare those frames with `relaxed` above.

Run a separate test of the simulated camera using `--phone-sensor`. The sample seed depends on the frame index, image size and row. Shutter taps share a single exposure. A filter comparison uses the same noise draws on both versions. Inspect playback as well as individual frames.

Choose a fresh directory for **every** new recipe. When changing the renderer code, keep the original revision to resume an old film, even if you leave all options off.

### Compare brow reflections

Add `--brow-detail` to a filtered `--portrait-surface` render to test a softer
reflection on dark brow hairs. The original guide hue tempers the cool studio
tint at the same linear luminance. Each shutter pose supplies the current
shaft directions and pigment contrast to the HairFlow pass shared with
`--portrait-hair`. The finish also works without scalp hair. Compare against
`--guide-detail` alone at the same samples and inspect the bright temple,
lifted brows and bridge for colour shifts or shimmer. Both layers keep their
original geometry. The material parameters are estimates for dark hair.

### Compare the lower eyelids

Use a [fitted camera capture](../PORTRAIT.md#inspect-the-fitted-camera).
Set `actor` to the fixture name, `m` to its take pair and `oidn` to the
denoiser executable. Give each view a fresh folder.

```sh
ref="$p/portrait/fixtures/$actor"
lower_lid_view() {
  folder=$1
  shift
  blender --factory-startup -b -t 1 --python-exit-code 1 --python "$c/look.py" -- \
    "$m/a540.bin" "$m/a/project" "$m/$folder" --source-view "$m/identity" \
    --source-height 701 --source-fixate --source-smooth --portrait-light front \
    --samples 14 --filter .82 --oidn "$oidn" --fstop 7.1 --density .65 --dentine \
    --skin-signal --specialize-skin --skin-balance --perfusion --soft-limbus \
    --iris-light --lid-fit --lid-follow --lash-fan --fabric --neck-drape \
    --parting --fine-locks --weathering --settle-crown "$@"
}
lower_lid_view control
lower_lid_view rim --round-rim
python3 -B "$p/panel/margins.py" "$ref/$actor.png" "$ref/landmarks.json" \
  "$m/identity" "$m/control" "$m/rim"
```

The [comparison](../panel/margins.py) checks source and neutral frame digests.
Use the original annotation file. The identity copy changes its formatting.
This test samples 69 columns per eye, from 7.5% to 92.5%
of the span. The band runs from 1.25 mm above to 0.875 mm below the marked
lower lid, at the fitted camera scale. Both images use the same points.
The reference averages each 2 × 2 block of the 1122 × 1402 source.

| Head | Lower contour error (px) | Display luma MAE (0–255) | Mean ΔE76 (D65) |
| --- | ---: | ---: | ---: |
| Mara | 0.439 → 0.380 | 16.81 → 16.75 | 11.56 → 11.47 |
| Nari | 0.842 → 0.765 | 15.70 → 15.81 | 9.26 → 9.27 |
| Simone | 0.653 → 0.569 | 28.28 → 28.35 | 15.52 → 15.45 |

The contour column measures the projected mesh against the marks.
Rounding reduced the mean peak turn of the projected lower edge from
20.12° to 11.66° across 660 fully open phone frames. All 12 closed frames
kept their geometry. The luma and colour results at 561 × 701 were mixed.
The band includes lashes, sclera and skin. Inspect motion and highlights
at delivery size.

To test the material separately, run
`lower_lid_view wet --round-rim --waterline-tint` and compare `rim`
with `wet`. Simone's luma MAE changed from 28.35 to 25.99 and mean ΔE76 from
15.45 to 15.01. Nari measured 15.81 → 15.80 and 9.27 → 9.23 respectively.
Mara's sampled gains were all 1, so that rerender was skipped.

For a new pair, use one renderer build. For archived pairs, review the
script hashes and name each change with `--allow-script FILE`.

### Compare a crew neck in a fitted portrait

Start with a [portrait capture](../PORTRAIT.md#inspect-the-fitted-camera) with
`crew` in the annotation. Keep its `m` and `c` variables. Compare the same
frame with and without the extra fit, then try a turn and a side light.

```sh
python3 -B "$c/check_neck_drape.py" "$m/a540.bin" --fabric
crew_view() {
  folder=$1
  shift
  blender --factory-startup -b -t 1 --python-exit-code 1 --python "$c/look.py" -- \
    "$m/a540.bin" "$m/a/project" "$m/$folder" 0 --source-view "$m/identity" \
    --source-height 701 --source-fixate --source-smooth --portrait-surface \
    --fabric --samples 12 "$@"
}
crew_view rib --portrait-light front
crew_view eased --portrait-light front --neck-drape
crew_view side --portrait-light left --yaw 15 --neck-drape
```

The [fit](neck_drape.py) estimates rise and taper from the opening. A shared
displacement rounds the sides of the throat, reshapes the curved binding
and lifts its front on inhalation. The adjustment fades on high, narrow
collars to protect the shortest cells. Skin grain and a local colour
adjustment use rest coordinates on both neck materials. These are
procedural estimates. Inspect the colour under the jaw and the hollows
above the binding in each lighting setup. The jaw and facial animation
channels, GLBs and native preview stay unchanged.

For a side window compare the same speech frame in two fresh folders.

```sh
neck_view() {
  folder=$1
  shift
  blender --factory-startup -b -t 1 --python-exit-code 1 --python "$c/look.py" -- \
    "$m/a540.bin" "$m/a/project" "$m/$folder" 21 --samples 12 --portrait-fill \
    --portrait-surface --fabric --neck-drape "$@"
}
neck_view window
neck_view balanced --neck-balance
```

The frontal lighting setup uses a brighter tint in the throat shadow.
A window can reach further under the jaw and leave the neck much paler
than the cheek. `--neck-balance` estimates that lift from two bands of the
baked neck map. It reduces the excess in linear RGB across both skin charts.
The correction stays fixed to the skin as the head moves. Inspect the jaw
in soft frontal light as well, where removing the lift may deepen shadows.
The original swatch is a colour estimate from one portrait.

The [check](check_neck_drape.py) bounds triangle orientation, shading
normals and separation between the rolled rib and other wardrobe panels
across the signed breath. It excludes pairs touching a common sewn vertex.
It also measures the jaw seam at every displayed frame. Remove `--fabric`
from both commands to test the crew adjustment alone. The check leaves
self-contact within each panel and between-frame jaw motion untested.

## Check the bridge

```sh
python3 -B -m unittest discover -s "$c"
node "$c/check-recover.mjs"
for name in atelier hero_skin skin_finish skin_variants groom parting hair_locks hair_breakup brow_fibres eye_glint limbus lip_film perfusion fabric
do
  blender --factory-startup -b -t 1 --python-exit-code 1 --python "$c/test_$name.py"
done
python3 -B "$c/check_mesh.py" "$out/shot.bin"
python3 -B "$c/check_clearance.py" "$out/shot.bin"
python3 -B "$c/check_hair_locks.py" "$out/shot.bin" "$out/actor" --density 0.58
python3 -B "$c/check_hair_breakup.py" "$out/shot.bin" "$out/actor" --density 0.58
blender --factory-startup -b -t 1 --python-exit-code 1 --python "$c/check_shutter.py"
node --expose-gc --max-old-space-size=1768 "$c/portable.mjs" "$out/actor" "$out/shot.bin"
```

[Check hairline coverage](check_hair_breakup.py) compares the fitted shaft widths before and after the pass on a groom with `--detail --parting --fine-locks`. It measures geometric coverage along the forehead. Inspect the images to judge the light transmitted through the hair and the stability of reflections after filtering.

[Clearance](CLEARANCE.md) checks mouth geometry between keys. The mesh check inspects face subdivision and pinned points on the 120 displayed poses. The shutter test uses a small synthetic scene. The Three.js test compares skinning, normals and shape weights to independent static SDK exports at selected frame starts. It reports tangent discrepancies separately. None of these checks establishes photographic realism. The [evaluation plan](../REALISM.md) defines the human comparison still needed.

### Check animated normal maps

Append `--normal-map` to the `portable.mjs` command for a CPU estimate at visible pixel centers. The default comparison and its `tangents` results stay on stock Three.js r187. The [viewer helper](../../../docs/examples/three-tangents.mjs) supplies separate tangent buffers for this diagnostic and leaves the loaded geometry untouched.

For each part with tangent targets, `normalMaps.parts` gives the assisted tangent error across all indexed corners and the number of visible samples. When a normal map is present, `stock` and `assisted` give angular errors in the resulting shading normal against the frozen SDK frame. A zero-length frame has no direction and counts as invalid. Means and maxima are null when there are no valid pixels.

The [probe](normal-map.mjs) uses the frozen perspective camera, triangle positions and opaque depth for both cases. It interpolates the frame and UVs with perspective correction and samples the same loaded texture, transform and strength. All three cases use Three.js WebGL’s tangent-space convention. Riffglass projects the tangent onto the shading plane in its own renderer, so this comparison isolates playback in Three.js. It uses the base texture level and one sample per pixel, up to 2,097,152 pixels. It assumes the presenter stays between the near and far planes. It does not measure final pixel colors, mip filtering, lighting or GPU performance.

### Replay a fitted cast in Three.js

See the [three paired replays](PORTABLE.md) for the six individual results and the command that combines them.
Follow the [portrait setup](../PORTRAIT.md#two-speaking-takes). The measurements
below use portraits baked at `5cd8b50` with `--orbital-support --lower-crease`.
Keep the capture and checker together on the current checkout. For each actor,
start from a fresh output folder.

```sh
set -e
p=benchmarks/presenter
c="$p/cycles"
export OPENBLAS_NUM_THREADS=1
for actor in mara nari simone; do
  ref="$p/portrait/fixtures/$actor"
  m="../$actor-portable"
  mkdir "$m"
  python3 -B "$p/reconstruct.py" "$ref/$actor.png" "$ref/landmarks.json" "$m/identity" --orbital-support --lower-crease
  for t in a b; do
    sed "s/Portrait(\"mara\")/Portrait(\"$actor\")/" "$p/lines/mara-$t.rg" > "$m/$t.rg"
    python3 -B "$p/read.py" "$m/$t.rg" "$m/$t" --identity "$m/identity" \
      --short-vowels --labiodental --tongue-lift --no-player
    project="$m/$t/project"
    node --max-old-space-size=1768 "$c/sample.mjs" . "$project" Mira 540 960 1 > "$m/${t}540.bin"
    node "$c/portable.mjs" "$project" "$m/${t}540.bin" --replay > "$m/$t-replay.json"
    node --expose-gc --max-old-space-size=1768 "$c/portable.mjs" "$project" "$m/${t}540.bin" --normal-map > "$m/$t-portable.json"
  done
  node --input-type=module - "$m" <<'JS'
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const [a, b] = ['a', 'b'].map(t => JSON.parse(readFileSync(process.argv[2] + '/' + t + '-replay.json')));
assert.ok(a.identity && a.line !== b.line);
assert.equal(a.identity, b.identity);
assert.deepEqual(a.models, b.models);
JS
done
mara=../mara-portable
node --expose-gc --max-old-space-size=1768 "$c/portable.mjs" "$mara/a/project" "$mara/a540.bin" --joint-peaks --normal-map
```

`--replay` reads an existing 24 fps motion-key capture and validates its GLB.
It compares Three’s translations, quaternion components and shape weights to
the stored channels, then checks the 120 display times, aligned M/B/P seal
boundaries, blinks, reverse and shuffled seeks, the held end and a restart.
At exactly five seconds the action pauses. Reset and play it again before
seeking. This pass evaluates controls. The separate `--normal-map` run checks
the posed geometry against fresh SDK freezes. Use `--joint-peaks` to sample
the strongest active lower-lip and tongue pitches instead of the usual six
frames. A tied maximum uses the middle matching key, rounded up.

On the three fitted portraits at 540 × 960, Three.js r187 replayed 2,715
stored times across six clips with exact weights. At 720 frame starts the
largest weight difference was 0.00000135. All 33 distinct M/B/P boundaries
across the three first readings had full seal weight. The second line has
no M/B/P. The extra F joint in the first reading changes the exported skin
bindings while the six source model hashes stay fixed within each pair.

Across the usual 36 poses and 13,119,048 indexed corners, the largest position
difference was 0.000055 mm. Stock Three skipped the eight Face tangent targets.
Of 2,930,397 visible Face normal-map samples, 15,220 differed from the frozen
reference by over 1° (maximum 6.25°). With the helper, none did (maximum below
0.000005°). The separate Mara joint check at frames 29 and 38 also passed.
These are CPU geometry and shading-direction checks. They cannot establish
render speed, GPU image parity, lip contact geometry or perceived realism.
