# Programmable materials

A `Field` is one number per surface point. A `ColorField` holds three in linear RGB. A `Surface` groups color with optional metalness, roughness and emission. Expressions can be shared across channels. Here a single noise pattern influences all three material maps.

```riffglass
const u = fieldInput("u")
const v = fieldInput("v")
const clock = fieldInput("time")
const band = u.scale(3).subtract(v).add(clock).wave()
const mist = noiseField(u.scale(12), v.scale(9), 37)
const factor = band.smoothstep(0.2, 0.7).multiply(mist)
const shine = colorField("#c28046").mix(colorField("#1675ab"), factor)
const look = surface(shine).withMetallic(factor).withRoughness(mist.scale(0.6, 0.15))
    .withEmission(colorField("#fbbe6f").multiply(band))
input paint: Texture = bakeSurface(look, 256, time = 125ms)
input detail: Texture = bakeSurface(look, 256, "surface", 125ms)
input glow: Texture = bakeSurface(look, 256, "glow", 125ms)
const Cube = box(1m, 1m, 1m).paint("#ffffff").material(1, 1)
    .withTexture(paint).withSurfaceMap(detail).withGlowMap(glow)
export Cube to "cube.glb"
```

## Building fields

- `fieldValue(number)` is a scalar constant. `fieldInput("u")` and `fieldInput("v")` read texture coordinates. `fieldInput("time")` reads seconds. `noiseField(x, y, seed = 0)` mixes neighboring values on an integer grid with smooth interpolation. Scale the inputs to change its frequency. The seed is an integer from 0 to 65504.
- For arithmetic use `a.add(b)`, `.subtract(b)`, `.multiply(b)`, `.min(b)`, `.max(b)` with other fields, or `.scale(factor, bias = 0)` with plain numbers. `.oneMinus()` gives 1 − a. `.abs()` and `.fract()` take the absolute and fractional parts. `.power(exponent)` raises the nonnegative part to a constant in (0, 64].
- `.saturate()` clamps to [0, 1]. `.smoothstep(low = 0, high = 1)` moves smoothly from 0 to 1 over two increasing edges. `.wave()` is ½ + ½ sin(2πa), one cycle per unit. `.mix(other, amount)` interpolates using a field clamped to [0, 1].
- `colorField("#ff601c")` decodes sRGB. `rgbField(red, green, blue)` takes three linear fields. Colors support `.red()`, `.green()`, `.blue()`, `.add(color)`, `.tint(color)`, `.multiply(field)` and `.mix(color, amount)`. All mixing happens in linear light.
- `surface(color)` accepts `.withMetallic(field)`, `.withRoughness(field)` and `.withEmission(color)`. Color, metalness and roughness clamp to [0, 1]. Emission may exceed 1. One program supports 96 distinct instructions including constants. Equal subexpressions share one slot. Intermediate computations are single precision, bounded to ±65504.

## Baking for textures and GLB

`input picture: Texture = bakeSurface(look, size = 256, map = "color", time = 0s)` samples texel centers in a square of 16 to 1024 pixels per side, in powers of two. It accepts UV and time inputs. The project stores the bake in the offline game so it can run without source files. Use `relief(picture, strength)` for a tangent-space normal map.

- `"color"` and `"glow"` encode the color and emission respectively as 8-bit sRGB. A glow map requires an emission expression. Values above 1 clip in the texture. To keep bright highlights divide the emission by your maximum before baking and use that maximum as the material's emissive strength.
- `"surface"` writes linear roughness to green and metalness to blue. Unspecified channels are 1. Choose white paint and material factors of 1 to apply the maps at their full values.
