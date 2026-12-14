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
