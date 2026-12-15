# Vesper

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="wingbeat.jpg">
    <img width="520" src="wingbeat.webp" alt="A pale green moth turns in flight. The swept tips of its hindwings follow a fraction of a beat behind the forewings.">
  </picture>
</p>

An Indian moon moth built in [Riffglass](moth.rg). The eyespots, veins and bands come from fields on the wing surface. One texture covers both pairs of wings, the head, legs and antennae. Both models span 14 cm and share one flight cycle.

| Model | Triangles | Detail |
| --- | ---: | --- |
| `Luna` | 1,576 | Single antenna shafts for a flock |
| `Selene` | 8,768 | Curved wing profiles, eye highlights and paired combs on the antennae |

## Build the models

From the repository root, with Node.js 22 or newer and dependencies installed, build both GLBs. For the film, install FFmpeg and set `RIFFGLASS_CHROME` to a Chromium executable.

```sh
node bin/riffglass.mjs build Luna --project docs/examples/vesper
node bin/riffglass.mjs build Selene --project docs/examples/vesper
node bin/riffglass.mjs render Wingbeat --project docs/examples/vesper --preset proxy --renderer webgl --chrome "$RIFFGLASS_CHROME"
```

The study is silent. To reproduce the 60 fps loop above, run

```sh
node bin/riffglass.mjs render Wingbeat --project docs/examples/vesper --renderer webgl --chrome "$RIFFGLASS_CHROME" \
  --preset 1080p --temporal 2 --shutter 108
```

The preview crops the sides of the frame. The MP4 preserves the full 16∶9 picture.

Open the GLBs in `docs/examples/vesper/build/models`. Play the `flight` action in repeat mode. The three-second [Wingbeat study](main.rg) shows the detailed model over twelve cycles.

## Vesper in the forest

[Watch the 1080p master](../../benchmarks/films/Vesper.mp4) · [Decoded frame and audio results](../../benchmarks/films/Vesper.json)

[Revision a193f5a](https://github.com/vaishakh3/riffglass/tree/a193f5a8d42137fc45d6410e5183eb7dc6034e5b) rendered the film with Chromium 159 on Linux and Mesa llvmpipe. The render resumed from 186 verified PNGs after a storage interruption. All 192 H.264 frames were decoded and compared with the source sequence. Mean SSIM was 0.994187, with a minimum of 0.992495 on frame 93. The 384,000 samples per channel measure −16.04 LUFS and peak at −4.28 dBTP after AAC decoding. A whole-film framing scan reports 38 flags as Selene enters the picture. The silk shot uses the stricter check below.

[Vesper](main.rg) runs for eight seconds at 24 fps. The focus moves from a spotted lily to Selene as she enters the clearing. The camera looks down over both pairs of wings, then falls back as she climbs into the light. One motion track and one wing cycle continue across the two cuts.

```sh
cd docs/examples/vesper
node ../../../bin/riffglass.mjs framing Vesper --shot silk --subject selene --margin 0.04 --clearance 0.05 --check
node ../../../bin/riffglass.mjs render Vesper --preset 1080p --renderer webgl --chrome "$RIFFGLASS_CHROME" \
  --temporal 4 --shutter 108 --stems --loudness=-16
```

Use `--preset proxy --shot silk` in place of `--preset 1080p` for a short preview. The master uses 2,304 camera views. Each frame shares twelve aperture samples across four shutter positions. [Mist](../../mist.md) uses the same samples for the tree shadows. Allow several hours on a CPU.

- [Grove](grove.rg) builds the trees, ferns, two lilies and 80 drifting sparks. Build `Lily` and `Frond` separately to use the GLBs in a game. The petal veins are baked into a texture and the fern carries its color on the vertices.
- [Dusk](dusk.rg) has four stereo stems. Each wingbeat triggers a pair of noise sweeps that follow the moth in space. The other buses carry tines, reeds and the sound of the canopy.
- [Check the framing](../../render-quality.md#check-the-framing) separately for each composition. The first shot deliberately begins without the moth. The next two keep every wingtip inside a 4% inset at each frame time.

## How a wing turns

A single blend between two positions cuts through the circle and shortens the wing. Two shapes, rotated +70° and −70° about the hinge, let a point on the wing follow the arc. For the desired angle θ, define

- `sum = (1 − cos θ) / (1 − cos 70°)`
- `gap = sin θ / sin 70°`

The two weights are `(sum + gap) / 2` and `(sum − gap) / 2`. One can be negative. Both halves use the same two weights about mirrored hinges. A second pair drives the hindwings 13° later in the cycle. Near the overlap a spatial field keeps them in phase with the forewings. The flexible area between these two regions blends their motion.

`beat` supplies the values and derivatives of the weights at 61 instants. Cubic interpolation keeps the angular error below 0.0001° for the two driving curves over [7,200 samples](../../../test/vesper.test.mjs). A separate [geometry check](../../../test/fixtures/wing-contacts.mjs) samples 120 phases on both models for unwanted contacts. These checks measure the consistency of an authored animation.

## Compare a flock

```sh
npm run benchmark:shoal -- --morph --instanced --blocks 6 --frames 30 --out build/moths-gl
npm run benchmark:shoal -- --morph --instanced --webgpu --blocks 6 --frames 30 --out build/moths-gpu
```

[See the measured frame times and pictures](../../benchmarks/stages.md). The benchmark enlarges Luna to fit the test camera, places 72 actors at distinct phases and compares five pictures before timing. Three.js r187 loads the same GLB with `GLTFLoader`, samples the cubic track and writes the weights with `InstancedMesh.setMorphAt`. Riffglass uses `playing("flight")` and uploads only the changed weights after the first draw.
