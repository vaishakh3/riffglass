# Wet-road headlight reflections

Three.js r187 and Riffglass drew the same two headlight images on a flat road. The fixture isolates a sharp planar reflection. Both scenes use an 8 × 36 m level plane, a dark chassis and two luminous boxes at the same positions and heights. Three.js uses its standard [Reflector add-on](https://threejs.org/docs/pages/Reflector.html) with an untinted linear-color overlay. Riffglass uses `reflecting()`. The dry control replaces the reflective material with an opaque black surface.

Run from the repository root after installing dependencies. Use a Chrome build with working WebGL2 and WebGPU adapters.

```sh
RIFFGLASS_CHROME="/path/to/chrome" node benchmarks/wet-road.mjs build/wet-road
```

The [driver](../../benchmarks/wet-road.mjs) renders three different wet views, the first view again with a dry surface, and the first wet view again after seeking. Each frame and reflection target is 400 × 224 with one sample per pixel. The driver checks the positions of both direct and reflected headlights through color masks. The first wet view has 32 reflected pixels per lamp. Their centers sit 24.5 px below the direct lights. The dry control has no reflected headlight pixels, and the first and last wet images have identical RGBA digests in each renderer.

| Riffglass profile | Worst mean RGB error vs Three.js, out of 255 | Furthest reflected center |
| --- | ---: | ---: |
| Software | 0.000722 | 0 px |
| WebGL2 | 0 | 0 px |
| WebGPU | 0 | 0 px |

The browser paths reproduced all five Three.js RGBA digests exactly. The run used Node 24.15.0 and Chrome 159.0.8154.113 on an Apple M1 Max with ANGLE Metal for WebGL2 and Apple Metal 3 for WebGPU. Fresh browser processes reproduced the same frame hashes and error measurements. See the [raw report](wet-road.json) for the poses, renderer profiles, shader module digests, coverage counts and per-frame comparisons.

This check exercises the geometry of a reflected headlight image and its disappearance on a dry surface. Roughness, illumination from a spot light, spray, exposure changes, motion blur, and the combined rally scene need their own comparisons. The driver records pictures and does not measure speed.
