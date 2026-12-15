# Les Heures

![A green lacquer flacon, a gold stopper and raised Néroli lettering against an amber sun](examples/solstice-campaign/key-art.jpg)

[Watch Golden Hour at 720p](benchmarks/demos/solstice-campaign/golden-hour-720p.mp4) · [Compare the original and revision](benchmarks/demos/solstice-campaign/revisions.mp4) · [Edit the brief](examples/solstice-campaign/brief.rg)

A moving strip light picks out the flutes of a gold stopper. The camera rolls toward the embossed seal. On the low note, it cuts wide to a brass bead circling the bottle.

Every scene and note comes from [Riffglass source](examples/solstice-campaign/main.rg). Change one name to recut both the label and the freestanding title. Choose a silhouette to reshape the waist, shoulders and brass bands together.

## Try it

Run these commands from a checkout after `npm ci` with Node 22 or newer. Use a **new** project directory. Film delivery needs FFmpeg 4.4 or later with libx264 and AAC. Verification uses FFprobe.

```sh
node docs/examples/solstice-campaign/create.mjs hours
node bin/riffglass.mjs check Campaign --project hours
node bin/riffglass.mjs build Flacon --project hours
node bin/riffglass.mjs render Campaign --frame 94 --size 640x360 --project hours
node bin/riffglass.mjs render-batch variants.json --check --project hours
```

Open `hours/build/flacon.glb` in a glTF viewer. Each bottle has eight named parts and stands 1.996 m tall at studio scale. Export `Flacon.fitSize(0.11m)` for a handheld prop. All three models passed Khronos glTF Validator with zero errors or warnings.

The [generator](examples/solstice-campaign/create.mjs) parses [Solstice](examples/solstice.rg) and copies seven declarations into the new project. The house name, origin, gold finish, cap, seal, blossom and chime stay editable without changing the original.

## Ask for a single change

Use `--directions` to give the same nine controls additional vocabulary, including named colors and silhouettes. This version loads [an annotated brief](examples/solstice-campaign/directions.rg) as `brief.rg` in the new project. The ordinary command still creates the exact source used for the measured films below.

```sh
node docs/examples/solstice-campaign/create.mjs atelier golden-hour --directions
printf 'Set the bottle color to plum' | node bin/riffglass.mjs propose Campaign --project atelier --input -
node bin/riffglass.mjs studio --project atelier --allow-write
```

