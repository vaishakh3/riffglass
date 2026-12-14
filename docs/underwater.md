# Underwater lighting

Move the camera or the animals and the light stays anchored to the water. Use the same scene in a game and a shot. Its patterns follow the simulation tick, film time or recorded time of an [interpolated take](scenes.md).

```riffglass
const sand = object3d("sand", sheet(150m, 150m, 3, 3).paint("#dfc896"), point3(0m, -3m, 0m))
const lens = perspective(point3(-1m, 2m, 5m), point3(0m, -3m, -2m), 42deg)
const pool = scene3d([sand], lens, "#03516b")
    .lit(point3(1m, 4m, 2m), "#ffefdd", 2.1, "#7abaca", 0.3)
    .underwater(5m, 25m, "#03516b", caustics = 1.2, shafts = 0.75)
    .graded(0.76, "aces")

video Passage { sequence [sceneShot(pool, 4s)] }
export Passage to "passage.mp4" at 24fps
```

## Controls

Call `underwater` after `lit` or `withLights`. Give the sun direction as seen from below the surface. A sun at or below the horizon disables the moving patterns.

| Argument | Default | Meaning |
| --- | --- | --- |
| `surface` | required | World height of the horizontal interface, −50,000 m to 50,000 m |
| `visibility` | `18m` | Distance at which 37% of the original green light remains, 0.01 m to 50,000 m |
| `scatter` | `"#08677d"` | Six-digit sRGB color of the water in the distance, before adding shafts |
| `caustics` | `1` | Strength of bright folds on surfaces, 0 to 4 |
| `shafts` | `1` | Strength of sunlight scattered toward the camera, 0 to 4 |
| `scale` | `5m` | World size of the pattern, 0.1 m to 10,000 m |
| `speed` | `1` | Relative pattern speed, −16 to 16. Zero freezes it |

Increasing `visibility` retains the reds on nearby coral. Lowering it separates overlapping silhouettes. Start with `caustics = 0` and `shafts = 0` for a clear read of the depth, then add each pattern separately. Very strong caustics can drive dark troughs to zero. For a sunlit opening point the camera partly toward the sun and leave space between the foreground and a distant surface.

## Where the light goes

On the way from the sun, the depth of the object and the sun's elevation control the amount of absorption. The light projects three warped wave patterns onto every receiving surface. In the rasterizers each pattern is averaged over the width of a pixel projected onto the local tangent plane. The [filter comparison](benchmarks/README.md#moving-underwater-light) uses a 64-sample reference. The path tracer evaluates the original pattern at each hit, including direct light through glass, and relies on sample accumulation.

On the way back to the camera, only the submerged part of the segment contributes. For a distance `d` the fraction remaining in each linear RGB channel is `exp(-k × d / visibility)` with `k = (2.4, 1, 0.75)`. The missing share fills with the scatter color and a directional contribution from the sun. Each ribbon of light has a cubic profile. Integrating that profile along the segment avoids a fixed number of depth samples. The lighting calculation uses the segment's mean depth for attenuation from the surface. Optional fog, exposure and tone mapping follow.

## Scope

This is a model for art direction. It approximates single scattering on the camera path and absorption on direct sunlight. It keeps the incident local lamp and ambient terms and attenuates their return to the eye. Geometry can shadow the lit surface. Shafts do not cast or receive volumetric shadows. The model leaves the propagation between indirect bounces unchanged.

The interface is a height used for lighting. Add geometry to see the underside of the water, a distant reef or the horizon. A ray that misses all geometry retains the authored background or sky. [Mirrors and clear water](scenes.md) have their own surface optics. The glass and mirror images already contain light from their captured view. Treat combinations of those views with submerged scattering as approximations. A GLB scene export lists underwater lighting among the omitted effects. Use film frames or a standalone game to share the rendered result.

