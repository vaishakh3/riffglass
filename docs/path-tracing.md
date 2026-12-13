# Path tracing for film

A practical starting point is a lamp that you can see reflected in a prop. In [Atelier](examples/atelier.rg), a rectangle just below the ceiling lights a plaster pedestal, two painted spheres and a brass sphere. The sun and sky have zero intensity. The walls are responsible for the warm and cool reflections.

```rg
const softbox = sheet(2m, 1.4m, 2, 2)
    .paint("#000000").material(0, 1, "#ffeeda", 12)

video Atelier {
    sequence [
        sceneShot(studio, 1s)
            .pathTraced(samples = 64, bounces = 4, seed = 72, clamp = 16, denoise = true)
    ]
}
```

Here `studio` is a lit scene containing the panel. The last two arguments to `material` give its emission color and intensity. The panel's size and distance change both the light received and the softness of the shadows. Strongly saturated walls can tint every object nearby.

## Render a still

Run these commands from a checkout with Node 22 or later. The project uses only authored geometry and colors. A PNG needs no browser, plug-in, FFmpeg or network connection.

```sh
node bin/riffglass.mjs init atelier-study --template stage
cp docs/examples/atelier.rg atelier-study/main.rg
node bin/riffglass.mjs render Atelier --project atelier-study --size 320x180 --frame 0 --check
node bin/riffglass.mjs render Atelier --project atelier-study --size 320x180 --frame 0
```

Start with 4–8 samples and 1–2 bounces while moving the lights. Increase the sample count before judging fine textures, out-of-focus highlights or light reflected through several surfaces. A 1920 × 1080 still at 64 samples starts **132,710,400 primary rays**. Each surface hit can add new rays to the sun, lamps, a sampled emissive triangle, the sky image and other geometry. This mode can take minutes per frame on a CPU. Leave it off the game camera and apply it to a film made from the game.

## Clip controls

Call `.pathTraced(samples = 32, bounces = 3, seed = 0, clamp = 0, denoise = false)` on a `sceneShot` or on a captured 3D `take.window`. Do this before trimming, combining shots or adding titles. Each sampled scene must have been lit with `lit()`. A take preserves the recorded lighting. Replacement meshes can emit light even if they were unlit geometry during play.

| Argument | Range and effect |
| --- | --- |
| `samples` | 1–1024 paths per raster pixel. With one path the ray starts at the pixel center. More samples integrate subpixel coverage. |
| `bounces` | 0–12 indirect reflections beyond the first surface. At zero, direct light includes visibility, emission, the sky and highlights from light sources. Set at least 1 to see other objects in a mirror. |
| `seed` | 0–4294967295. The same seed gives the same sample pattern on every frame. Worker scheduling, retries and the direction of playback do not enter the key. |
| `clamp` | 0 disables the limit. A positive value through 65504 limits each path's brightest linear channel before exposure and scales the other channels in proportion. It can suppress bright outliers at the expense of lost highlight energy. |
| `denoise` | A three-scale spatial filter uses sampled variance, depth, coverage, normal and base color. It keeps no history. It can soften reflections. Compare with a higher sample count and the filter off. |

A focus pull, tracking, roll and polygonal aperture work as in [the lens guide](render-quality.md#depth-of-field). Each primary ray samples both the pixel and the pupil. The raster lens controls `samples` and `smooth` have no effect on traced shots. For example, 16 path samples and a 32-view lens still cost 16 paths per pixel. The command-line `--spatial` scale and `--temporal` shutter count multiply that budget. Use `--check --json` to inspect `work.primaryRays` for a frame, range, shot or whole edit, including visible insets. The count is before cache reuse and excludes secondary and shadow rays.

```rg
let review = run.window(2s, 4s).interpolated()
    .withView(close).withLens(0.058m, blades = 6).focusedOn("hull")
    .pathTraced(samples = 24, bounces = 2, denoise = true)
```

A traced clip is drawn in software. With `--renderer webgl`, other eligible shots can use WebGL. A range consisting entirely of traced shots uses the software frame cache and starts no browser. The same frame can be requested by itself or in an edit. Large stills share pixels across up to eight local CPU workers, subject to memory and scene size. Each pixel has one owner and the spatial filter runs on the assembled frame. Set `RIFFGLASS_RENDER_WORKERS=1` for single-thread delivery. A film worker processes one full frame at a time. Captions, masks, layers and audio stay in the regular delivery pipeline.

## How light travels

Riffglass traces triangles in the posed scene with a tree of instances over local triangle trees. It samples matte reflection, metallic and dielectric GGX and a smooth clear coat. Light sources are sampled explicitly as well as by following reflected rays. Multiple importance sampling combines the two estimates. Sky images are sampled by luminance and solid angle, including the dim parts of a bright panorama. A separate backdrop intensity and blur affect what the camera sees. Exposure, bloom and the tone curve follow the linear sample average. The existing temporal and spatial delivery resolve combines the developed images.

Keep these differences in mind when matching an interactive shot.

- Rays see both faces of a triangle. All sun, lamp, spot and area lights test visibility geometrically. Shadow-map strength and resolution apply to raster shots. A mesh with emission can light its neighbors in a traced scene. An ordinary background color only fills uncovered pixels.
- The path tracer uses the actual mesh, deformation, normals, base color, surface, glow and normal maps. Shade maps scale sky visibility. Soft textures use bilinear sampling. Raster reflections, water-specific glitter, the drifting ripple shader and shallow-water caustic approximation are omitted. A stepped sheet still has its actual waves.
- Opacity is a stochastic coverage test at every intersection. A closed box has two surfaces. This is different from the ordered blending of a real-time picture. Fog is applied on the camera segment. There is no volume scattering.
- Finite bounces truncate long paths. A low sample count can leave grain, especially on secondary highlights. Fixed seeds help keep a static background still. They do not eliminate noise on moving objects. Use rasterized clips for immediate previews.

The [intersection tests](../test/ray-scene.test.mjs) compare against Three.js Raycaster. The [sampling tests](../test/path-sampling.test.mjs) integrate reflected power independently, and the [film tests](../test/path-tracer.test.mjs) check a known rectangular emitter, color bounce, shadows, sky, focus, recorded poses, caching and worker determinism.
