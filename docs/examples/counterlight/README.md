# Counterlight

A clockwork hummingbird tests a hibiscus, then catches its own reflection. The eight-second film, the two reusable models and the music are made entirely in Riffglass.

![A turquoise hummingbird with ruby throat scales, a coral hibiscus and their reflection in a brass mirror](reveal.jpg)

## Run it

Install dependencies at the repository root, then work inside this example.

```sh
npm ci --ignore-scripts
cd docs/examples/counterlight
node ../../../bin/riffglass.mjs build Jewel
node ../../../bin/riffglass.mjs build Flower
```

Open `build/models/sunbird.glb` in a glTF viewer and play **hover** on a loop. `build/models/hibiscus.glb` is the static flower. Both carry their own geometry and textures.

Use `Jewel` for Blender. For Three.js and other viewers that read glTF spline tangents, `node ../../../bin/riffglass.mjs build Compact` also produces a slightly smaller `build/models/sunbird-compact.glb`. The mirror, lights, camera moves and sound belong to [the film](main.rg).

To see the reveal quickly, install Chromium with `npx playwright install chromium` and render one frame. Supply `--chrome /path/to/chrome` for an existing installation.

```sh
node ../../../bin/riffglass.mjs render Counterlight --frame 166 --size 1216x684 --renderer webgl
```

For the complete 24 fps movie, install FFmpeg and run

```sh
node ../../../bin/riffglass.mjs render Counterlight --preset 1080p --renderer webgl \
  --temporal 4 --shutter 116 --stems --loudness=-16
```

Add `--check` to estimate the work first. The full render evaluates 1,176 camera views. On a machine with software graphics this can take hours. On Linux, try [Mesa llvmpipe](../../render-quality.md#choose-a-linux-webgl-driver) for WebGL2 on the CPU. Use `--preset proxy --shot enamel` for the first two seconds at a smaller size.

## Direct the shot

| Frames | What to change |
| --- | --- |
| 0–47 · Enamel | Follow the eye. Move the final `panelKey` in [main.rg](main.rg) to slide the catchlight across the pupil. The seven-sided aperture softens the far wing. |
| 48–101 · Nectar | The camera crosses the bill as it approaches the [flower](bloom.rg). Five warped, two-sided petals share one surface pattern. Change the warp to open the flower. |
| 102–191 · Halo | A rotating brass [mirror](theatre.rg) brings the bird into view a second time. Set `reflecting(0px)` to see the reflection without the soft finish. |

Each shot trims the same moving scene, so the wing phase at the second cut is 50 ms into the next sweep. [The bird](bird.rg) uses seven joints. A painted field blends each wing into its tip. Regions with overlapping coordinates, including the chest and the wing roots, bind by name.

[The score](music.rg) pairs every 300 ms wing cycle with two filtered rushes of air. `scoreAt` listens from the active camera. The flight stem fades into the distance when the camera pulls back, while the harp and strings hold their level. Edit the camera and render with `--audio-only --stems` to audition the result.

## Check the models

From the repository root, run `npm run benchmark:counterlight` with Chromium installed. The [playback check](../../benchmarks/README.md#counterlight-motion) loads both versions of the bird and the flower in Three.js, checks every triangle index and compares the positions of all 44,796 bird vertices during a full wingbeat. Add `-- --blender /path/to/blender` to compare the imported bone motion too.
