# Runout

A red pickup swings over a twelve-inch record. The tip touches down at 2.1 seconds. A trio starts playing, the meter wakes up and the camera takes a ride on the label.

![A walnut turntable above three details of the record, lit meter and stylus](side-a.jpg)

The [whole film](main.rg) fits in one source file, including the instrument voices, record wear, lettering, walnut veneer and five exportable models. No external samples or textures are needed.

## Make a cut

From the repository root with Node.js 22+, Chromium and FFmpeg installed, try the needle drop first.

```sh
npm ci --ignore-scripts
cd docs/examples/runout
node ../../../bin/riffglass.mjs render Runout --shot contact --preset proxy --renderer webgl
```

For the full 12 seconds at 24 fps, render all 288 frames with a 108° shutter. Add `--chrome /path/to/chrome` if needed.

```sh
node ../../../bin/riffglass.mjs render Runout --preset 1080p --renderer webgl \
  --temporal 4 --shutter 108 --stems --loudness=-16
```

Try `--shot meter` or `--shot label`. Each cut starts its own camera and softbox moves while the turntable advances on the same clock. The close-ups share eight samples across shutter time and a seven-bladed aperture.

## Change the performance

- **Hear the room.** Run `node ../../../bin/riffglass.mjs render Runout --audio-only --stems`. Listen for the two clicks that return every 1.8 seconds on `surface`. The motor and lift have their own `mechanics` track.
- **Move the needle.** The sprung needle measures the [stereo programme](../../audio-mix.md#animate-from-the-mix) every 30 ms. Add `bus = "upright",` just before `attack = 34ms` in `audioLevels` to make it follow just the bass. The other instruments are `tines`, `lead` and `brushes`. Motor noise bypasses the meter.
- **Spin the room.** In `locked`, remove `.mountedOn("disc")` to let the lettering turn under the camera. Restore the [mount](../../scenes.md) to keep the title still. The motor uses `rotation = "unwrapped"` to complete 6⅔ turns.

## Take the deck apart

From this directory, run `node ../../../bin/riffglass.mjs build LP` for the record. Use `Wheel`, `base`, `wand` or `cart` for the platter, cabinet, arm or pickup. The GLBs in `build/models/` contain 84,916 triangles in total. The model uses ten scene metres per physical metre.

The grooves vary roughness across the surface. They have no physical depth. A 230 mm arm advances the tip by 125 µm per turn at record scale. The [tests](../../../test/runout.test.mjs) trace the actual triangles at 1,100 instants after touchdown, interpolate the UVs and check the map under the tip and half a pitch away. The largest offset from the centre of the spiral was **1.37 µm**. This checks alignment against the authored groove. Audio comes from the score.
