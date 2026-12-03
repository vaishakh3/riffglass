# Layer pictures and crossfade sound

A clip can place another clip over its picture. Use normalized coordinates measured from the upper left. The overlay shares the primary clip's frame clock and ends at the earlier of its own out point and the primary clip's end.

```riffglass excerpt=examples/compositing.rg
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

## Shape a picture with masks

Use a typed `Mask` to cut a picture or draw a vector shape. Keep procedural masks in constants or return them from functions to reuse the same geometry in several clips. For an image matte, declare the result of `riffglass ingest matte.png` as a pinned `Media` input and call `imageMask` inside the video.

```riffglass excerpt=examples/compositing.rg
let aperture = ellipseMask(x = 0.04, y = 0.04, width = 0.92, height = 0.92, feather = 0.035)
let rim = shape(ellipseMask(), 3s, fill = "#ae8be7")
let scope = rim.overlay(detail, at = 0s, mask = aperture)
sequence [wide.overlay(scope, at = 0s, x = 0.57, y = 0.09, width = 0.37, height = 0.65)]
```

| Mask | Parameters |
| --- | --- |
| `ellipseMask` | `x`, `y`, `width`, and `height` for its bounding rectangle. Defaults cover the canvas. |
| `roundedMask` | The same bounds and `radius` from 0 to 0.5 of the rectangle’s shorter side. The default radius is 0.2. |
| `polygonMask` | A list of 3 to 32 `maskPoint(x, y)` vertices, automatically closed. Concave outlines are supported. Self-intersections, overlapping edges, and zero area produce `RG441` at the source. |
| `imageMask` | A pinned still returned by `riffglass ingest`. The default `channel = "alpha"` reads transparency. Use `channel = "luma"` for linear sRGB luminance multiplied by source alpha. The still is bilinearly resized to the clip canvas. |

All mask coordinates are normalized to the layer canvas. Procedural edges use a one-pixel coverage transition by default. For a wider edge, set `feather` from 0 to 0.25 of the canvas's shorter side. Set `invert = true` to keep the area outside the mask inside that canvas. `shape(mask, duration, fill)` paints a procedural outline with a six- or eight-digit hex fill. The last two digits set the fill alpha.

`clip.withMask(mask)` clips the full shot, including its picture overlays, onto a transparent canvas. An `overlay` with a mask multiplies the overlay opacity, source alpha, and mask coverage before compositing in linear light. Nest masks to intersect their coverage. Apply any camera replacement before wrapping the shot. Clip captions inside a masked group pass through the mask. Burned timed subtitles render over the final composition. [Source-over compositing](https://www.w3.org/TR/compositing-1/#simplealphacompositing) · [Alpha and luminance masks](https://www.w3.org/TR/css-masking-1/#mask-processing)

PNG frames retain straight alpha. MP4 delivery composites transparency over black in linear light before BT.709 encoding. The test fixture checks PNG alpha 128 for a half-transparent white patch and verifies that decoded MP4 luma is within two code values of the expected 171. Another fixture verifies that a trimmed, retimed group with two nested masks delivers the same PCM bytes as the source mix. [Pixel and audio checks](../test/masks.test.mjs)

### Try Signal Scope

```sh
riffglass init scope-workshop --template stage
cd scope-workshop
riffglass render-batch variants.json --check --json
riffglass render-batch variants.json --json
riffglass studio --allow-write
```

![Signal Scope with a feathered camera inset and polygon title in landscape and portrait](media/signal-scope.png)

The included batch spec changes the aperture placement and title width through the same controls used in Studio. FFprobe decoded **90 frames** in each edition at **640 × 360** and **360 × 640**, with 48 kHz stereo audio. In Studio, select **Signal Scope** and preview the **Scope feather** control to see the change on the current frame before applying it. [Stage variant spec](../templates/stage/variants.json) · [Studio control workflow](studio.md#edit-a-control)

Agents can discover mask definitions and nested overlay timing with `riffglass_check`, inspect the masks used at one frame with `riffglass_preview_frame`, or propose a new feather value using `riffglass_control_preview`. Batch preflight reports `actual.maskKinds`. Set `expect.maskKinds` to require particular authored masks and vector outlines in the delivered frame range. [Agent setup](mcp.md)
