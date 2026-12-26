# Blackwater visual quality

The [18-second reference](https://x.com/threejs/status/2136617940510548213) is a 1920 × 1080, 60 fps film. The first Sable Pass release proves the shared game and film workflow. Its sparse spray, simplified surfaces and bright, even forest leave major visual gaps. Blackwater uses original assets and checks one shot at a time against those gaps.

## Inversion

[Watch Inversion](../examples/sable-pass/inversion.mp4) · [Render or recut](../examples/sable-pass/README.md#inversion) · [Seven-shot test](../../test/inversion.test.mjs)

| Status | Frames | What to check |
| --- | --- | --- |
| [x] | 0–89 | Follow the number and stripes between the front intakes, bonnet and doors. The 1024 × 616 atlas has independent charts for the two flanks and separate windscreen lettering. The splitter, canards, catches, tow strap and aerial are geometry. |
| [x] | 90–305 | Compare the taillights in the pool and the sunlit gravel. A first-frame WebGL feedback loop could hide an untextured object in a newly visible reflection. The renderer now removes the new attachment from its sampler before drawing. [Mirror test](../../test/mirror-capture.test.mjs) |
| [x] | 306–425 | Lower the camera beside the right rear wheel. Track the hub at 30% speed and check the lettering, brake hardware and separate arcs of spray and grit. |
| [x] | 426–605 | Move from the large, unfocused wheel to its inverted image inside the bead. Check the bright rim and wheel against the softer airborne glints. |
| [x] | 606–755 | Meet the inverted image with a 177° roll. Unwind around the same body and wheel assemblies. |
| [x] | 756–1115 | Replay the storm from a second setup. The same two cars roll through the cut at 975, with four moving headlamps. At the boundary the old eye holds through the last subframe. |

### Lens and grade

The glass uses an index of refraction of 1.333. A compressed copy of the coupe, trees and road supplies the inverted image behind that surface. It is a camera-specific approximation of the far interface. The wheel seen through the bead and the out-of-focus background car share the original livery and geometry.

At 1080p the twelve aperture samples formed visible clusters around defocused glints. The shared depth-guided filter now allows a standard deviation of 24 pixels, up from five, while protecting the silhouette with five depth probes. A [controlled lens test](../../test/lens.test.mjs) compares a distant light against 512 raw samples. Summed absolute green-channel error fell from 50,555 to 24,129 at twelve samples with no change to the red edge in focus. This measures that test scene only.

![The original aperture reconstruction on the left leaves repeated highlights. The wider filter on the right smooths the background while retaining lettering inside the bead.](../benchmarks/inversion-lens.jpg)

These are matching 880 × 780 crops from WebGL frame 130 of Bead before the print curve. The left side uses the original five-pixel limit. The right uses the revised filter. Both render the same twelve pupil views.

Each shot starts with its own exposure and ACES transform. The [print curves](../examples/sable-pass/blackwater-assets/print.mjs) warm the dawn highlights, retain blue shadows and lift the storm midtones. The [edit](../examples/sable-pass/inversion.mjs) fades the last half second in linear light. The separate RS study below ends before the wheel close-up and omits the print curves and stereo effects.

### Full-frame comparison

[Delivery and scan](../benchmarks/inversion.json) · [Diagnostic source](../../benchmarks/inversion-motion.py)

From the repository root, use Python 3.10+, NumPy, FFmpeg and FFprobe. Supply a local copy of the reference for the optional comparison.

```sh
python3 benchmarks/inversion-motion.py docs/examples/sable-pass/inversion.mp4 build/inversion-audit \
  --reference /path/to/reference.mp4
```

The audit checks timestamps, hashes each decoded RGB picture and measures motion and short-lived changes inside each shot. It separates the intentional fade. With a reference it compares every RGB pixel across 1,231 frame pairs. Both streams keep their native 1920 × 1080 resolution. No reference frames or sound are distributed.

| Action | Inversion, inclusive | Reference, inclusive | Pairs |
| --- | ---: | ---: | ---: |
| Approach and pursuit | 0–305 | 0–269 | 306 |
| Contact and debris | 306–425 | 270–299 | 120 |
| Optical push | 426–605 | 300–539 | 240 |
| Inverted exit and roll | 606–755 | 540–744 | 205 |
| Rain and exit | 756–1115 | 745–1095 | 360 |

Each row aligns the endpoints of an action and samples the shorter interval with nearest-frame rounding. This covers every picture in both files. Repeated indices are expected in this mapping. The separate motion checks use consecutive native frames. Camera positions, cars, timing and the number of cuts differ, so RGB distances cannot rank the renderers.

### Decoded Inversion film

All 1,116 RGB pictures are distinct and land exactly on the 60 fps grid. The scan flagged no within-shot jumps, near holds or whole-frame flashes before the fade. Frames 1114 and 1115 fall below the motion threshold as the picture fades to black. The decoded stereo effects measure −15.27 LUFS and peak at −2.63 dBTP with zero clipped samples. Against the graded source pictures, the MP4 scored 0.9792 mean SSIM and 43.27 dB PSNR. These scores measure encoding loss.

The first grade obscured the sidewall and the dark paint behind the lettering. With identical source pictures, the revised curves reduced the average share of pixels below 3/255 luma from 14.13% to 0.025% during the wheel close-up and from 16.86% to 0.002% during the optical push. These percentages track the darkest tones. Inspect the tire and the side lettering to judge the change in detail.

## RS review and action plan

[Watch Blackwater RS](../examples/sable-pass/blackwater-rs.mp4) · [Build the movie or inspect the car](../examples/sable-pass/README.md#blackwater-rs) · [Shot source](../examples/sable-pass/blackwater-shot.rg)

The goal for this two-shot cut is a recognizable #04 rally coupe on wet gravel, with a readable driver, suspension, reflected tail lamps and spray. The edit uses original geometry, effects, lighting and cameras throughout. Frame numbers start at zero.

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
| [x] | Long-form delivery | Combine the RS views with the wheel insert, optical push, camera roll and two storm angles in Inversion. |

Across 1,224 wheel samples the mean absolute nominal gap fell from 1.45 to 0.53 mm and the peak fell from 15.53 to 6.62 mm. The probe casts a vertical ray through each wheel centre into the rendered mesh and subtracts the nominal tire radius. It does not measure rubber compression or contact across the full tread. Steering is authored and the wheels share a path length. [Regression tests](../../test/blackwater.test.mjs)

### Effect isolation

At 960 × 540 with 12 shutter samples, change one input at a time and count pixels whose largest RGB channel change reaches 3/255. The original frame must reproduce byte for byte after the changes. Measurements use Chrome 159 on Apple M1 Max with WebGL 2 and 4× MSAA. A larger affected area says how widely the effect is visible. It says nothing about how realistic it looks.

| State | Feature | Frame | Change | Affected pixels out of 518,400 |
| --- | --- | ---: | --- | ---: |
| [x] | Procedural instancing | 119 | Remove all 374 fir placements while retaining the probe. Separately assert that they share two source meshes. | 467,135 |
| [x] | PBR textures | 119 | Remove only the course's base color, normal and packed material maps. | 235,180 |
| [x] | Planar reflection | 155 | Keep the puddle, normal map and direct specular light. Disable its mirrored view. | 109,552 |
| [x] | Emissive lamps | 55 | Set emission to black on the car, keeping bloom active. | 21,469 |
| [x] | Bloom | 55 | Leave the light sources in place and disable the bloom pass. | 45,869 |
| [x] | Volumetric light | 119 | Disable the 14-step mist pass and retain the distance haze and tire wake. | 512,952 |
| [x] | Color grading | 119 | Remove the ACES curve and use unit exposure. | 497,848 |

[Measurements](../benchmarks/blackwater-effects.json) · [Comparison code](../../benchmarks/blackwater-effects.mjs) · [Local review page generator](../../benchmarks/blackwater-review.mjs)

Run from the repository root. Open `build/blackwater-effects/index.html` to move the divider across each pair. The motion check uses FFmpeg, FFprobe, Python 3 and NumPy. It checks the frame grid, hashes decoded RGB frames and flags large changes for review within each shot.

```sh
RIFFGLASS_CHROME="/path/to/chrome" node benchmarks/blackwater-effects.mjs
node benchmarks/blackwater-review.mjs
python3 benchmarks/blackwater-motion.py docs/examples/sable-pass/blackwater-rs.mp4 --csv build/blackwater-motion.csv
```

### Interchange and movement

The [assembly test](../../test/blackwater.test.mjs) passes the full coupe through Khronos validation and Three.js r187’s GLTFLoader. The loader recovered 151,683 triangles and 122 materials, including transparent glazing, six clearcoat finishes, eight emissive materials and all four named tire sidewalls. The imported car spans 2.084 m across, 1.740 m high to the aerial and 4.334 m long. This checks asset interchange. The film itself uses Riffglass WebGL 2.

The [motion audit](../benchmarks/blackwater-motion.json) compares each internal picture to both neighbors within its shot. It checks for a reversal in mean luma of at least 8/255 on both sides. A separate count flags individual pixels brighter than both neighbors by 48/255 or more at 960 × 540. This catches moving glints, fine gravel and thin edges that can disappear in a frame average. The reported patch starts at the top left of the busiest 60 × 60 tile. Check it in the film before attributing a peak to flicker.

### Decoded RS film

All 306 pictures have distinct RGB hashes and exact 60 fps timestamps. Neither shot had a flagged hold, jump or whole-frame flash. A headlamp edge at frame 1 and sunlit gravel at frame 194 produced the highest local transient counts. Inspection shows both crossing the corresponding tile. The MP4 scored 0.9735 mean SSIM and 42.40 dB PSNR against its own rendered frames. These scores measure encoding loss only.

In frames 120–188, look for the reflected lamps below y 840 in the original 1920 × 1080 frames. Count red pixels with R > 110, R − G > 50 and R − B > 50. In x 400–899 and 900–1449 both boxes contain at least 100 such pixels on every frame from 155 through 176, in both the original PNGs and the decoded movie. This is a visibility check for this camera. The separate mirror control above tests what supplied the image.

## Shot acceptance

| Status | Reference moment | Required result |
| --- | --- | --- |
| [x] | Review the uploaded master | Inspect the source at 0.25, 2.45, 3.55, 4.18, 5.15, 7.56, 8.18, 10.13, 12.63 and 15.85 seconds. Inspect a decoded Sable Pass frame at the same display size. |
| [x] | Rear-quarter pass at 3.55–4.18 s | In one moving shot, read the silhouette, rear lamps, wheel tread and door detail. Each visible tire sits on the road. Show dark ruts, granular wet highlights and irregular foliage at three depths. Backlit mist carries the eye down the road. Separate translucent spray from bright drops and dark gravel. |
| [x] | Macro at 5–9 s | Travel through debris into an optical focus change. Resolve an identifiable inverted car feature through a curved water boundary. The same feature outside the bead is visibly defocused. Inspect multiple frames for stable focus and bokeh. |
| [x] | Storm at 12.63–15.85 s | Use separate cars with lights that illuminate the road and fog and reflections that move with their sources. Retain readable car paint and silhouettes. Give wet areas distinct boundaries without uniformly glossy terrain. Verify that each feature reads in the encoded motion. |
| [x] | Finished cut | Bring the original dawn drift, optical insert and storm into an 18–30 s edit with visual continuity and purposeful cuts. Deliver and decode 1080p60. Review each shot at full size for temporal artifacts, shadow stability, tire contact and highlight clipping. |
| [ ] | Independent preference | Compare anonymously at matched display size using the [rally review rubric](wet-forest-rally.md#comparison-protocol). |

Preference between finished films still needs independent viewing under matched conditions. Neither the pixel audit nor the interchange tests establish that one engine produces better art.

## Baseline probes

The figures below guide lighting and texture. They measure different compositions at the same display size. The RS probes use decoded RGB and average 2 × 2 luma blocks to 960 × 540. The earlier studies used resized RGB at the same resolution. Luma in code values is `0.2126 R + 0.7152 G + 0.0722 B`. Road contrast is the mean absolute difference between horizontal and vertical neighbors in the half-open rectangle x 585–820, y 360–500. Light separation divides median luma in the sky opening x 500–650, y 0–100 by the dark canopy x 0–200, y 0–105.

| Image | Road luma variation | Opening to canopy |
| --- | ---: | ---: |
| Reference at 3.55 s | 3.74 | 9.86× |
| Reference at 4.18 s | 7.97 | 10.37× |
| Sable Pass frame 88 | 0.50 | 1.56× |
| Blackwater Pursuit frame 37 | 1.20 | 2.59× |
| Blackwater RS frame 114 | 3.01 | 3.89× |
| Blackwater RS frame 119 | 3.25 | 4.49× |

The WebGL RS master clears the 2.0/255 road target on both rear-quarter frames, with 2.32 and 2.99 on the smaller x 670–820, y 400–475 crop. Frame 114 falls just short of 4:1 lighting separation. Frame 119 clears it. Both retain a softer opening than the reference. Visually verify that the added detail comes from the surface and lighting. Use masks or hand-selected regions when changed framing sends a fixed region onto a different subject. Record the crop, chosen frame and renderer. Film quality also depends on motion, optical behavior, composition and temporal stability.

## Earlier studies

- The original detailed coupe exports with 117,315 triangles. Khronos validation found zero errors or warnings in the coupe and in both generated spruce meshes. The trees use 25,462 and 4,278 triangles at near and distant detail levels. [Assets and sources](../examples/sable-pass/)
- Traced frame 40 shows the inverted wheel and orange body through the water bead at 1280 × 720. The background car is blurred. This uses 32 paths per pixel and six bounces. The independently verified 60-frame motion study draws the focus from the car to its image in the bead. The full Inversion edit uses a separate WebGL insert. [Motion study](../examples/sable-pass/blackwater-optics.mp4) [Optical still](../examples/sable-pass/blackwater-optics.jpg)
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
