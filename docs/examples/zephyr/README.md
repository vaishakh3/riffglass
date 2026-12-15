# Zephyr

A paper glider, a desk fan and three brass hoops. Fly the afternoon post over the counter, then turn your delivery into **First Class**, a ten-second short with eight shots and six audio stems.

[**Watch First Class** · 10 s · 1080p · stereo](https://raw.githubusercontent.com/vaishakh3/riffglass/main/docs/benchmarks/films/FirstClass.mp4)

![A folded airmail glider over the sorting desk in Zephyr](title.jpg)

## Inside the film

At frames 48, 108 and 168 the glider crosses a hoop on a chime. At frame 204 it reaches the desk one beat early. The [project at render time](https://github.com/vaishakh3/riffglass/tree/b05a028731ba54b7d471f4b97c5150ec33c42387/docs/examples/zephyr) includes the exact controls for that 1,484-point flight.

The [encoded film check](https://github.com/vaishakh3/riffglass/blob/main/docs/benchmarks/films/FirstClass.json) compared all 240 frames with the source images. Mean SSIM was 0.996221, with a minimum of 0.994179 at frame 95. The 48 kHz mix and decoded audio matched in duration at 480,000 stereo sample pairs. The decoded result measured −16.01 LUFS with a true peak of −2.62 dBTP. These numbers describe encoding fidelity.

The WebGL2 renderer used Chromium 159 and Mesa llvmpipe on shared Linux CPUs. Eight shutter samples per frame gave 1,920 lens views and 3,981,312,000 raster pixels before multisampling. A host interruption split the render. On restart the renderer reused 111 frames. All 111 earlier checksums also matched after delivery. The final comparison verified the ordered digest of the complete sequence.

## Play with one button

For an installed package, start with the [archive instructions](../../install.md#try-a-glider-or-a-turntable). From the repository root with Node.js 22 or newer and the development dependencies installed, create a new project.

```sh
node docs/examples/zephyr/create.mjs MyZephyr
node bin/riffglass.mjs build Zephyr --project MyZephyr
```

Open `MyZephyr/build/play/zephyr.html` offline. Hold **Space**, **↑**, **Lift** or the picture to rise. Release to dip. The fan helps most just after launch. Let go a little before the top of the first hoop. Start climbing again before the second chime.

Each hoop pays up to 500 points for passing through the middle. The target is the central 130 mm. After a miss, release and press again. Deliver the letter on your first attempt with at least 1,400 points for the **First class** grade.

## Film a delivery

Try the [sample route](flight.json) or finish a game and download your inputs from **Saves & recording**. Use the same game build and record from the start through the result screen. For your own take, put the JSON file inside `MyZephyr` and replace `flight.json` below. The edit skips failed flights. A recording without a completed delivery cannot make this cut.

```sh
node bin/riffglass.mjs capture Zephyr --project MyZephyr --input flight.json --out takes/post.take --compact
node bin/riffglass.mjs inspect FirstClass --project MyZephyr --subject letter --frames 48,108,168,204
node bin/riffglass.mjs render FirstClass --project MyZephyr --audio-only --stems
```

Install FFmpeg and Chromium for the full film. Add `--chrome /path/to/chrome` if needed. To estimate work before rendering, append `--check`.

```sh
node bin/riffglass.mjs render FirstClass --project MyZephyr --renderer webgl --preset 1080p \
  --temporal 8 --shutter 108 --stems --loudness=-16
```

Find the MP4, 48 kHz WAV and stems in `MyZephyr/build/film`. Solo `flight` to hear the recorded game changing speed. The brighter `bells` layer follows the glider in space. `paper` adds the rush of air and two creases at touchdown. `harp`, `reeds` and `room` carry the melody and reflections through the cuts.

## How to cut a flight to music

The [game and edit](main.rg) share an exact clock. The game runs at 30 ticks per second. Each crossing stores its fraction of a tick and vertical offset. The editor takes a 350 ms window centered on that instant, stretches it to one second and points the lens at the recorded height. Four tracking shots fit the gaps. The last shot stays with the letter as it comes to rest.

The tune has five beats per bar. The bells land on beat five of the first three bars. The final note arrives one beat early. Frame numbers below start at zero.

| Cue | Time | Frame at 24 fps | Sample at 48 kHz |
| --- | ---: | ---: | ---: |
| A4 | 2 s | 48 | 96,000 |
| C♯5 | 4.5 s | 108 | 216,000 |
| E5 | 7 s | 168 | 336,000 |
| A5 | 8.5 s | 204 | 408,000 |

In `peal`, change the two eye positions to move around a hoop. In `lilt`, change the plucked notes. Recapture only when the game changes. The [room](room.rg) reuses five modules from [Workshop](../../workshop.md), including its spinning fan. The [paper](glider.rg) gets its folded cross section and stripes from geometry. The [post office models](mail.rg) share a small palette and millimetre coordinates.

## Bring the post office into another scene

Build a single model from the same checkout. For example, open the mail rack in Blender and move the front envelope as a group.

```sh
node bin/riffglass.mjs build Outbox --project MyZephyr --editable
```

The GLB lives at `MyZephyr/build/models/outbox.glb`. Omit `--editable` to combine parts into one mesh. All six exports use metres and +Y up. The game uses lighter versions of the rack, stamp and scale.

| Target | File under `build/models/` | Triangles | Parts | Material slots |
| --- | --- | ---: | ---: | ---: |
| Letter | airmail.glb | 320 | 6 | 6 |
| Bell | hoop.glb | 1,152 | 1 | 1 |
| Stamp | stamp.glb | 1,210 | 8 | 9 |
| Outbox | outbox.glb | 1,623 | 10 | 16 |
| Parcel | parcel.glb | 800 | 4 | 6 |
| Scale | scale.glb | 2,280 | 11 | 12 |

`Letter` is the folded glider. `Parcel` is the printed envelope. In Three.js, look up `material.userData.riffglassPart` for the authored ID. The loader can strip slashes from node names. In an editable Outbox, `front/paper`, `front/border`, `front/postage` and `front/address` belong to the `front` group.

Both export modes loaded in Three.js r187 and Blender 4.3.2 with all 7,385 triangles, 40 named parts and 50 material slots. The Khronos validator reported no errors or warnings. Each set had 15 informational notices for UV coordinates on materials without a bound texture. From a checkout with the development dependencies installed, run `node scripts/check-zephyr-models.mjs MyZephyr` to repeat the validator and Three.js checks.

## Repeat the checks

Use the source checkout and development dependencies for these commands.

The [flight tests](https://github.com/vaishakh3/riffglass/blob/main/test/zephyr.test.mjs) cover lift, scoring, saves, retries, clearance and the three desk contacts. The [film tests](https://github.com/vaishakh3/riffglass/blob/main/test/zephyr-film.test.mjs) check both the 1,484-point example and a higher arrival after a miss. Across 240 frames the sample flight kept at least 11.74% of the picture clear to the nearest edge. None of the glider’s sampled rays were blocked on a 57 × 31 grid. This checks the posed geometry at frame starts. Tiny obstructions, defocus and shutter blur need visual review.

```sh
node --test test/zephyr.test.mjs test/zephyr-film.test.mjs
node scripts/check-zephyr-player.mjs --out build/zephyr-checks
node scripts/check-zephyr-player.mjs --mode webgpu --out build/zephyr-checks
```

The 2,110,700-byte standalone HTML reached 1,484 points and five sound starts on both WebGL2 runs. WebGPU reached 491 points and two sounds at tick 54. These results used Chromium 159 on Linux.

The [browser check](https://github.com/vaishakh3/riffglass/blob/main/scripts/check-zephyr-player.mjs) uses Playwright and Chromium with SwiftShader, offline and on a controlled clock. It tests keyboard and emulated portrait touch input through all 224 ticks on WebGL2, then the first bell on WebGPU. Use `--mode touch` or `--mode keyboard` for one flight. The check covers score, sound starts, HUD visibility, pause, release and downloaded inputs. It does not measure physical device speed.
