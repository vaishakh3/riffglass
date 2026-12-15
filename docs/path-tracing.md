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

## Solstice

[Watch the five-second film · 1080p · stereo](https://raw.githubusercontent.com/vaishakh3/riffglass/main/docs/benchmarks/films/Solstice.mp4) · [Edit the source](examples/solstice.rg) · [Direct a related campaign](solstice-campaign.md#direct-an-edition)

[Solstice](examples/solstice.rg) is a five-second product film. The opening follows the blossoms up to raised lettering. At frame 42 a second camera reveals the bottle, a cut orange and a moving branch. A warm sun shines through two nested dielectric solids onto the stone. Three strips of emissive geometry shape highlights on the glass and ribbed cap. The score uses seven glass strikes with inharmonic partials, a sustained chord and two filtered noise sweeps around the cut.

```sh
node bin/riffglass.mjs init citrus --template stage
cp docs/examples/solstice.rg citrus/main.rg
node bin/riffglass.mjs build SolsticeBottle --project citrus
node bin/riffglass.mjs render Solstice --project citrus --frame 66 --preset proxy
node bin/riffglass.mjs render Solstice --project citrus --audio-only --stems --loudness=-16
node bin/riffglass.mjs render Solstice --project citrus --preset 1080p --temporal 8 --shutter 82 --stems --loudness=-16 --check --json
```

The final command estimates the job. Remove `--check` to render all 120 frames. Budget hours on a multicore CPU for 5,971,968,000 camera paths plus secondary rays and 105,381,888 solar photons. Rerun with the same settings to reuse complete frames. Each shot uses three paths per pose and eight poses per frame. Try `--shot blossom` or `--shot solstice` to select one shot. The 16,112-triangle bottle can be built and loaded independently as `build/bottle.glb`.

### How the film held up in the encode

The [renderer and scene at 4241a79](https://github.com/vaishakh3/riffglass/blob/4241a79f187d083224a6cccd65c4554b0e1efa8b/docs/examples/solstice.rg) produced 120 frames at 24 fps. The [comparison](https://github.com/vaishakh3/riffglass/blob/main/docs/benchmarks/films/Solstice.json) with the decoded H.264 film measured **0.993848 mean SSIM**, with a minimum of 0.991686 at frame 19. The stereo master measured −16.01 LUFS. The decoded AAC track measured −16.02 LUFS with a −2.24 dBTP peak over the 240,000 samples per channel in the cut. SSIM here measures the effect of encoding.

The [original manifest](https://github.com/vaishakh3/riffglass/blob/main/docs/benchmarks/films/Solstice-manifest.json) predates two fields. It has no ordered PNG digest and leaves the alpha conversion unspecified. Both warnings remain in the report. A [separate read](https://github.com/vaishakh3/riffglass/blob/main/docs/benchmarks/films/Solstice-frames.json) checked each PNG against its individual checksum, reproduced the comparison’s ordered digest and found all 248,832,000 pixels opaque. The individual checks cannot establish when the order was fixed.

To repeat those checks, keep the rendered project with its PNGs and stems. Use the [verification checkout at b05a028](https://github.com/vaishakh3/riffglass/tree/b05a028731ba54b7d471f4b97c5150ec33c42387) for the first command and the current repository for the second. The standalone script expects the original manifest format. New renders record both fields.

```sh
manifest=build/solstice.1080p.aa1.t8-s82.video.manifest.json
node "$VERIFY/bin/riffglass.mjs" verify-film "$manifest" --project citrus --compare --json
node benchmarks/solstice-frames.mjs citrus "$manifest"
```

## Linear OpenEXR plates

Export a frame or an entire shot for grading and compositing, including scenes captured from a game. No FFmpeg or display is required. The single-file JavaScript entry point is [`film.frameExr`](javascript-api.md).

```sh
node bin/riffglass.mjs render Solstice --project citrus --frame 66 --preset proxy --exr --passes --json
node bin/riffglass.mjs render Solstice --project citrus --shot blossom --preset 1080p --temporal 8 --shutter 82 --exr --passes --check
```

Use `--exr` for scene-linear, associated RGBA. Add `--passes` for depth, guides and object mattes. The file uses single-part OpenEXR 2 scanlines with lossless ZIP compression. Every channel is a 32-bit float. The header includes Rec.709 primaries and D65 white, frame index and frame rate. A value above 1 is valid. Import as **linear sRGB** and apply the desired display transform once. In a Three.js consumer, set `EXRLoader` to `FloatType` to retain the full precision.

| Channels | Interpretation |
| --- | --- |
| `R G B A` | Scene radiance before denoising, exposure, glow, grading, display fog, captions or titles. RGB is multiplied by the fraction of covered camera samples. Empty pixels are transparent black. A visible sky image or sun contributes to RGB and coverage. The scene's solid display background is omitted. Authored sample clamps and linear fog still apply. |
| `Z` | Nearest visible camera-axis depth in metres, zero for no surface. Glass gives the distance to its first surface. |
| `normal.X Y Z` | Normalized mean of world-space shading normals facing the incident ray. |
| `albedo.R G B` | Mean linear base color at the first surface, including textures. Normal and albedo average surface hits only. |
| `CryptoObject00` through `CryptoObject02` | Six ranked [Cryptomatte](https://github.com/Psyop/Cryptomatte) IDs and coverage fractions. The embedded manifest maps authored object names to stable hashes. Each layer holds two ID and coverage pairs, in RG and BA. Pick with a Cryptomatte node before color management or resizing. |

A foreground window or bottle is the first object on a refracted ray. Coverage follows pixel jitter, aperture, shutter and stochastic opacity. A pixel spanning more than six objects records the six largest shares without normalizing their sum. An unlit, rasterized or visibly layered picture has no single traced plate. Select a compatible frame, range or named shot. Deliver the sound separately with `--audio-only`.

`--check --json` reports `work.channelBytes` before compression and header overhead. Each 1080p frame is about 33 MB for RGBA or 191 MB for all passes. The returned `sequence` folder holds the numbered frames and SHA-256 records. Single-frame, range and shot requests share verified frames. The manifest lists the frame range, channels, source fingerprint and file checksums. A multi-pass frame accumulates all object hits on one thread. Distinct frames can still render concurrently.

## Clip controls

Call `.pathTraced(samples = 32, bounces = 3, seed = 0, clamp = 0, denoise = false, photons = 0, radius = 0.03m, sunAngle = 0deg)` on a `sceneShot` or on a captured 3D `take.window`. Do this before trimming, combining shots or adding titles. Each sampled scene must have been lit with `lit()`. A take preserves the recorded lighting. Replacement meshes can emit light even if they were unlit geometry during play.

| Argument | Range and effect |
| --- | --- |
| `samples` | 1–1024 paths per raster pixel. With one path over the entire shutter the ray starts at the pixel center. More samples integrate subpixel coverage. |
| `bounces` | 0–12 indirect reflections beyond the first surface. At zero, direct light includes visibility, emission, the sky and highlights from light sources. Set at least 1 to see other objects in a mirror. |
| `seed` | 0–4294967295. The same seed gives the same sample pattern on every frame. Worker scheduling, retries and the direction of playback do not enter the key. |
| `clamp` | 0 disables the limit. A positive value through 65504 limits each path's brightest linear channel before exposure and scales the other channels in proportion. It can suppress bright outliers at the expense of lost highlight energy. |
| `photons` | Zero for fast shadow connections. 1024–524288 enables forward tracing of focused sunlight through glass. |
| `sunAngle` | The sun's full angular diameter. 0deg uses parallel rays. 0.001deg–45deg samples a luminous disk for reflections, refraction, caustics and soft shadows. |
| `radius` | 0.001m–100m. Sets the cell size of the caustic reconstruction on a receiving surface. The default is 0.03m. |
| `denoise` | A three-scale spatial filter uses sampled variance, depth, coverage, normal and base color. It keeps no history. It can soften reflections. Compare with a higher sample count and the filter off. |

A focus pull, tracking, roll and polygonal aperture work as in [the lens guide](render-quality.md#depth-of-field). Each primary ray samples both the pixel and the pupil. The raster lens controls `samples` and `smooth` have no effect on traced shots. For example, 16 path samples and a 32-view lens still cost 16 paths per pixel. The command-line `--spatial` scale and `--temporal` shutter count multiply that budget. Use `--check --json` to inspect `work.primaryRays` for a frame, range, shot or whole edit, including visible insets. The count is before cache reuse and excludes secondary and shadow rays.

```rg
let review = run.window(2s, 4s).interpolated()
    .withView(close).withLens(0.058m, blades = 6).focusedOn("hull")
    .pathTraced(samples = 24, bounces = 2, denoise = true)
```

When a shutter contains just one traced shot and its display settings stay fixed, all poses share one pixel accumulator. `--temporal 4` with `samples = 6` traces 24 paths per pixel with six paths at each of four poses. The film resolves coverage, variance, filtering and the display transform once per frame. This preserves short, bright glints and avoids sampling the same point on a lens four times. Visible layers or changing backgrounds, grades, glow settings or display fog use the ordinary composited shutter. Cuts and burned subtitle boundaries still limit the exposure.

A traced clip is drawn in software. With `--renderer webgl` or [`--renderer webgpu`](webgpu.md), other eligible shots can use the selected browser profile. A range consisting entirely of traced shots uses the software frame cache and starts no browser. The same frame can be requested by itself or in an edit. Large stills share pixels across up to eight local CPU workers, subject to memory and scene size. Each pixel has one owner and the spatial filter runs on the assembled frame. Set `RIFFGLASS_RENDER_WORKERS=1` for single-thread delivery. A film worker processes one full frame at a time. Captions, masks, layers and audio stay in the regular delivery pipeline.

Triangle intersection can run in a small WebAssembly module built from [the traversal source](../kernels/rays.ts). It uses the same double-precision coordinates, ray limits and tie rules as the JavaScript path. The latter takes over if the host blocks WebAssembly, the machine uses big-endian memory or the temporary index would exceed 128 MiB. No compiler is needed to render. Run `node scripts/build-ray-kernel.mjs` after editing the kernel. CI verifies the generated module byte for byte.

## Glass and refraction

```rg
const lens = sphere(0.5m, 48).smooth()
    .glass(0.85m, 1.52, "#9fe6da", 1m, dispersion = 0.35)
const frosted = box(1m, 1.5m, 0.04m).paint("#ffffff")
    .material(0, 0.28).glass(0.04m)
const window = box(2m, 1m, 0.01m).glass(0m)
```

Put these meshes in a lit scene with something behind them. Use a visible sky image or a bright backdrop mesh for a studio reflection. On an unpainted primitive, `glass()` supplies a white, smooth dielectric. Existing paint and texture multiply the light on entry. The material's roughness spreads the rays. Its metallic share stays reflective. A clear coat adds another reflecting surface. Coverage from `opacity()` is independent.

| Argument | Meaning |
| --- | --- |
| `thickness` | 0m gives a thin sheet that passes the ray straight through, with reflection. From above 0m through 1000m selects a solid. The rasterizer uses the authored thickness times instance scale. Traced rays use the actual path length inside the closed mesh. |
| `ior` | Index of refraction from 1 to 4, default 1.5. Try 1.33 for water. |
| `tint` and `distance` | After traveling the given distance, white light has this sRGB color. The renderer converts to linear intensity and applies exponential absorption. 0m disables absorption. The maximum distance is 50000m. A thin sheet needs white tint. |
| `amount` | Fraction of the dielectric surface that transmits, from 0 to 1. Zero removes the glass layer. |
| `dispersion` | Spread from 0 to 1, default 0. Requires a solid. The red and blue indices differ from the green index by ±0.025 × (ior − 1) × dispersion. |

For a traced solid use a watertight mesh with outward winding. Nested closed volumes work, including an air bubble inside a solid. Start the camera outside the solids and leave a gap between boundaries. Intersecting volumes, open solids and coincident surfaces can confuse the medium stack. Each path allows up to 16 glass events in addition to the indirect bounce budget. The renderer uses unpolarized Fresnel reflection, Snell refraction and total internal reflection. A rough surface perturbs the normal using a visible GGX distribution. This is an approximation for frosted glass. Dispersion uses three color bands with one per path. Choose a sample count divisible by three. Below three samples the green index applies to all channels.

For a sun or point light, a straight shadow connection estimates the transmitted light, including colored absorption along the ray. An area emitter or the sky can be reached by a reflected path passing through the volume. Small bright sources behind glass can need many samples. The [glass tests](../test/glass.test.mjs) check refraction against a tilted slab, energy at normal incidence, absorption, nested media, dispersion, directional shadows and browser agreement.

In a game or an ordinary film shot, software and WebGL take one snapshot after the opaque draw. They project the bent ray through an estimated slab, sample the picture, attenuate it and add the surface reflection. Rough glass uses a five-tap blur. This has no view of objects beyond the screen or other panes behind the glass. Shadow maps store the nearest pane's average transmitted brightness. A mirror capture uses that brightness for transparency. The [GLB format guide](formats.md) describes what travels to another engine.

## Brushed reflections

A narrow softbox makes a good test light. Set two pieces of copper side by side and turn the grain of the second one by a quarter turn.

```riffglass
const centre = point3(0m, 0m, 0m)
const copper = box(0.9m, 1m, 0.06m).paint("#ce895d").material(1, 0.27)
const view = perspective(point3(0m, 0m, 3.5m), centre, 34deg)
const study = scene3d([
    object3d("across", copper.brushed(0.74), point3(-0.5m, 0m, 0m)),
    object3d("up", copper.brushed(0.74, 90deg), point3(0.5m, 0m, 0m))
], view).lit(point3(0m, 1m, 1m), skyStrength = 0.04, sunStrength = 0)
    .withPanel(point3(0m, 0.2m, 2m), centre, 1.6m, 0.18m, "#ffedda", 5)
video Copper { sequence [sceneShot(study, 1s)] }
export Copper to "copper.mp4" at 24fps
```

The two GGX widths start at roughness squared. Brushing widens one toward 1 by strength squared. Rotation follows the material's tangent frame. A GLB can supply that frame. Otherwise Riffglass derives it from the primary UVs, keeps mirrored islands separate and uses a perpendicular direction at collapsed UVs. Use a continuous UV layout to carry the grain around a curved surface.

The tracer samples visible normals of this ellipse, including when a panel or the sky also supplies a light sample. The live renderers use the same GGX equation for point lights, spots and sunlight. They approximate panel reflections with two projected cosine profiles and steer a prefiltered sky lookup with a bent normal. Expect differences on highly polished surfaces at grazing angles. See the [panel study](benchmarks/README.md#brushed-surfaces-under-rectangular-lights).

## Rectangular studio lights

Use [`.withPanel`](scenes.md#scene-and-camera-contract) to light a product without showing a bright rectangle behind it. A narrow strip gives a line of light across polished metal. A wider source softens a cast shadow. Use an emissive mesh when you want to model a visible lamp.

A panel emits from one side. It stays out of direct camera views and does not block the background or other lights. Reflected and refracted paths can see it. At each surface the tracer samples one direction within each panel's solid angle. For very small angles it samples by area and converts the density. A second estimate follows the material's scattered direction. The two use the same solid-angle density and the power heuristic, so a mirror does not receive the same energy twice. This also works with a zero indirect bounce budget.

In a traced clip, fading a panel to zero keeps the other panels on their original sampling sequences. Keep the same panel order and seed across a fade. With partial opacity, the tracer still tests shadow rays for a dark panel to keep stochastic coverage consistent. This costs extra work while that panel is off. The [panel stability check](../benchmarks/panel-stability/METHOD.md) measures the effect at fixed poses.

The live renderers use a clipped polygon integral for diffuse light and a linearly transformed cosine approximation for GGX reflections. [Shadow spheres](scenes.md#soft-contact-shadows) can block live panels. The tracer uses scene geometry and ignores those spheres. See the [light transport tests](../test/panels.test.mjs) and [independent image comparison](benchmarks/README.md#rectangular-studio-lights).

## Soft sunlight

Try `.pathTraced(32, sunAngle = 0.53deg)` for a clear day. Increasing the angle to 3deg softens the shadows without changing the power on a flat surface facing the sun. The penumbra grows with the distance between a prop and its shadow. To make the edge of a shadow 0.2m wide at 1m from its caster, choose 2 × arctan(0.1), about 11.42deg.

The disk has a high radiance when small. It appears in the field of view and in reflections. A low per-path clamp can dim its highlights. A sky image already containing the sun can add a second bright spot. Choose the direction and strength with `scene.lit()`. Ordinary raster views use a single direction.

## Focused sunlight

A glass sphere above paper should concentrate sunlight into a bright patch. Tracing rays from the camera alone rarely finds a light as small as the sun after refraction. Add a second set of rays starting at the light.

```rg
let shot = sceneShot(stillLife, 2s)
    .pathTraced(24, 2, seed = 17, denoise = true, photons = 131072, radius = 0.015m, sunAngle = 1deg)
```

Use a nonzero sun, solid glass and a diffuse receiver. Multiple panes share one budget based on the area they present to the light. The pass samples incident rays on those triangles, checks that they see the sun, traces their reflections and refractions and deposits their remaining power on the first diffuse surface reached. A grid fixed in world coordinates reconstructs the pattern. The camera pass then adds that diffuse light. Its ordinary sun connection treats glass as a blocker to avoid counting the light twice. Point lights retain the straight shadow approximation.

Start at 65536 photons with cells a few percent of the prop's width. For narrower streaks halve the radius and try four times as many photons. Larger cells smooth color noise but soften detail. Glints on a perfect mirror, scattering in air and caustics from finite emitters fall outside this pass. Curved or disjoint receiving surfaces can show seams where the dominant axis or mesh part changes. Keep the receiving area in one part when possible.

`--check --json` reports `work.causticPhotons` for every exposed subframe, independently of resolution and camera samples. If a scene has no glass exposed to the sun, the pass may use fewer. Each worker reconstructs its own copy for a shared still. The [energy tests](../test/caustics.test.mjs) integrate power through a unit pane, test the shadow of another surface, and compare a ball lens at its calculated focal distance and twice that distance.

## How light travels

Riffglass traces triangles in the posed scene with a tree of instances over local triangle trees. It samples matte reflection, metallic and dielectric GGX and a smooth clear coat. Light sources are sampled explicitly as well as by following reflected rays. Multiple importance sampling combines the two estimates. Sky images are sampled by luminance and solid angle, including the dim parts of a bright panorama. A separate backdrop intensity and blur affect what the camera sees. Exposure, bloom and the tone curve follow the linear sample average. Spatial supersampling and a shutter containing multiple layers combine developed images.

Keep these differences in mind when matching an interactive shot.

- Rays see both faces of a triangle. All sun, lamp, spot and area lights test visibility geometrically. Shadow-map strength and resolution apply to raster shots. A mesh with emission can light its neighbors in a traced scene. An ordinary background color only fills uncovered pixels.
- When a normal map or a smooth vertex normal turns past the camera or the surface, the tracer keeps the component along the boundary. This avoids a sudden change to flat shading as a highlight moves. A light below the geometric surface still contributes no reflected light. [A regression test](../test/path-tracer.test.mjs) turns the normal in 0.05° steps under front, side and back lighting.
- The path tracer uses the actual mesh, deformation, normals, base color, surface, glow and normal maps. Shade maps scale sky visibility. Soft textures use bilinear sampling. Raster reflections, water-specific glitter, the drifting ripple shader and shallow-water caustic approximation are omitted. A stepped sheet still has its actual waves.
- [Mist](mist.md) integrates the camera ray to its first surface. It tests sun and local light visibility along that segment and varies the sample positions through the exposure. Camera rays through clear sky include the atmosphere. Secondary rays ignore it.
- Opacity is a stochastic coverage test at every intersection. A closed box has two surfaces. This is different from the ordered blending of a real-time picture. Fog is applied on the camera segment. There is no volume scattering.
- Finite bounces truncate long paths. A low sample count can leave grain, especially on secondary highlights. Fixed seeds help keep a static background still. They do not eliminate noise on moving objects. Use rasterized clips for immediate previews.

The [intersection tests](../test/ray-scene.test.mjs) compare against Three.js Raycaster. The [sampling tests](../test/path-sampling.test.mjs) integrate reflected power independently, and the [film tests](../test/path-tracer.test.mjs) check a known rectangular emitter, color bounce, shadows, sky, focus, recorded poses, caching and worker determinism.
