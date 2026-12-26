# Blackwater visual quality

The [18-second reference](https://x.com/threejs/status/2136617940510548213) is a 1920 × 1080, 60 fps film. The first Sable Pass release proves the shared game and film workflow. Its sparse spray, simplified surfaces and bright, even forest leave major visual gaps. Blackwater uses original assets and checks one shot at a time against those gaps.

## Shot acceptance

| Status | Reference moment | Required result |
| --- | --- | --- |
| [x] | Review the uploaded master | Inspect the source at 0.25, 2.45, 3.55, 4.18, 5.15, 7.56, 8.18, 10.13, 12.63 and 15.85 seconds. Inspect a decoded Sable Pass frame at the same display size. |
| [ ] | Rear-quarter pass at 3.55–4.18 s | In one moving shot, read the silhouette, rear lamps, wheel tread and door detail. Each visible tire sits on the road. Show dark ruts, granular wet highlights and irregular foliage at three depths. Backlit mist carries the eye down the road. Separate translucent spray from bright drops and dark gravel. |
| [ ] | Macro at 5–9 s | Travel through debris into an optical focus change. Resolve an identifiable inverted car feature through a curved water boundary. The same feature outside the bead is visibly defocused. Inspect multiple frames for stable focus and bokeh. |
| [ ] | Storm at 12.63–15.85 s | Use separate cars with lights that illuminate the road and fog and reflections that move with their sources. Retain readable car paint and silhouettes. Give wet areas distinct boundaries without uniformly glossy terrain. Verify that each feature reads in the encoded motion. |
| [ ] | Finished cut | Bring the original dawn drift, optical insert and storm into an 18–30 s edit with visual continuity and purposeful cuts. Deliver and decode 1080p60. Review each shot at full size for temporal artifacts, shadow stability, tire contact and highlight clipping. Compare anonymously at matched display size using the [rally review rubric](wet-forest-rally.md#comparison-protocol). |

The first engineering checkpoint is one convincing rear-quarter shot. Work first on the scene's road, forest, spray and contact. Audit the other shots separately before spending on a full-length master.

## Baseline probes

The figures below guide lighting and texture. They measure different compositions at the same display size. The probes use decoded RGB resized to 960 × 540. Luma in code values is `0.2126 R + 0.7152 G + 0.0722 B`. Road contrast is the mean absolute difference between horizontal and vertical neighbors in the half-open rectangle x 585–820, y 360–500. Light separation divides median luma in the sky opening x 500–650, y 0–100 by the dark canopy x 0–200, y 0–105.

| Image | Road luma variation | Opening to canopy |
| --- | ---: | ---: |
| Reference at 3.55 s | 3.74 | 9.86× |
| Reference at 4.18 s | 7.97 | 10.37× |
| Sable Pass frame 88 | 0.50 | 1.56× |
| Blackwater Pursuit frame 37 | 1.20 | 2.59× |

For the next rear-quarter shot, use at least 2.0/255 road variation and 4:1 lighting separation as initial targets on comparable areas. Visually verify that the added detail comes from the surface and lighting. Use masks or hand-selected regions when changed framing sends a fixed region onto a different subject. Record the crop, chosen frame and renderer. Film quality also depends on motion, optical behavior, composition and temporal stability.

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
