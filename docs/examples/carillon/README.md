# Carillon

Five bronze bells overlook a harbor at sunset. Listen to each call, then play it back from memory. Each bell has its own pitch, color and emblem. You can follow the flashes and names with the sound off.

![The Sun bell rings over the harbor while five playable buttons sit below the stage](opening.jpg)

## Play offline

From the repository root with Node.js 22 or newer, run

```sh
npm ci --ignore-scripts
cd docs/examples/carillon
node ../../../bin/riffglass.mjs build Carillon
```

Open `build/play/carillon.html` and choose **Listen**. When **ECHO** appears, tap the bells or use their buttons. On a keyboard press **1–5**, or select a bell with **← →** and ring it with **Space**. A controller can use the direction pad and primary button. For a reminder, tap **ECHO** or press **↑**. You keep the part you got right.

The calls have three, four and five notes. Each right note earns 80 points. The first in each reply gets a 20-point bonus. Keep the next notes half a second apart, within two ticks at 24 Hz, to earn it again. A wrong note costs 20 points. For **Perfect echo**, score 1,200 without a reminder or a mistake.

## Film your performance

[Watch Afterglow in 1080p](../../benchmarks/films/Afterglow.mp4) · [Frame and audio checks](../../benchmarks/films/Afterglow.json)

The [rendered revision](https://github.com/vaishakh3/riffglass/tree/b3179665802ea8b1f8ec54b8c7e72bdc35e43083/docs/examples/carillon) used WebGL2 on Mesa llvmpipe. The 20.5 MB H.264 film contains 432 frames at 24 fps. Compared with the source pictures, mean SSIM was 0.993959 and the lowest frame scored 0.990340. The decoded stereo track measured −16.03 LUFS with a true peak of −3.13 dBTP.

*Afterglow* cuts the same recording into twelve moving views. Look under the bronze on the first reply, then listen for the mandola. Each correct answer triggers a pluck 12 ms later and a softer response 256 ms later, even if you play between beats. The strings change harmony when you finish a phrase.

From this directory, capture [the reference performance](melody.json) or use the JSON downloaded from a completed game built with this checkout. Keep your recording in the project and change the `--input` path.

```sh
node ../../../bin/riffglass.mjs capture Carillon --input melody.json --out takes/bells.take
node ../../../bin/riffglass.mjs render Afterglow --audio-only --stems
node ../../../bin/riffglass.mjs render Afterglow --shot tongues --renderer webgl --preset proxy
```

Add `--compact` to `capture` for a smaller take. At 432 ticks the reference performance went from 16,677,204 to 10,284,456 bytes, a 38% saving. Decoding restored the complete take byte for byte. Playing those notes on the same ticks with number keys or phone taps produced the same recording.

For the full 1080p film, install FFmpeg and Chromium, then run

```sh
node ../../../bin/riffglass.mjs render Afterglow --preset 1080p --renderer webgl \
  --temporal 4 --shutter 108 --stems --loudness=-16
```

Pass `--chrome /path/to/chrome` if Chromium is outside the usual search paths. The three stems are `tower` (gameplay and waves), `strings` and `mandola`. The [tests](../../../test/carillon.test.mjs) compare the unmastered tower track with the uninterrupted recording, sample for sample. They also trace a ray to the emblem or clapper at every strike of the reference run. The 18-second reference performance produces 432 frames at 24 fps. A different performance changes the length and can place notes differently within a shot.

## Inside the instrument

- [The foundry](bells.rg) revolves a hollow shell, fits its clapper and builds the five seals. Build `Bell` and `Tongue` for standalone GLBs.
- [The game](main.rg) casts through the moving instrument using `Scene3D.pick`. Each strike starts a spatial sound, a damped swing and a ring of light on the same tick. The [contact test](../../../test/carillon.test.mjs) measures the gap between the clapper and the inner wall at all 29 strikes in the reference performance.
- [The harbor](harbour.rg), [village](village.rg) and [tower](tower.rg) use generated models and textures. Each bell tone combines ten decaying partials, including two slightly detuned primes.
- [The touchscreen performance](melody.json) and [the arrow-key performance](keys.json) give the same score. From the repository root, try `node benchmarks/tidemark-play.mjs --carillon --input buttons`. It checks a standalone build, presses the buttons, downloads the inputs and verifies a replay. Set `RIFFGLASS_CHROME` to a Chromium executable. See the [driver](../../../benchmarks/tidemark-play.mjs) for other controls.