The proposal affects **Flacon** as well as **Campaign**. In Studio, review the source diff before applying it. Try `Set silhouette to hourglass` or `Set duration to 6s`. If you change the duration, adjust the expected duration, frame count and audio samples in `variants.json` before running the batch. [Single-control directions](javascript-api.md#propose-one-control-change)

## Direct an edition

![Close-up of the seal, the midnight blue eclipse, the red hourglass and the revised plum bottle](examples/solstice-campaign/editions.jpg)

| Edition | Product | Finish and set | Size | Seconds | Frames | Triangles |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| [`golden-hour`](benchmarks/demos/solstice-campaign/neroli.mp4) | Néroli | Straight green lacquer, orange blossom, warm sun | 640 × 360 | 5 | 120 | 15,160 |
| [`blue-hour`](benchmarks/demos/solstice-campaign/iris-bleu.mp4) | Iris Bleu | Bell silhouette, interference enamel, lunar crescent | 360 × 640 | 4 | 96 | 15,676 |
| [`afterglow`](benchmarks/demos/solstice-campaign/ambre.mp4) | Ambre | Vermilion hourglass, coral light | 480 × 480 | 6 | 144 | 15,088 |

[The batch spec](examples/solstice-campaign/variants.json) selects the three deliveries. Golden Hour follows [the editable brief](examples/solstice-campaign/brief.rg). The other two override all nine controls in memory. To work on the portrait by itself, create a Blue Hour project.

```sh
node docs/examples/solstice-campaign/create.mjs iris blue-hour
node bin/riffglass.mjs studio --project iris
```

Select **Campaign** in Studio. Use `perfume`, `profile`, `enamel` and `pearl` on the [bottle](examples/solstice-campaign/bottle.rg). For best results use five to twelve capitals. The [set](examples/solstice-campaign/studio.rg) takes `wall` and `rim` for backdrop and light colors. Switch on `dusk` for the eclipse and beads.

Set `aspect` to width divided by height. Below 1.55 the title moves above the product. Set `runtime` between 3 and 7.5 s. The cut and score sync to the nearest frame at 35% of the runtime. Match the batch `expect` fields to your size and duration. Write 7.5 s as `"15/2"` there.

## Render the films

```sh
node bin/riffglass.mjs render-batch variants.json --project hours --json
node bin/riffglass.mjs render Campaign --size 1080x1920 --portrait --project iris --check
```

Find the MP4s, 48 kHz stereo WAVs and manifests under `hours/build/_batches/batch-les-heures/`. Rerun the same command to reuse verified frames. Remove `--check` from the second command to render the portrait.

For the WebGL profile below, install Playwright and set `CHROME` to your Chromium executable. Keep the engine, device, executable path and settings fixed for cache tests.

```sh
node bin/riffglass.mjs render Campaign --project hours --size 1280x720 --temporal 4 --shutter 80 --loudness=-16 --renderer webgl --chrome "$CHROME" --json > film.json
manifest=$(node -p "require('./film.json').manifest")
node bin/riffglass.mjs verify-film "$manifest" --project hours --compare --json
node bin/riffglass.mjs render Campaign --project hours --size 1920x1080 --frame 94 --renderer webgl --chrome "$CHROME"
```

To estimate this render, run the first command with `--check` and leave off `> film.json`. This profile schedules 480 shutter samples across 120 frames and 442,368,000 raster pixels. The cover still uses one shutter time. Convert its PNG to JPEG with FFmpeg and `-pix_fmt yuvj444p -q:v 3`.

## Replay three edits

![Four passes of the same frame show a new name, a plum bottle and the eclipse](benchmarks/demos/solstice-campaign/steps.jpg)

The [synchronized comparison](benchmarks/demos/solstice-campaign/revisions.mp4) plays the original on the left and the final revision on the right. It preserves the original AAC packets.

The [benchmark](../benchmarks/campaign.mjs) pairs each request with an explicit edit. It checks the result and measures what it costs to express the change. The mapping is scripted. In a [separate six-request trial](benchmarks/demos/solstice-campaign/director/results.md), local Qwen 7B followed five requests and 1.5B followed two. Neither reached the intended final scene. The larger model skipped the plum lacquer change, so each later state still had the wrong color.

| Request for Golden Hour | Typed control | Changed bottle part |
| --- | --- | --- |
| “Call the wide edition VÉTIVER on the bottle and in the title.” | `perfume = "VÉTIVER"` | `label/perfume` |
| “Change its lacquer to plum #642955. Preserve the gold stopper and lettering.” | `enamel = "#642955"` | `vessel` |
| “Replace the sun and flowers with an eclipse and gold beads. Keep the bottle, camera and score.” | `dusk = true` | None |

```sh
npm install --prefix ./token-tools --ignore-scripts js-tiktoken@1.0.21
node benchmarks/campaign.mjs trial --tokens ./token-tools --edits-only
node benchmarks/campaign-frames.mjs trial --steps --chrome "$CHROME"
node benchmarks/campaign-mcp.mjs revisions --tokens ./token-tools
node benchmarks/campaign.mjs delivery --tokens ./token-tools --chrome "$CHROME"
node benchmarks/campaign-frames.mjs delivery
RIFFGLASS_MEDIA_TEST=1 node --test --test-concurrency=1 test/campaign*.test.mjs test/solstice.test.mjs test/controls.test.mjs test/batch.test.mjs
```

For byte counts alone, skip npm install and omit `--tokens ./token-tools`. Each `campaign.mjs` run creates a fresh project and leaves the edits in place. The full run verifies both batches and writes `edits.json`, `original.json`, `revised.json` and `proof.json`.

The [exporter](../benchmarks/campaign-frames.mjs) needs FFmpeg with `drawtext` and `xstack`. It checks media hashes and writes `editions.jpg`, `revisions.mp4` and [comparison data](benchmarks/demos/solstice-campaign/revisions.json). With `--steps` it replays [frame 92](benchmarks/demos/solstice-campaign/steps.json) after each request. The first and last PNGs matched their counterparts in the batches byte for byte.

## Measurements and limits

The [recorded batch](examples/solstice-campaign/proof.json) used Node 24.22.3, FFmpeg 7.1.5 and Chrome 159 with WebGL2 on Mesa llvmpipe. Four CPU cores were shared. Both the proxy films and the 720p renders used `RIFFGLASS_GPU=mesa LP_NUM_THREADS=1 RIFFGLASS_RENDER_WORKERS=1`, 4× MSAA, and four aperture samples in the macro shot. The proxy films used one shutter time per frame.

[Source, frame and machine records](benchmarks/demos/solstice-campaign/environment.json) identify the exact recipe hashes, target fingerprints and selected PNGs. This was an active checkout. The master fingerprint matched the video engine at `e99cdd7`. Earlier recordings list the nearest available commits by time and have no confirmed engine match. [Revision mapping](release/revision-map.tsv) covers the older identifiers.

A separate [replay](../benchmarks/campaign-replay.mjs) used committed engine `d5cb31d`. All ten selected PNGs matched byte for byte, including the 1080p cover, frames from all three editions, the revision and both shutter settings. Run this strict check with the recorded Chromium and Mesa versions. Other graphics drivers can produce different pixels.

```sh
RIFFGLASS_GPU=mesa LP_NUM_THREADS=1 RIFFGLASS_RENDER_WORKERS=1 node benchmarks/campaign-replay.mjs frames "$CHROME"
```

The first batch drew **360 frames** in 2,576.27 s. After three edits it redrew all **120 frames** of Golden Hour and reused **240** in 1,191.81 s. The two untouched MP4s and all three WAV masters matched their original SHA-256 hashes. Wall times include preflight and encoding. They exclude editing and verification. Shared CPU times do not predict hardware GPU throughput.

| Checked edition | Frames | Compared samples per channel | Mean SSIM | PSNR | Decoded LUFS |
| --- | ---: | ---: | ---: | ---: | ---: |
| Néroli 720p | 120 | 240,000 | 0.9964 | 48.07 dB | −16.01 |
| Néroli | 120 | 240,000 | 0.9942 | 45.82 dB | −17.15 |
| Iris Bleu | 96 | 192,000 | 0.9933 | 44.60 dB | −16.62 |
| Ambre | 144 | 288,000 | 0.9945 | 45.91 dB | −17.42 |
| Vétiver | 120 | 240,000 | 0.9944 | 46.03 dB | −17.15 |

SSIM and PSNR measure encoder fidelity after color conversion. The four proxy films and the [720p master](benchmarks/demos/solstice-campaign/golden-hour-720p.json) passed FFprobe stream checks and full comparison against the PNG and WAV masters. No decoded sample clipped.

### Edit costs

The [MCP replay](../benchmarks/campaign-mcp.mjs) used the local `--authoring --allow-write` server over stdio. Each run started with the same nine-control inventory from `riffglass_check`. The driver previewed and applied each edit, reusing the returned revisions. Only file replacement needed a source read. Source matched across methods after every step.

| Method | Calls | Request tokens | Reply tokens | Total |
| --- | ---: | ---: | ---: | ---: |
| Typed controls | 7 | 671 | 1,180 | 1,851 |
| Scoped literal patches | 7 | 643 | 1,432 | 2,075 |
| Replace `brief.rg` | 8 | 2,699 | 1,850 | 4,549 |

Controls used **59.3% fewer tokens** than file replacement here. [Per-call data](benchmarks/demos/solstice-campaign/mcp.json) counts minified `{name,arguments}` and one `structuredContent` reply per call with `o200k_base`. Totals exclude instructions, tool definitions, images, history, transport and separate error probes. Stale target, stale file and wrong-type writes returned `RG426`, `RG411` and `RG429` without changing the source.

Counting only proposed edit arguments in the original batch yielded 305 tokens for typed controls, 229 for scoped patches and 1,249 for full files. Each included a file digest. Only controls included a target fingerprint. Fingerprints and line endings affect token counts.

All 120 camera samples matched at inspector precision. Hashes of geometry and materials show six bottle parts stayed identical through all requests. The set change preserved the GLB byte for byte. Equal hashes cannot tell us how much compilation work repeated.

### Shutter choice

The moving label showed double strokes in the [first 720p export](benchmarks/demos/solstice-campaign/initial-720p.json). Changing from two shutter samples at 144° to four at 80° smoothed the strokes. Both full renders matched the corresponding test PNGs byte for byte at frames 21 and 26. The scheduled work rose from 298,598,400 to 442,368,000 raster pixels. The first run took 3,050.27 s and the final one took 2,393.07 s. Changing CPU contention limits the timing comparison.

![Native-scale crops of the seal and lettering at two, four and eight samples for 144° and 80° shutters](benchmarks/demos/solstice-campaign/shutter.png)

Run `node benchmarks/campaign-shutter.mjs shutter "$CHROME"` to reproduce the [comparison](benchmarks/demos/solstice-campaign/shutter.json). The chart shows details at native scale. Each number below is the root-mean-square error in 8-bit RGB against an eight-sample image at the same shutter angle.

| Region | Frame | 144° × 2 | 144° × 4 | 80° × 2 | 80° × 4 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Seal, 288 × 224 | 21 | 14.48 | 6.58 | 9.75 | 3.75 |
| Lettering, 712 × 190 | 26 | 13.79 | 5.83 | 9.62 | 4.16 |

Joint sampling shares four aperture views across two or four shutter times. At eight shutter times the lens takes eight views, so the reference also changes aperture sampling. The seal still shows faint stepping. The set uses rasterized reflections and approximate contact shadows. For traced glass and caustics, see [Solstice](examples/solstice.rg).
