# Periapsis

[Watch the horizontal trailer](../../benchmarks/demos/aphelion/Periapsis.mp4) · [Watch the vertical trailer](../../benchmarks/demos/aphelion/PeriapsisPortrait.mp4)

The last bank comes first. Watch the striped Moon skim the cushion at frame 12. At frame 150 the same impact returns from above, moving more than twice as fast. On the supplied route both shots use the same collision, 51.53% of the way through tick 207. In Eclipse it happens at frame 225.

| Cut | Length | What happens |
| --- | --- | --- |
| [Eclipse](main.rg) | 13 s, 312 frames, 14 shots | Three wins in order, from set-up to separation |
| [Periapsis](periapsis.rg) | 8 s, 192 frames, 12 shots | Flash forward, the one-bank and direct shots, then the full two-bank approach |
| [PeriapsisPortrait](periapsis.rg) | 8 s, 192 frames, 12 shots | The same edit with a rolled camera and wider vertical field of view for 9∶16 |

## Use one recording

From the repository root, install the dependencies with `npm ci --ignore-scripts`. Use Node.js 22 or newer. The [project builder](create-cut.mjs) creates a **new directory** named `orbit-cut`.

```sh
node docs/examples/aphelion/create-cut.mjs orbit-cut
```

If you already captured a completed game with the current build, reuse it instead. Choose a fresh output directory each time.

```sh
node docs/examples/aphelion/create-cut.mjs my-cut --take docs/examples/aphelion/takes/orbit.take
```

The first command captures [the supplied route](route.json) once. The second copies your take byte for byte and skips capture. In both cases the tool appends [the extra source](periapsis.rg) to **a copy** of `main.rg`. This preserves the private camera helpers and the exact `main.rg#Bank` and `main.rg#Touch` event IDs. It checks that the Aphelion and Eclipse fingerprints stay identical before and after the edit. The benchmark then confirms that all three films use the same take digest. Your original project and builds stay untouched.

## Review and deliver

For a first look and isolated stereo tracks, run the following in the repository root. Substitute your own project directory if needed.

```sh
node bin/riffglass.mjs inspect Periapsis --project orbit-cut \
  --frames 12,31,42,60,75,96,135,180 --event-fraction fraction --subject moon --size 272x154
node bin/riffglass.mjs inspect PeriapsisPortrait --project orbit-cut \
  --frames 12,31,42,60,75,96,135,180 --event-fraction fraction --subject moon --size 144x256
node bin/riffglass.mjs render Periapsis --project orbit-cut --audio-only --stems
```

To encode with WebGL, install Chromium and FFmpeg with ffprobe. Add `--chrome /path/to/chrome` if needed. Pair **PeriapsisPortrait** with **`--portrait`** to swap the output dimensions as well as the camera.

```sh
node bin/riffglass.mjs render Periapsis --project orbit-cut --renderer webgl \
  --preset proxy --temporal 2 --shutter 90 --stems --loudness=-16
node bin/riffglass.mjs verify-film build/film/periapsis.proxy.aa1.t2-s90.webgl.video.manifest.json \
  --project orbit-cut --compare
node bin/riffglass.mjs render PeriapsisPortrait --project orbit-cut --portrait --renderer webgl \
  --preset proxy --temporal 2 --shutter 90 --stems --loudness=-16
node bin/riffglass.mjs verify-film build/film/periapsis-portrait.portrait.proxy.aa1.t2-s90.webgl.video.manifest.json \
  --project orbit-cut --compare
```

## Hear the edit

Frames count from zero at 24 fps. The seven attacks line up with six distinct gameplay events.

| Trailer frame | Eclipse frame | Recorded moment | Camera |
| --- | --- | --- | --- |
| 12 | 225 | Rack 3, second bank | Low along the cushion at 0.052× |
| 42 | 108 | Rack 2, bank | Follow the ball through the bounce |
| 60 | 150 | Rack 2, contact | Look across the line of centers |
| 96 | 66 | Rack 1, direct hit | Match the close-up to the overhead view |
| 126, 150 | 189, 225 | Rack 3, both banks | Keep the Moon centered while the compass spins past |
| 180 | 264 | Rack 3, contact | Close the shutter to 18° as the two balls meet |

