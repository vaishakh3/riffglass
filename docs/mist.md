# Light through mist

A line of sight can cross a beam of light even when the beam misses everything in the foreground. `withMist` integrates that light from the camera to each visible surface and through clear pixels to the sky. Sun, spot and point light shadows can cut through the beam.

```riffglass
const origin = point3(0m, 0m, 0m)
const camera = perspective(point3(0m, 0.7m, 4m), origin, 43deg)
const floor = sheet(18m, 18m, 2, 2).paint("#214144")
const board = box(0.72m, 0.06m, 8m).paint("#58312a")
const room = scene3d([
    object3d("floor", floor, point3(0m, -1m, 0m)),
    object3d("first", board, point3(-0.4m, 2m, -2m)),
    object3d("second", board, point3(0.6m, 2m, -2m)),
    object3d("third", board, point3(1.6m, 2m, -2m))
], camera, "#132533")
    .lit(point3(0.6m, 1m, -0.7m), "#ffd9a1", 2, "#6aa9dd", 0.12)
    .withShadows().withShadowMaps(1024, 2)
    .withMist(9m, "#fff3da", 0.55, 24, -0.2m, 3m)
    .graded(0.86, "aces")
video Window { sequence [sceneShot(room, 2s)] }
export Window to "window.mp4" at 24fps
```

## Controls

Call `withMist(distance, tint, anisotropy, steps, level, fade)` on a lit scene or a lit shot. A shot can override the mist from a stage take without changing the recorded game.

| Argument | Default | Effect |
| --- | --- | --- |
| `distance` | Required | Length of uniform mist that transmits 1/e of the original radiance. Use 0.01–50,000 m. |
| `tint` | `"#ffffff"` | Scattered light color, specified in sRGB. Black makes an absorbing medium. |
| `anisotropy` | 0.35 | Positive values brighten the view toward the light. Zero scatters equally in every direction. Range −0.9 to 0.9. |
| `steps` | 16 | One to 64 samples per camera segment for shadows and local lights. Constant light needs no loop. |
| `level` | `0m` | Height at which a bank starts to thin. Range −50,000 to 50,000 m. |
| `fade` | `0m` | Zero fills the whole scene. A positive length of 0.01–50,000 m reduces density linearly from full at `level` to clear at `level + fade`. |

Begin with eight steps in a game. Inspect moving shadow edges at the intended resolution. Raise the count to resolve thin slats or the narrow end of a spotlight. To clear the sky above a valley, set a positive `fade`. To preserve a dark silhouette against the sun, lower the sky strength and look toward the light.

## What is simulated

Riffglass integrates density along the ray exactly for this height profile. A column of length `d` at full density transmits `exp(-d / distance)`. It places samples in equal intervals of **lost transmission**, concentrating work near the camera in thick air and skipping clear segments. Each pixel starts at a stable offset within its intervals. Each lens view, shutter sample or traced path advances the offset by a golden-ratio step. Every output frame starts the same sequence, so a still shot stays still after a cut, seek or resume.

The renderer combines the fixed average of the sky and ground colors with directional light scattered by the Henyey–Greenstein phase function. The sun uses the center direction. Local lights include cone angle and distance falloff. Turn on `withShadows` for the sun or set `shadows` on a spot or lamp to get beams. Raster stages reuse the scene's shadow maps. Traced shots follow visibility rays. An object with `castsShadow(false)` lets the light through.

The integration covers the camera segment to the first surface, or 50 km on a miss. It approximates single scattering. Sky images can appear behind the layer. Their directional distribution, rectangular panels and emissive objects do not light the mist. It omits multiple scattering, extinction between a source and the scattering point, and mist along secondary reflection or refraction paths. Rays through a transparent surface use the renderer's own transparency approximation.

The solid background behind mist is treated as scene radiance and passes through exposure, glow and the tone curve. Color fades from `withFog` or `withHaze` remain separate effects. A [GLB scene](formats.md#editable-scenes) reports volumetric mist among the omitted effects.

## Verification

[The tests](../test/mist.test.mjs) compare column thickness to numerical integration, invert depth across both layer boundaries, integrate the phase function over directions, and check a known Beer–Lambert exposure. With a moving camera and slatted roof, the mean absolute error of 4 × 4 patch averages fell from 0.01870 to 0.00761 in linear light using 16 samples per ray. The reference uses 1,024 samples over the same transmission interval. For the same 18,432 pixels, advancing the offset over eight camera samples brought the per-pixel mean absolute error from 0.04668 to 0.00641. This comparison holds the ray fixed to isolate mist sampling. A shot already using eight lens or shutter samples gets the different offsets automatically.

The browser fixtures compare 15 images from each of WebGL2 and WebGPU with the software renderer at 96 × 54 without antialiasing. They exercise a shown and hidden HDR panorama, orthographic rays, translucent blockers, local shadows, water and bloom. Separate tests compare a three-sample shutter on its own, with a full pupil at each pose, and with a pupil split across the poses. They reproduce the same frame bytes after a seek. Other checks verify shot overrides, saved take validation and identical results from one and two path workers.
