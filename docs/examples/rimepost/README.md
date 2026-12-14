# Rimepost

Help Pip carry nine letters down a 256 m slalom. Turn the winning run into *First Light*, a 16-second film with ten camera moves and a waltz that changes as you ski.

![Rimepost opens on Pip in red ski gear below the gondola](opening.jpg)

## Play

From the repository root, with Node.js 22 or later, run

```sh
npm ci --ignore-scripts
cd docs/examples/rimepost
node ../../../bin/riffglass.mjs build Rimepost
```

Open `build/play/rimepost.html` offline. Steer with **← →**, tuck with **↑** and brake with **↓**. Line up the red needle with the colored bar. At a red gate, tap **Space** when **JUMP** appears. You can also use touch controls or a gamepad. **Esc** opens settings, saves and input downloads.

The gate counts when your boots cross its line within 2.17 m of center. At gates 3, 6 and 9 the skis must also clear the snow by 32 cm. Miss a letter and you lose speed and add two seconds. Deliver all nine in under 16 seconds to earn **Golden wings**. The [example run](route.json) does it in **13.88 s**.

## Direct First Light

Continue in this folder. Record the 24 input commands at 30 ticks per second, then check the camera at every frame. Use `npx playwright install chromium` or supply `--chrome /path/to/chrome` for WebGL rendering.

```sh
node ../../../bin/riffglass.mjs capture Rimepost --input route.json --out takes/sunrise.take
node ../../../bin/riffglass.mjs framing FirstLight --subject head --preset 1080p --check
node ../../../bin/riffglass.mjs render FirstLight --shot ears --preset proxy --renderer webgl
```

The [framing report](../../benchmarks/first-light-framing.json) tracks the head on a 65 × 37 grid. Each of the 384 frames kept at least 87.5% of the rays hitting Pip’s head clear of other objects. An intentionally blocked opening failed on two frames. This check samples the picture before motion blur.

The [edit](main.rg) cuts to a low rail 700 ms before the third delivery. It follows the boots while the head, hands and scarf move independently. A lamp travels with Pip. The jump close-ups omit the nearby gate and letter. The mix keeps the original musical phrasing, ski noise and bells through all nine cuts.

To render the full movie with FFmpeg, run

```sh
node ../../../bin/riffglass.mjs render FirstLight --preset 1080p --renderer webgl \
  --temporal 2 --shutter 96 --stems --loudness=-16
```

[Check the 1080p export](../../benchmarks/verified-first-light.json) from revision `c2a8350`. Decoding the MP4 and comparing it with all 384 source frames gave a mean SSIM of 0.994637. The AAC track measured −16.06 LUFS with a peak of −4.48 dBTP across 768,000 stereo sample pairs. To run the comparison on your movie, keep the PNG cache and run

```sh
node ../../../bin/riffglass.mjs verify-film build/film/first-light.1080p.aa1.t2-s96.webgl.video.manifest.json --compare
```

To recut another run, capture its downloaded inputs with the same project and change the windows in `FirstLight`. The supplied edit needs a third gate between 2.7 and 5.7 s, a finish between 11.9 and 15.4 s and a recording at least 16 s long. The post-run victory shot starts 600 ms after the finish event.

## Inside the game

- [Snow](alpine.rg) uses a single floating-point height field for contact, trails and forty terrain tiles. Each tile can change detail twice. The walker lands on the original triangle surface. A landing starts a fresh pair of tracks.
- [The route](route.rg) folds each nearby letter toward Pip's hand. Scoring checks the crossing between simulation ticks. Only the banks and snow resolve physical contact. The flags, trees and houses are scenery.
- [Pip](hare.rg), the [post office](village.rg) and the [gondola](ropeway.rg) export as standalone GLBs. Run `node ../../../bin/riffglass.mjs build Pip`, or use `Car` or `Chalet`. Try `render Postal --renderer webgl` for a five-second turntable.
- The [score](main.rg) is an eight-bar waltz at 180 beats per minute. Three deliveries bring the descant up to full volume. Speed and steering change the wind.

For a version of Pip that needs five draws in Three.js, run `npm run benchmark:paint -- --pictures build/paint` from the repository root. Open `build/paint/PackedPip.glb` for the smaller file or `build/paint/PaintedPip.glb` for full-precision geometry, or [check the size and picture comparison](../../benchmarks/README.md#vertex-paint-on-pip).

## Reproduce the checks

From the repository root, run

```sh
node --test test/rimepost.test.mjs
npm run verify:first-light
npm run verify:rimepost -- --pictures --out build/post-gl
npm run verify:rimepost -- --pictures --webgpu --out build/post-gpu
node benchmarks/tidemark-compare.mjs build/post-gl build/post-gpu
```

The tests check three jumps, two routes along the banks, GLB validation, replay and all 768,000 stereo sample pairs in the edit. The [browser comparison](../../benchmarks/rimepost-renderers.json) checks downloaded input, replay, sound buffers and ten full-screen images on a simulated clock. Hardware frame rate and input latency require a separate test.