Solo **take** for the game sounds stretched with the motion. Add **attack** for the original-speed double at each impact and launch, **felt** for friction and **room** for early reflections. The **bow** and **keys** stems keep the score running through the cuts. Each version starts from the same game audio. The short attacks follow the camera, so the stereo mix changes slightly between editions.

## Delivery checks

Both proxies use Chrome 159 with Mesa llvmpipe, a software WebGL renderer, and FFmpeg 7.1.5. The following times include rendering and encoding on a shared Linux host. SSIM compares each decoded frame to its source PNG after the same color conversion used by the encoder. It measures compression fidelity.

| Edition | Size | Time | Mean SSIM | Decoded stereo |
| --- | ---: | ---: | ---: | ---: |
| Landscape | 480 × 270 | 40 min 30 s | 0.985804 | −16.02 LUFS |
| Portrait | 270 × 480 | 28 min 58 s | 0.985872 | −16.01 LUFS |

### Reproduce the measurements

```sh
node --test --test-concurrency=1 test/aphelion-cut.test.mjs
node benchmarks/aphelion-cut.mjs
```

The [landscape verification report](../../benchmarks/demos/aphelion/Periapsis.json) and [portrait verification report](../../benchmarks/demos/aphelion/PeriapsisPortrait.json) include SHA-256 for each MP4, decoded audio levels and image comparisons against every checked PNG. The [tests](../../../test/aphelion-cut.test.mjs) hash both MP4 files in the checkout. To compare your own render, keep its WAV and PNG files until `verify-film --compare` finishes.

The [benchmark](../../../benchmarks/aphelion-cut.mjs) uses a temporary directory unless you add `--project NEW_DIRECTORY`. It times edit planning, motion sampling, master mixing and two isolated stems separately. It samples both required balls on the wide shot and all three contacts, and the Moon in every other shot. Each interval includes half frames and the last 1/10,000 of a frame before the next cut. Margins measure projected sphere edges. They do not predict motion blur or occlusion. The alternate-route test includes a miss, a glancing hit and another rail order.

On a shared Linux host with Node.js 24.22.3, the measurements below are one run on the supplied route. Times are milliseconds, before the WebGL render. Each cut was planned separately and the portrait edition ran second.

| Edition | Plan | Sample motion | Mix stereo | Solo take and attack |
| --- | ---: | ---: | ---: | ---: |
| Landscape | 2,158 | 204 | 1,820 | 170 |
| Portrait | 580 | 104 | 4,323 | 591 |

The supplied route gives 396 sampled times in each edition. The sampled Moon path totals 14.91 m, counting the replay and skipping jumps at cuts. The smallest frame margin is 14.58% horizontal and 12.59% vertical. The mixer emits 384,000 stereo sample frames. A test checks all ten recorded attacks against the new score at the exact source times. The largest step at a cut on the isolated game stem is one unit on a signed 16-bit scale.

### Comparing recordings

The two archived proxies share one capture. The archived Eclipse master used the same route on an earlier engine build, which wrote a different game version into its 11,770,198-byte take. Comparing the original files showed that **only this field changed**. The `channelsSha256` value covers the scene, poses, textures, binding, clock, events, schemas and audio. The project builder computes it after removing the top-level `version` property from the parsed take and serializing the remaining object with `JSON.stringify` plus a newline. It still enforces the current game version before editing.

| Recording | SHA-256 |
| --- | --- |
| Earlier Eclipse capture | `4838d9dded1e99e50801d93e6c570537dc30c4e4a13fe484aba7d3ba8a4920c4` |
| Shared trailer capture | `722a7c77ee2e5cba771d0e68cb54b937467ac3a4067ed730069c39f3d3a97a79` |
| Channels in either capture | `3eeaaa788319a9e6f004b872f19cd5b21eee23c356b0a14fb6ff1f2292da904c` |

### Limits

The edit requires three successful racks and the original, audible stage recording, including the runout after the final impact. It uses constant speeds within shots, with abrupt changes on the cuts. Stereo and framing measurements on another route will vary.
