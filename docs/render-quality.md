# Choose film resolution and sampling

Render a small proxy for review, then select a delivery resolution and sample count for the final export. Use `--check` with any render request to see its effective settings and estimated work without writing artifacts or opening a browser.

```sh
riffglass init exposure-study --template stage
cd exposure-study
riffglass render KineticSignal --preset proxy
riffglass render KineticSignal --preset 1080p --spatial 2 --temporal 4 --check --json
riffglass render KineticSignal --preset 1080p --spatial 2 --temporal 4
```

| Preset | Landscape | With `--portrait` |
| --- | --- | --- |
| `proxy` | 480 × 270 | 270 × 480 |
| `1080p` | 1920 × 1080 | 1080 × 1920 |
| `4k` | 3840 × 2160 | 2160 × 3840 |

Use `--size 1280x720` for custom dimensions. With no sizing option, render uses 640 × 360, or 360 × 640 in portrait. In Studio, choose **Delivery** and **Sampling** to see the frame count, raster workload multiplier, and dimensions next to Render. The live monitor samples the selected timeline frame at its starting timestamp.

The JSON estimate gives the half-open frame range, output settings, scene evaluation count (`work.subframes`), and `work.rasterPixels` across all subframes before cache reuse. `work.rgbaBytes` is the uncompressed size of the final picture sequence. A `--frame` estimate includes every exact exposure timestamp as a rational number of seconds. Time depends on the project, machine, and encoder. At 1080p with 2× spatial and four shutter samples, the 150-frame Kinetic Signal edit uses 600 scene evaluations and **4,976,640,000 raster pixels**, 16× the single-sample workload.

## Set a render budget

Kinetic Signal’s five seconds cost **19,440,000** sample pixels at the proxy preset. With `--preset 4k --temporal 32` the same 150 frames cost **39,813,120,000**. To catch that 2,048× jump before a render, try these commands in the stage project.

```sh
riffglass render KineticSignal --preset proxy --budget frames=150,samplePixels=20000000 --check --json
riffglass render KineticSignal --preset 4k --temporal 32 --budget samplePixels=20000000 --check
```

The second command stops with `RG442` and names every exceeded limit. Remove `--check` to render under the same caps. To share limits with Studio, MCP jobs and batch variants, add a top-level `"renderBudget": { "frames": 150, "samplePixels": 20000000 }` to `riffglass.json`. Each delivery checks the lower of the project and request limits for each key. Supply at least one nonnegative safe integer. Zero is useful for ruling out tracing or audio. A misspelled key fails validation.

```js
import { openProject } from 'riffglass';

const film = openProject('.').film('KineticSignal');
const options = { range: [36, 42], preset: 'proxy', temporal: 2,
  budget: { frames: 6, samplePixels: 1600000 } };
const plan = film.estimate(options);
console.log(plan.range, plan.selectedDuration, plan.usage, plan.limits);
const { sequence } = film.deliver(options);
```

The example writes six PNGs with **1,555,200** sample pixels. A single `frame` or half-open `range` writes pictures only, or a WAV with `audioOnly: true`. A named `shot` and a whole film include synchronized sound. `--png-only` skips the MP4 and keeps the WAV. The [SDK](javascript-api.md) accepts the same selection and budget for browser delivery. The standard MCP tool `riffglass_render_estimate` uses project limits.

| Key in `usage` and `limits` | What counts |
| --- | --- |
| `frames`, `durationMs` | Selected frame slots and their timeline span rounded up to whole milliseconds, including audio-only and GLB requests. The last slot stops at the authored end. `selectedDuration` gives exact seconds. |
| `framePixels`, `subframes` | Output width × height per picture, and selected frames × temporal samples for pictures. Animated GLB exports count evaluated poses in `subframes`. |
| `samplePixels` | Raster grids across time samples, spatial supersampling and aperture views, including visible insets at their rounded sizes. Adds the first grid of each inset to `work.rasterPixels`. A layer just starting a fade can count before it contributes color. |
| `primaryRays`, `causticPhotons` | Traced primary samples and emitted photon budgets. Aperture sampling is part of each path. Secondary rays, shadows, postprocessing and GPU MSAA are outside the estimate. |
| `audioFrames` | Stereo sample frames across master and stems at 48 kHz. Loudness normalization reserves up to six additional full-film passes (`analysisFrames`), even for an excerpt. `sampleRange` and `pcmBytes` describe the actual output audio. |

