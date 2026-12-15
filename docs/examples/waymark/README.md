# Waymark

[**Last Train**](../../benchmarks/films/LastTrain.mp4) pushes in as the station clock flips from **08:16 to 08:17**. Listen for the latch at two seconds and the softer strike 88 ms later. [**Daybreak**](../../benchmarks/films/Daybreak.mp4) holds the same clock at 08:17 while the camera sweeps 120° through a moving band of light.

[main.rg](main.rg) stages both films and exports the resting clock as `Waymark`. In [flip.rg](flip.rg), `flap` cuts each numeral in half, `leaf` puts the next lower half on the back of the old upper half, and `pivot` turns it through 180°. The score follows the landing.

## Try a change

Run these commands from the repository root after `npm ci` with Node.js 22 or newer. Use the same shell throughout.

```sh
clock=docs/examples/waymark
node bin/riffglass.mjs check --project "$clock"
printf '%s\n' 'Set minute to 0' |
  node bin/riffglass.mjs propose LastTrain --project "$clock" --input - --json
printf '%s\n' 'Set card color to Charcoal' |
  node bin/riffglass.mjs propose Waymark --project "$clock" --input - --json
```

Each proposal shows the literal and affected exports without saving. To try the hour change, copy the project folder and change the first argument of the `minute` control in `main.rg` from `17` to `0`. In `LastTrain`, **07:59 rolls over to 08:00**. The minute units land halfway through the shot, the tens 66 ms later and the hour another 60 ms after that. The other exports show 08:00 throughout. For Charcoal, set `paper` to `"#312f30"`. The ink automatically turns pale.

| Affected exports | Controls in `main.rg` |
| --- | --- |
| All three | Case enamel, Card color, Case width, Face tilt, Minute, Show feet |
| Both films | Shot duration, Studio background |
| Daybreak only | Opening caption, Camera arc |
| LastTrain only | Station name, Closing caption |

## Export the model

Both builds write `build/waymark.glb` inside the project. Keep a copy of the first one.

```sh
node bin/riffglass.mjs build Waymark --project "$clock"
cp "$clock/build/waymark.glb" "$clock/build/waymark-compact.glb"
node bin/riffglass.mjs build Waymark --project "$clock" --editable
```

The default model has 46,636 triangles. The editable layout gives 35 selectable part nodes, including the card and ink in `m2/top`. Both GLBs are static. Keep the source for the controls, moving hinges, cameras and sound.

With the example at its default settings, run the first command to validate the original and Charcoal variants in both layouts and read them back in Three.js. The second adds a Blender comparison of geometry and part IDs. It needs `blender` on your path. Matching geometry does not establish matching lighting or shading.

```sh
node scripts/check-waymark.mjs --three-only
node scripts/check-waymark.mjs
```

## Render the films

Use the unchanged project with [Playwright, WebGL2 Chromium, FFmpeg and ffprobe](../../install.md). Each film runs four seconds at 24 fps, giving 96 frames at 1920 × 1080 with eight temporal samples per frame. Add `--check` to a render command to inspect the plan without drawing any frames.

```sh
node bin/riffglass.mjs render LastTrain --project "$clock" --renderer webgl \
  --preset 1080p --temporal 8 --shutter 92 --stems --loudness=-16
node bin/riffglass.mjs render Daybreak --project "$clock" --renderer webgl \
  --preset 1080p --temporal 8 --shutter 136 --stems --loudness=-16
node bin/riffglass.mjs verify-film build/last-train.1080p.aa1.t8-s92.webgl.video.manifest.json \
  --project "$clock" --compare
node bin/riffglass.mjs verify-film build/daybreak.1080p.aa1.t8-s136.webgl.video.manifest.json \
  --project "$clock" --compare
```

Look in `$clock/build` for the MP4s, stereo masters and separate WAV stems. The authored shutter tracks match the fallback angles above. `--compare` measures the encoded MP4 against your local frames and WAV. Pixels can vary by graphics driver. The [mechanism tests](../../../test/waymark.test.mjs) check the digits, rebound and strike timing independently.

## What survived delivery

| Film | Shutter | Drawn / reused | Mean / lowest SSIM | Decoded loudness | Peak |
| --- | ---: | ---: | ---: | ---: | ---: |
| [Last Train](../../benchmarks/films/LastTrain.json) | 92° | 95 / 1 | 0.997197 / 0.995840 | −16.02 LUFS | −2.69 dBTP |
| [Daybreak](../../benchmarks/films/Daybreak.json) | 136° | 95 / 1 | 0.995789 / 0.994856 | −16.01 LUFS | −5.71 dBTP |

The [source](https://github.com/vaishakh3/riffglass/tree/653355aeb4097e758fc5f9fcf857308c6afb1794/docs/examples/waymark) ran in Chromium 159 on Mesa llvmpipe with 4× MSAA and one worker. The two render commands took 35 min 40 s and 38 min 1 s on a shared CPU host. Each comparison covered 96 frames and 192,000 samples per stereo channel at 48 kHz. No clipped samples were detected. SSIM measures the encode against the PNGs. It says nothing about whether a viewer believes the clock is real.

The [model readback](../../benchmarks/films/Waymark.json) covers Ivory and Charcoal. Khronos validation reported zero errors and warnings on all four files. Comparing the two layouts gave a maximum position difference below 8 nanometres in Blender 4.3.2 across 139,908 triangle corners per edition. The editable export retained all 35 named groups.
