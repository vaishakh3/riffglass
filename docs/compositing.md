# Layer pictures and crossfade sound

A clip can place another clip over its picture. Use normalized coordinates measured from the upper left. The overlay shares the primary clip's frame clock and ends at the earlier of its own out point and the primary clip's end.

```text
let inset = wide.overlay(detail, at = 0s, x = 0.68, y = 0.05, width = 0.29, height = 0.30)
let picture = dissolve(inset, detail, overlap = 500ms)
let title = label("KINETIC SIGNAL", duration = 5s, color = "#d7fa86", size = 21px)
sequence [picture.overlay(title, at = 250ms, x = 0.03, y = 0.06, width = 0.32, height = 0.10)]
```

Try the complete **SignalBroadcast** target in the stage template.

```sh
riffglass init layers --template stage
cd layers
riffglass render SignalBroadcast
riffglass studio
```

Studio displays overlay lanes above the primary timeline. Select a clip in an overlay lane to seek to its first frame. For edits with sound, Studio shows separate left and right peaks for the first 30 seconds. Agents can query these with `riffglass_audio_peaks`.

![Signal Broadcast with a second camera angle and a transparent title over the primary shot](media/signal-broadcast.png)

The delivered fixture decoded to 165 H.264 frames at 768 × 432 and a 5.5-second stereo AAC track at 48 kHz.

## Picture and audio rules

- Overlay calls stack in source order. A later overlay paints above the earlier one. Opacity is between zero and one. All pictures render into the overlay rectangle before composition. `label` draws centered text with transparent surroundings using the built-in pixel font.
- PNG and still alpha remain straight alpha at the output. Blending decodes sRGB into linear light, applies source-over composition, then encodes back to sRGB. Known patch fixtures verify that a half red and half blue dissolve produces RGB `188, 0, 188`.
- `dissolve(first, second, overlap)` overlaps the tail and head by the exact interval, advances the second clip through that window, and mixes both audio streams with complementary linear fades. Its duration is the sum of both clip durations minus the overlap.
- Overlays mix audio when `sound = true`. `clip.audioGain(gain, fadeIn = 0s, fadeOut = 0s)` applies a gain and linear fades inside the clip. Outer trims preserve the source fade position. Outer retimes scale the fade and clip together.
- During WebGL delivery, frames with overlapping pictures use the software compositor. The delivery profile records this path. Separate 3D shots still use the WebGL renderer.

The test suite covers fractional boundaries, alpha, layer positioning, retiming, and stereo transitions. The known audio fixture has a 6,000 / 6,000 PCM value halfway between two 12,000 source channels. Uneven range assembly matches the full audio byte for byte. [Compositing fixtures](../test/compositor.test.mjs)