[Animated GLB](formats.md#animated-scenes) exports now charge `usage.subframes` even at the default sampling rate. Earlier versions reported zero. For N displayed frames and S subdivisions the cost is (N − 1) × S + 1 scene evaluations. A 24-frame selection at four subdivisions uses 93 evaluations. The held endpoint reuses the last pose. A static `--glb --frame` still uses zero subframes. Neither mode charges raster pixels.

Estimates read and evaluate the project without launching a renderer or writing output. Delivery checks the full selection before cache reuse, workers, browser startup or custom frame callbacks. Custom renderers are charged the declared scene schedule. Their internal work is unknown. Each batch variant and retry is checked independently. Queued jobs still record their status and batch reports can include rejected variants.

These are local delivery limits. They do not cap aggregate batch work, evaluation time, memory, disk space or an external process. A project owner can change the limits. Reopen the SDK project after editing its manifest. Contact sheets, framing, Studio previews and in-memory methods such as `framePng` and `sound` have separate rules.

[Tests for schedules, limits and retries](../test/render-budget.test.mjs)

## Check the framing

Use `framing` to spot a camera passing through scenery or a character disappearing behind it. The command reads the 3D base track without drawing pictures or writing a build. Select one `--frame`, `--shot` or half-open `--range` as for `render`. Set the final aspect with `--size`, `--portrait` or `--preset`. This example uses the [Pelagic project](examples/pelagic/) after capturing the swim.

```sh
riffglass framing Homewater --subject guide --stride 12
riffglass framing Homewater --subject guide --shot passage --clearance 0.5 --json
riffglass framing Homewater --subject guide --preset 1080p --check
riffglass framing Homewater --subject guide --margin 0.05 --portrait --preset 1080p --json
```

`--stride N` samples the first frame and then every Nth frame. The default is every frame. `--check` exits with status 1 if any sampled frame has a flag. Plain output groups affected samples by shot and obstacle. JSON includes all samples.

| Flag | What to check |
| --- | --- |
| `clearance` | A surface lies closer than `--clearance` metres along the camera's forward axis. The default is 0.25 m. Even geometry clipped by the 0.05 m near plane counts for this test. Set 0 to disable it. |
| `margin` | The posed subject crosses an edge of the requested composition or the camera's depth range. See `subject.extent.outside`. |
| `missing` | The requested object ID is absent in this frame, possibly due to a visibility edit. |
| `missing-part` | The subject is present but has no triangles with the requested part key. |
| `sparse` | Only one to three rays reached the selected part in isolation. Review the image. |
| `unsampled` | The subject alone covered no samples. Check for a small, offscreen or clipped subject. |
| `blocked` or `mostly-blocked` | Other objects or sibling parts cover all or more than half of the on-screen subject samples. See `subject.blockers` for names and counts. |
| `no-camera` | The base clip has no 3D camera. Select a 3D shot when checking a mixed edit. |

The test casts a 65 × 37 grid (37 × 65 in portrait) from the centre of the lens at the frame time. It follows tracks, game motion, bones and roll. It measures the model's actual silhouette, so a prop with an offset pivot still counts. `subject.anchor` is the projected object origin measured from the top left in fractions of the picture. It can lie outside the picture and is omitted behind a perspective camera. `coverage` is the visible fraction of the whole grid. `visibility` divides the visible samples by the number the same model would cover alone, or is `null` if no rays touch it. Cropping can reduce coverage even at 100% visibility.

Add `--margin 0` to check for crops or `--margin 0.05` to keep 5% of the picture width clear on each side and 5% of its height at the top and bottom. Supply `--subject` and a fraction from 0 up to, but excluding, 0.5. A close-up can intentionally fill the frame, so the check is optional.

The margin check projects every corner of the posed triangles before clipping or occlusion. It catches a narrow antenna even if the visibility grid misses it. `subject.extent.rect` gives normalized left, top, right and bottom edges relative to the top-left corner. Values can extend outside the picture. `depth` gives the nearest and farthest depths in metres. The camera accepts 0.05 to 50,000 m. A perspective subject touching or crossing the eye plane has no finite rectangle and trips the near edge. The test compares full precision before rounding the report to six decimals.

An offscreen pole can make a whole sign fail the margin check on every frame. Give the raised lettering its own key with `.namedPart("face/letters")`. Supply both the scene object ID and that exact key.

```sh
riffglass framing Film --shot push --subject post --part face/letters --margin 0.02 --check
riffglass inspect Film --frames 20,21 --subject post --part face/letters --json
```

`--part` selects every piece with this key on the subject. It enables a zero margin by default. The projected extent, coverage and visibility refer to the selected geometry. Other objects and even other parts of the same object can occlude it. The report names each blocker by object and by part when available. The anchor and depth still describe the object origin. Clearance still uses the whole scene.

Check [a timed requirement](javascript-api.md#check-lettering-in-a-shot) over its intended frame range. A part with one to three silhouette hits gets a `sparse` flag because one ray changes the fraction by more than 25 percentage points. Both `sparse` and `unsampled` give `visibility: null`. Use the raw counts, the projected extent and a close look at the picture. Increasing the delivery size at the same aspect does not add rays.

This is a geometric check. It treats every triangle as opaque and two-sided. It ignores reflections, atmosphere, focus blur, shutter motion, captions and overlays. Thin obstacles can fall between rays. Use a rendered proxy to judge the finished composition.

## Light bouncing between objects

Use [path tracing](path-tracing.md) to let an emissive panel light a room or to reflect one moving object in another. A scene shot or a captured 3D window can opt in with `.pathTraced(samples = 32, bounces = 3)`. Its ray budget includes the aperture. Preflight reports primary rays separately from raster lens views.

For compositing, [`--exr`](path-tracing.md#linear-openexr-plates) writes linear 32-bit float plates from traced shots. `--passes` also records depth, normals, albedo and Cryptomatte.

## Depth of field

![A sharp enamel moon in front of the dial at the start of Meridian](examples/meridian.jpg)

In [Meridian](examples/meridian.rg) the foreground moon stays sharp for a second. Focus then travels to the dial of a brass orrery. Try frames 0, 48 and 95. Copy the example over the stage project's `main.rg`, then run `riffglass render Meridian --preset proxy --frame 48 --check` and remove `--check` to draw it. Run `riffglass render Meridian --audio-only --stems` to hear the score and its separate music and bell tracks without rendering any pictures.

The camera rolls from −3° to 2.5° as it moves. Both globes have a clear top layer. For a full HD WebGL export use `riffglass render Meridian --preset 1080p --renderer webgl --chrome /path/to/chrome --stems --loudness=-16`. The 96 frames at 24 fps require 3,072 aperture views in this configuration.

| Control on a scene shot or a captured stage window | What it does |
| --- | --- |
| `.withLens(0.08m, focus = 3m, samples = 16, blades = 6)` | A perspective thin lens with an 8 cm aperture diameter and a focus plane 3 m down the optical axis. A larger opening gives a narrower zone of sharp focus. Use 0.001–5 m diameter, 4–128 samples and 3–16 blades. The default is 16 samples with a round opening (0 blades). |
| `.withLens(0.08m, samples = 16, sampling = "joint")` | Share a set of aperture samples across the frame's shutter times. The default `"perPose"` repeats the full set at each time. |
| `.withLens(0.08m, smooth = false)` | Keep the raw sample average. By default a depth-guided filter smooths the gaps between aperture samples on blurred surfaces. At macro distances the filter allows a standard deviation of up to 24 output pixels. Five depth probes protect focused edges. Use more samples for bright pinpoints far outside focus. |
| `.withLens(0.04m)` | Focus at the camera target, including any `aimedAt` move. Omitting the lens entirely keeps pinhole rendering. |
| `.withFocus([focusKey(1s, 2m), focusKey(2s, 6m, "linear")])` | Pull focus independently of framing. Requires a lens. Supply 1–64 increasing times and distances of 0.05–50,000 m. The later key sets easing as on `viewKey`. Trimming and retiming preserve the focus assigned to each picture. |
| `.focusedOn("cargo", lift = 0.2m)` | Focus on a named object's world position plus vertical lift, even off-centre. If it disappears or moves behind the near plane, use the lens's original distance or target. Of subject and key focus, the last call wins. Setting a new lens resets both. |

The software, WebGL2 and WebGPU film paths move the eye across the aperture and shift each projection to keep one plane fixed. This exposes details behind out-of-focus foreground edges. The pattern is deterministic at every timestamp. Each subview sees real geometry, occlusion, mirrors and sky. The renderer averages the finished views in linear sRGB before adding captions. Highlights are tone mapped per view, so this is an SDR resolve. The default filter estimates the projected size of one aperture sample from up to five depth probes, protects a one-pixel band around focused edges, and bounds its Gaussian width to five pixels. The probes use the nearest surface with opacity at least 0.5. Reflections, transparent layers and partially occluded edges may need more samples or `smooth = false`. Wide blurs can still show individual samples. See the [aperture comparison](benchmarks/README.md#aperture-reconstruction).

`render --check` reports `work.lensViews` for lens shots inside the requested frame range, including visible insets. `work.rasterPixels` includes extra aperture views at their own raster sizes. The estimate excludes depth probes, shadows, mirrors and bloom. A 16-sample lens and four shutter times use 64 views in the default `"perPose"` mode. With `sampling = "joint"`, each pose uses `ceil(16 / 4)` views for 16 total. With 17 samples the same shot takes 20 views. Each time receives equal weight. Nondivisible counts round up to the next multiple of the number of shutter times.

The joint mode interleaves the same equal-area aperture pattern across time. The depth filter still protects focused edges using the full aperture. Motion, parallax and rapid focus changes can expose a point of light to only a few rays, leaving visible gaps or streaks. Raise `samples` or switch back to `"perPose"` in that shot. Path-traced clips already integrate pupil position per ray and ignore this raster setting.

In the [lens test](../test/lens.test.mjs) at 160 × 96 with four time samples, the 16-view joint result differs from the 64-view reference by a mean of 0.006 RGB levels for the fixed view and 0.090 for the moving camera (0–255). The worst moving pixel differs by 19 in one channel. These measurements describe this fixture. View counts exclude other work, so timing reductions depend on scene and machine.

[Sidereal](sidereal.md) uses a seven-bladed iris and a moving strip light for two watch close-ups. Its source shows how to share lens samples across the shutter and cut to a pinhole view.

## Spatial and temporal sampling

`--spatial 2` renders at twice the delivery dimensions on each axis, then resolves each 2 × 2 block to one output pixel. `--temporal 2` through `--temporal 32` evaluate each frame over a shutter interval. The default is 180° with multiple shutter samples. Set `--shutter 360` to expose over an entire frame period. For raster and layered frames both controls use a premultiplied-alpha box average in linear sRGB before resolving straight-alpha RGBA8. Both delivery paths accept up to nine million raster pixels per explicit sample. With `--renderer webgl`, the browser still applies its reported MSAA profile to each sample. It resolves the shutter before encoding a single PNG per frame. Frames with layered pictures or textured chase shots keep the same sample grid and shutter times on the software path. [sRGB transfer functions](https://www.w3.org/TR/css-color-4/#color-conversion-code)

For a [traced shot](path-tracing.md#clip-controls) with one display transform and no layer, the shutter integrates scene-linear light before denoising, bloom, tone mapping and captions. Temporal samples share one stratified sequence. On a stationary shot, eight shutter poses at four paths each match a single exposure at 32 paths. Spatial supersampling still resolves the final displayed image.

The exposure starts at frame index divided by fps. Its end is the earlier of the shutter close and the next visible edit boundary, including inset starts, stops, and cuts, and burned cue changes. Sample `j` of `N` is at `(2j + 1)/(2N)` of that half-open exposure. Each subframe uses the authored scene seeds and a fixed spatial grid and shutter phase. A single temporal sample uses the frame start. Verified PNG checkpoints distinguish dimensions and sampling settings. A preset or sampled delivery uses a distinct filename, and the manifest records its effective quality settings.

Use **Resume** in Studio or `riffglass_job_resume` in MCP after an interrupted delivery. The new attempt checks the saved plan and reports the number of verified frames it reused. [Job recovery](mcp.md#resume-a-job)

![Kinetic Signal frame 44, with a single sample on the left and supersampling and shutter averaging on the right](media/kinetic-exposure.png)

```sh
riffglass render KineticSignal --preset proxy --frame 44 --json
riffglass render KineticSignal --preset proxy --frame 44 --spatial 2 --temporal 8 --shutter 360 --json
```

## Reuse frames after a cut changes

Render a full film on the software renderer. Change one camera in a [shot plan](javascript-api.md#cut-between-views-of-the-same-model), then render to the same project at the same size and sampling settings. `reusedFrames` counts all pictures that skipped drawing. When present, `reusedFromRevision` tells how many of those came from unchanged shots in an earlier render. A new sequence still gets its own PNGs and checksums. Audio, encoding and manifest checks run against the requested edit.

A shot can move by a whole number of frames and keep its pictures. A fractional shift changes its local sample times. Changing a shared dependency such as the model can invalidate every shot. A new frame rate, engine or runtime also makes the previous index ineligible.

Eligible full software PNG and movie renders have 2–32 named shots, at most 7,200 frames and up to 1 MiB of encoded source. There are two supported forms.

- An explicit sequence of named 3D clip constants. Changes to a constant invalidate the shots that depend on it.
- [Recorded stage windows](../benchmarks/second-bell/REUSE.md) from one literal `takeFile` input. The windows may be composed or scored if each named shot still spans exactly one segment. Reuse checks the recording bytes, exact local sample times, selection, camera and lighting settings. This includes lens sampling, focus targets, every focus key, exposure and tone mapping. A focus key between frame starts can change a shutter sample. Editing it redraws the affected shot. Changing a recording at the same path invalidates every window. A sound-only edit can keep every picture. Excessively large time values and recipes fall back to ordinary rendering.

Layers, captions, other imports, replacement meshes, shaped lettering, baked textures, traced shots and partial deliveries skip cross-revision reuse. A successful full pass that started with no saved frames for that revision can publish one small index per export and profile under `build/_frames`. Missing or damaged data causes a redraw. Keep the cache local and trusted. Clear it when receiving a project from someone else.

## Shutter angle by shot

A long exposure draws the arc of a spinning record. A short one brings the lettering back into focus. To keep both in the same edit, call `.withShutter(36deg)` on a 3D shot or an interpolated game window. To change the angle during a shot, use `.withShutterTrack([shutterKey(0s, 0deg), shutterKey(1s, 270deg, "linear")])`. Half a second in, that exposes 135° of a frame, or 1/64 second at 24 fps.

[**Slip**](examples/runout/README.md#change-the-shutter-during-a-shot) shows three turns under the same light, with the shutter opening from 0° to 360° and closing again.

![The same label as shutter angle increases from 0° to 180° to 360°](examples/runout/shutter.png)

```riffglass excerpt=examples/runout/main.rg
    let study = sceneShot(stage, 5.4s).withShutterTrack([
        shutterKey(0s, 0deg),
        shutterKey(1.8s, 180deg, "linear"),
        shutterKey(3.6s, 360deg, "linear"),
        shutterKey(5.2s, 0deg)
    ])
```

- Supply 1–64 keys at increasing, nonnegative times in the clip as edited. Keys follow later trims and speed changes. Each incoming key sets the easing with `"linear"`, `"in"`, `"out"` or `"inOut"` (default). Values hold outside the keys.
- Use `--temporal 2` through `--temporal 32` for delivery. A single sample always shows the instant at frame start. At 0° all samples share that instant while joint lens sampling can still visit different parts of the aperture. At 360° exposure can last the entire frame.
- One shutter exposes the composite. The base shot sets the angle at frame start, rounded to a millionth of a degree. Inset edits can shorten the interval. Inset angles have no effect. Shots without an authored angle use `--shutter` or 180°.
- Check one frame with `--frame 12 --check --json` and your temporal settings. For a film with authored shutters, `quality.shutterTrack` is true and `frameShutterDegrees` gives the selected angle. `quality.shutterDegrees` is the fallback. `sampleTimes` gives the actual times in seconds after clipping at cuts.

For fine lettering or thin spokes, [compare 8, 32 and 256 samples](benchmarks/README.md#motion-blur-on-a-spinning-record). In five moving frames of *Slip*, 32 samples cut linear-light RMS error by 67% over 8. The test uses 256 samples as a convergence reference.

## Rendering on several processor cores

The software film renderer draws its first missing frame, and when the rest would take more than about three seconds it shares them among worker threads: one fewer than the machine's cores, up to 8. Each worker loads the project from disk and draws frames; the command itself writes every file, so the frames, cache and manifests are the same bytes as a render on one core. Set `RIFFGLASS_RENDER_WORKERS` to choose the number of workers; `1` turns sharing off. A project held in memory with unsaved edits (Studio or an MCP session with an overlay) is drawn on one core, because a worker would load different code. On an 8-core Linux machine, 60 lit 1920×1080 frames with a shadow-casting spot and bloom took 136 s on one core and 29 s shared, one run each. A `--renderer webgl` delivery shares the frames WebGL does not draw (titles, layered pictures) the same way, and encodes its PNGs on browser worker threads.

### Choose a Linux WebGL driver

Headless Chromium normally renders in software on Linux. `RIFFGLASS_GPU=1` requests the graphics card through Vulkan. If you have CPU cores available, `RIFFGLASS_GPU=mesa` asks Chromium to draw WebGL2 through Mesa llvmpipe. It runs without a display or discrete GPU. On Debian 13 this needs `libegl-mesa0` and `libgl1-mesa-dri`. For example, from the repository root run

```sh
RIFFGLASS_GPU=mesa node bin/riffglass.mjs render Counterlight \
  --project docs/examples/counterlight --renderer webgl \
  --preset 1080p --frame 0 --temporal 4 --shutter 116 --json
```

Read `renderer.device` and `renderer.samples` in the result. If Chromium cannot confirm llvmpipe, delivery reports `RG408`. Remove the environment setting to use automatic selection. The Mesa option applies only to Linux WebGL. It leaves WebGPU, game players and [path tracing](path-tracing.md) unchanged.

Each driver selection has its own saved browser profile. Changing devices can change edge pixels, shader rounding and the cost per frame. Keep the same driver for all frames of a film. Mesa's `LP_NUM_THREADS` controls its raster workers. `RIFFGLASS_RENDER_WORKERS` controls Riffglass software frames.

To time both drivers on the same shots, run `npm run benchmark:linux-webgl`. Check [the per-shot image differences](benchmarks/README.md#linux-webgl-drivers) before choosing a driver. Results depend on your CPU, Chromium and scene.

## Verify delivery and use it from an agent

The test fixture places a 120 ms hard cut in a 10 fps edit. For frame 1, the four 180° shutter samples land at **102.5, 107.5, 112.5, and 117.5 ms**. The moving marker softens while the black background stays black. The following frame shows the red background. Rendering out of order and repairing a damaged frame gives back the same PNG bytes. [Fixture and decode checks](../test/render-quality.test.mjs)

During MP4 export, FFmpeg hashes each compressed PNG as it reads the sequence. Riffglass compares those SHA-256 values with the frames accepted by the renderer, in order. A missing picture, a damaged PNG or even a different valid picture stops delivery before it can replace the existing MP4 or WAV. Run the command again to rebuild any failed checkpoints. The [interruption tests](../test/frame-input.test.mjs) exercise all three cases.

MP4 delivery uses system FFmpeg with libx264, the `colorspace` filter and the `framehash` muxer. It converts the sRGB frame transfer to BT.709 and encodes limited-range 8-bit 4:2:0. FFprobe checks all three preset dimensions, decoded frame counts, the color tags, and stereo 48 kHz AAC-LC. The gray-card fixture also reads the decoded luma of an sRGB `#808080` patch and checks it against BT.709's expected code value of 115. [FFmpeg color conversion](https://ffmpeg.org/ffmpeg-filters.html#colorspace) · [FFmpeg libx264 encoder](https://ffmpeg.org/ffmpeg-codecs.html#libx264_002c-libx264rgb)

Call `riffglass_render_estimate` on a read-only MCP session with the same `target`, `preset`, `spatial`, `temporal`, `shutter`, and optional frame range as the planned render. Include the fingerprint from `riffglass_check` to require the inspected source revision. With jobs enabled, send those render settings to `riffglass_job_start` with `kind: "render"`. Batch specs accept the same picture settings per edition and expose work in `actual.work`. [MCP job protocol](mcp.md#build-import-capture-and-render) · [Batch variants](batch.md)

## Check the finished movie

```sh
riffglass render KineticSignal --preset proxy --stems --loudness=-16
riffglass verify-film build/film/kinetic-signal.proxy.video.manifest.json
riffglass verify-film build/film/kinetic-signal.proxy.video.manifest.json --compare --json
```

Pass the `manifest` path returned by a successful MP4 delivery. `verify-film` reads the files and never renders or edits the film. It works even when the source project has changed. Keep the manifest, MP4, WAV, stems and subtitle files at the same relative paths under `build`. It checks each recorded byte count and SHA-256, probes the H.264 and AAC-LC streams, and decodes every picture and sound with the installed FFmpeg and FFprobe. It rejects unexpected frame or sample counts, broken timing, wrong dimensions and missing limited-range BT.709 tags. These checks establish consistency with the supplied manifest. Keep a trusted copy of that manifest to establish provenance.

The report separates the WAV master from the decoded stereo stream. Each gets its own integrated loudness in LUFS and four-times oversampled true peak in dBTP. The AAC decoder returns floating-point samples, so peaks above full scale remain measurable. `clippedSamples` counts those excursions. `samples` is the WAV length per channel, `containerSamples` comes from the AAC edit list and `decodedSamples` includes any padding returned by the decoder. The meter and signal-to-noise ratio use the common samples. An edit list can round by up to 1 ms. A null loudness means silence or less than 400 ms of measurable programme. A null SNR means zero reference energy or zero error.

With `--compare`, retain `build/_frames` too. The check streams one PNG at a time, verifies each checksum and compares the ordered sequence digest with the manifest. FFmpeg applies the same alpha handling and sRGB to BT.709 conversion used for delivery. The reference and decoded pictures are compared in 8-bit 4:2:0. `meanSSIM` is mean frame structural similarity. `psnrDb` uses the mean squared error across the film. A null PSNR means zero measured error. `worstSSIM` and `worstPSNR` are absolute zero-based frame numbers, including for named shots. Review those frames for compression artifacts. These scores describe encoding loss and cannot judge the scene, lighting or edit.

The command fails for invalid or damaged files. It returns warnings separately for playback risks and older manifests with missing comparison metadata. Choose acceptance thresholds for your own mix and content. The [JavaScript interface](javascript-api.md#render-and-verify-a-film) returns the same report. See [measured deliveries](benchmarks/README.md#checking-encoded-movies) for three full-HD examples.
