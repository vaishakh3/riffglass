# Blackwater visual quality

The [18-second reference](https://x.com/threejs/status/2136617940510548213) is a 1920 × 1080, 60 fps film. The first Sable Pass release proves the shared game and film workflow. Its sparse spray, simplified surfaces and bright, even forest leave major visual gaps. Blackwater uses original assets and checks one shot at a time against those gaps.

## RS review and action plan

[Watch Blackwater RS](../examples/sable-pass/blackwater-rs.mp4) · [Build the movie or inspect the car](../examples/sable-pass/README.md#blackwater-rs) · [Shot source](../examples/sable-pass/blackwater-shot.rg)

The goal for this two-shot cut is a credible copper rally coupe on wet gravel, with a readable driver, suspension, reflected tail lamps and spray. The edit uses original geometry, effects, lighting and cameras throughout. Frame numbers start at zero.

| State | Inspect | Action and evidence |
| --- | --- | --- |
| [x] | Roof, windshield, side windows and rear glass | Remove the external tube work. Shape the roof and pillars from shared cross sections, fit glass, seals and wipers, and recess the cage. Inspect with front, side, rear and overhead camera presets. |
| [x] | Opening horizon and shoulders, frames 0–89 | Break up the empty horizon with two ranks of trees. Subdivide the lower boughs, set large trees farther back, layer short grass below the rushes and rebake the forest light probe. |
| [x] | Body seams and wheel wells, frames 55 and 89 | Match the bonnet to the door shoulder, remove overlapping panels, close the liners, round the flare and carry the chin around the brake ducts. Repeat assembly and validate both the inputs and the assembled GLB. |
| [x] | Contact and rotation, both shots | Sample the suspension every 30 ms. Follow centreline travel and countersteer against the slide. The old constant rate covered 49.320 m over the source clock. The chassis travels 52.121 m. The new rotation matches that length at all 31 keys. |
| [x] | The camera cut, frames 89–90 | End the front shot and begin pursuit at 0.9 s on the same source track. Test the pose at either side of the edit. Shutter exposures remain inside their own shot. |
| [x] | Rear quarter and water, frames 114–168 | Rebuild the bumper returns, exhaust surround and sill trim. Dip the camera above the pool. Use a normal map to break up the highlight and a soft planar reflection for the two lamp arrays. |
| [x] | Spray, frames 55, 119, 155 and 251 | Keep a thin sheet at the footprint, carry folded mist along the tread path and use dimmer, elongated glints. Shorten the closest trajectories. The 306-frame framing scan reports zero flags with a 4% margin and 0.25 m clearance. |
| [ ] | Further realism | Refine the remaining panel joins under grazing light and compare against a deforming tire footprint. Review fine branch shimmer, translucent water layers and fixed probe reflections in motion. |
| [ ] | Long-form delivery | Join the optical and storm studies with this sequence at a consistent level of detail. Review the full film independently before making a quality comparison to Three.js. |

Across 1,224 wheel samples the mean absolute nominal gap fell from 1.45 to 0.53 mm and the peak fell from 15.53 to 6.62 mm. The probe casts a vertical ray through each wheel centre into the rendered mesh and subtracts the nominal tire radius. It does not measure rubber compression or contact across the full tread. Steering is authored and the wheels share a path length. [Regression tests](../../test/blackwater.test.mjs)

### Effect isolation

At 960 × 540 with 12 shutter samples, change one input at a time and count pixels whose largest RGB channel change reaches 3/255. The original frame must reproduce byte for byte after the changes. Measurements use Chrome 159 on Apple M1 Max with WebGL 2 and 4× MSAA. A larger affected area says how widely the effect is visible. It says nothing about how realistic it looks.

| State | Feature | Frame | Change | Affected pixels out of 518,400 |
| --- | --- | ---: | --- | ---: |
| [x] | Procedural instancing | 119 | Remove all 374 fir placements while retaining the probe. Separately assert that they share two source meshes. | 466,709 |
| [x] | PBR textures | 119 | Remove only the course's base color, normal and packed material maps. | 235,188 |
| [x] | Planar reflection | 155 | Keep the puddle, normal map and direct specular light. Disable its mirrored view. | 109,607 |
| [x] | Emissive lamps | 55 | Set emission to black on the car, keeping bloom active. | 19,352 |
| [x] | Bloom | 55 | Leave the light sources in place and disable the bloom pass. | 44,749 |
| [x] | Volumetric light | 119 | Disable the 14-step mist pass and retain the distance haze and tire wake. | 512,789 |
| [x] | Color grading | 119 | Remove the ACES curve and use unit exposure. | 498,927 |

[Measurements](../benchmarks/blackwater-effects.json) · [Comparison code](../../benchmarks/blackwater-effects.mjs) · [Local review page generator](../../benchmarks/blackwater-review.mjs)

Run from the repository root. Open `build/blackwater-effects/index.html` to move the divider across each pair. The motion check uses FFmpeg, FFprobe, Python 3 and NumPy. It checks the frame grid, hashes decoded RGB frames and flags large changes for review within each shot.

```sh
RIFFGLASS_CHROME="/path/to/chrome" node benchmarks/blackwater-effects.mjs
node benchmarks/blackwater-review.mjs
python3 benchmarks/blackwater-motion.py docs/examples/sable-pass/blackwater-rs.mp4 --csv build/blackwater-motion.csv
```

### Interchange and movement

The [assembly test](../../test/blackwater.test.mjs) passes the full coupe through Khronos validation and Three.js r187’s GLTFLoader. The loader recovered 148,920 triangles and 99 materials, including transparent glazing, six clearcoat finishes, eight emissive materials and all four named tire sidewalls. The imported car spans 2.084 m across, 1.524 m high and 4.283 m long. This checks asset interchange. The film itself uses Riffglass WebGL 2.

The [motion audit](../benchmarks/blackwater-motion.json) compares each internal picture to both neighbors within its shot. It checks for a reversal in mean luma of at least 8/255 on both sides. A separate count flags individual pixels brighter than both neighbors by 48/255 or more at 960 × 540. This catches moving glints, fine gravel and thin edges that can disappear in a frame average. The reported patch starts at the top left of the busiest 60 × 60 tile. Check it in the film before attributing a peak to flicker.

### Decoded RS film

All 306 pictures have distinct RGB hashes and exact 60 fps timestamps. Neither shot had a flagged hold, jump or whole-frame flash. A headlamp edge at frame 1 and sunlit gravel at frame 194 produced the highest local transient counts. Inspection shows both crossing the corresponding tile. The MP4 scored 0.9769 mean SSIM and 43.14 dB PSNR against its own rendered frames. These scores measure encoding loss only.

In frames 120–188, look for the reflected lamps below y 840 in the original 1920 × 1080 frames. Count red pixels with R > 110, R − G > 50 and R − B > 50. In x 400–899 and 900–1449 both boxes contain at least 100 such pixels on every frame from 154 through 176, in both the original PNGs and the decoded movie. This is a visibility check for this camera. The separate mirror control above tests what supplied the image.

## Shot acceptance

| Status | Reference moment | Required result |
| --- | --- | --- |
| [x] | Review the uploaded master | Inspect the source at 0.25, 2.45, 3.55, 4.18, 5.15, 7.56, 8.18, 10.13, 12.63 and 15.85 seconds. Inspect a decoded Sable Pass frame at the same display size. |
| [ ] | Rear-quarter pass at 3.55–4.18 s | In one moving shot, read the silhouette, rear lamps, wheel tread and door detail. Each visible tire sits on the road. Show dark ruts, granular wet highlights and irregular foliage at three depths. Backlit mist carries the eye down the road. Separate translucent spray from bright drops and dark gravel. |
| [ ] | Macro at 5–9 s | Travel through debris into an optical focus change. Resolve an identifiable inverted car feature through a curved water boundary. The same feature outside the bead is visibly defocused. Inspect multiple frames for stable focus and bokeh. |
| [ ] | Storm at 12.63–15.85 s | Use separate cars with lights that illuminate the road and fog and reflections that move with their sources. Retain readable car paint and silhouettes. Give wet areas distinct boundaries without uniformly glossy terrain. Verify that each feature reads in the encoded motion. |
| [ ] | Finished cut | Bring the original dawn drift, optical insert and storm into an 18–30 s edit with visual continuity and purposeful cuts. Deliver and decode 1080p60. Review each shot at full size for temporal artifacts, shadow stability, tire contact and highlight clipping. Compare anonymously at matched display size using the [rally review rubric](wet-forest-rally.md#comparison-protocol). |

The first engineering checkpoint is one convincing rear-quarter shot. Compare the RS sequence to the reference at the same display size and audit the other shots separately before rendering the long edit.

## Baseline probes

The figures below guide lighting and texture. They measure different compositions at the same display size. The probes use decoded RGB resized to 960 × 540. Luma in code values is `0.2126 R + 0.7152 G + 0.0722 B`. Road contrast is the mean absolute difference between horizontal and vertical neighbors in the half-open rectangle x 585–820, y 360–500. Light separation divides median luma in the sky opening x 500–650, y 0–100 by the dark canopy x 0–200, y 0–105.

| Image | Road luma variation | Opening to canopy |
| --- | ---: | ---: |
| Reference at 3.55 s | 3.74 | 9.86× |
| Reference at 4.18 s | 7.97 | 10.37× |
| Sable Pass frame 88 | 0.50 | 1.56× |
| Blackwater Pursuit frame 37 | 1.20 | 2.59× |
| Blackwater RS frame 114 | 2.82 | 3.88× |
| Blackwater RS frame 119 | 3.10 | 4.50× |

The WebGL RS master clears the 2.0/255 road target on both rear-quarter frames, with 2.14 and 2.81 on the smaller x 670–820, y 400–475 crop. Frame 114 falls just short of 4:1 lighting separation. Frame 119 clears it. Both retain a softer opening than the reference. Visually verify that the added detail comes from the surface and lighting. Use masks or hand-selected regions when changed framing sends a fixed region onto a different subject. Record the crop, chosen frame and renderer. Film quality also depends on motion, optical behavior, composition and temporal stability.

## Current evidence

- The original detailed coupe exports with 117,315 triangles. Khronos validation found zero errors or warnings in the coupe and in both generated spruce meshes. The trees use 25,462 and 4,278 triangles at near and distant detail levels. [Assets and sources](../examples/sable-pass/)
- Traced frame 40 shows the inverted wheel and orange body through the water bead at 1280 × 720. The background car is blurred. This uses 32 paths per pixel and six bounces. The independently verified 60-frame motion study draws the focus from the car to its image in the bead. High-resolution motion and bokeh stability still need review. [Motion study](../examples/sable-pass/blackwater-optics.mp4) [Optical still](../examples/sable-pass/blackwater-optics.jpg)
- The storm shot records two cars, four moving spotlights and rain in a 215-tick stage take. On a road-only crop at frame 26, enabling the lights raised mean displayed luma from 96.6 to 189.8 with the camera, geometry and emissive lamp meshes held fixed. Independent decode passed all 90 frames of the 960 × 540 BT.709 preview at 30 fps. The reflections use a local plane and the rain remains sparse compared with the reference. [Storm preview](../examples/sable-pass/sable-storm.mp4)
- The 87-frame pursuit decodes at 960 × 540 and 24 fps after six shutter samples per frame. All frames pass camera framing checks. Terrain-following wheel mounts cut mean absolute nominal tire contact error from 25.61 mm to 1.55 mm across 348 samples. Weak rear contact shadows and discrete shutter trails on nearby gravel are visible. The fixed lighting and road probes still fall below the first-shot targets. [Pursuit preview](../examples/sable-pass/blackwater-pursuit.mp4)

## Exposure and contact checks

The [pixel audit](rally-pixels.md) profiles 1,096 source frames, records every pixel comparison in the mapped shot windows and marks the unpaired spans. The original scene is dark in the pursuit and has a large bright rectangle in the optics shot. Full-frame error also includes different subjects, shots and compositions.

In a separate controlled shutter test, the scene, framing, duration and output resolution are identical across sample counts. The [benchmark](../../benchmarks/blackwater-shutter.mjs) draws three 640 × 360 frames against a 128-sample exposure at the same 108° shutter. Mean RGB error at frames 37, 52 and 70 fell from 0.950, 0.913 and 1.298 out of 255 at six samples to 0.279, 0.227 and 0.322 at 24. The nearest gravel still exposes discrete samples in some frames. [Raw measurements](../benchmarks/blackwater-shutter.json)

```sh
RIFFGLASS_CHROME="/path/to/chrome" node benchmarks/blackwater-shutter.mjs build/blackwater-shutter
```

A controlled pursuit frame with additional wheel contact shadows darkened the two rear tire road patches from 49.18 to 25.46 and from 29.31 to 19.22 displayed luma. The trunk patch stayed at 18.92. The enhanced pursuit uses those contact shadows, a visible cockpit behind tinted glazing, and a 270° shutter at 60 fps. The glazing is alpha transmission. The model can be edited and rebuilt from its source. [Glazed asset](../examples/sable-pass/blackwater-assets/README.md)

At optics frame 40, a graded warm emitter replaces the flat rectangular light and the sky contribution rises. At 480 × 270 with 32 paths per pixel, pixels at or above luma 235 fell from 10.56% to 0.19% with the camera, lens, bead and car held fixed. The inverted wheel remains visible. Pixels under luma 16 rose from 20.24% to 24.79%, so separate shadow fill remains a quality target. [Soft-light still](../examples/sable-pass/blackwater-optics-soft.jpg)

The enhanced pursuit excerpt uses source frames 40–99 at 960 × 540, 60 fps and 24 temporal samples. The preview uses the ordinary delivery color filter with manual encoding from the selected PNG range. Independent FFprobe decode counted all 60 pictures and verified limited-range BT.709. The full-length 1080p60 audit targets the original pursuit. [Enhanced motion preview](../examples/sable-pass/blackwater-fidelity.mp4)
