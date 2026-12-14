<h1 align="center"><img src="docs/media/mark.svg" width="39" alt=""> Riffglass</h1>

<p align="center"><strong>A typed language for 3D games and films.</strong><br>
Build a world, play it in a browser, then direct the replay.</p>

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/media/tidemark.jpg">
  <img width="100%" src="docs/media/reel.webp" alt="A hydrofoil races through a gate, a manta swims above the reef, focus shifts between brass-ringed planets, orange blossoms frame a perfume bottle, and a camera glides through a courtyard.">
</picture>

<div align="center">

[**Tidemark**](docs/examples/tidemark/) · [**Pelagic**](docs/examples/pelagic/) · [**Meridian**](docs/examples/meridian.rg) · [**Solstice**](docs/path-tracing.md#solstice) · [**Saffron Court**](docs/examples/court.rg)

</div>

## Race the strait

With [Node.js 22+](https://nodejs.org/), build the first game in the reel.

```sh
git clone https://github.com/vaishakh3/riffglass.git
cd riffglass
npm ci --ignore-scripts
node bin/riffglass.mjs build Tidemark --project docs/examples/tidemark
```

Open `docs/examples/tidemark/build/play/tidemark.html` offline. Steer with **← →** and hold **Space** to boost. Can you clear all nine gates in under 15 seconds?

## Film the finish

The [12-second film](docs/examples/tidemark/README.md#render-the-recorded-route) cuts on game events. Its last shot starts one second before you finish, however fast you race.

```riffglass excerpt=docs/examples/tidemark/main.rg
let finish = run.events<Finish>().exactlyOne()
let coast = race.window(finish.time - 1s, finish.time + 2s).interpolated()
```

Keep the performance. Change the [camera and focus](docs/render-quality.md), [trace light through glass](docs/path-tracing.md), or [mix a new score](docs/audio-mix.md). Export [GLB](docs/scenes.md), [OpenEXR](docs/path-tracing.md#linear-openexr-plates) or MP4 with stereo sound.

## Measured against Three.js

| Matched workload | Riffglass | Three.js r187 | Time saved |
| :--- | ---: | ---: | ---: |
| [Courtyard · WebGL2](docs/benchmarks/README.md#a-moving-camera-in-saffron-court) | **72.42 ms** | 105.78 ms | 31.5% |
| [Courtyard · WebGPU](docs/benchmarks/README.md#webgpu-courtyard) | **108.18 ms** | 136.11 ms | 20.5% |
| [72 mantas · WebGL2](docs/benchmarks/README.md#instanced-school-after-the-animation-update) | 192.72 ms | 190.48 ms | −1.2% |
| [72 mantas · WebGPU](docs/benchmarks/README.md#instanced-school-after-the-animation-update) | **229.81 ms** | 312.54 ms | 26.5% |
| [240 frames to MP4 with sound](docs/benchmarks/README.md#delivering-saffron-court-with-sound) | **21.77 s** | 30.52 s | 28.7% |

Chromium 159 · SwiftShader **software rendering** · 640 × 360 · 4× MSAA. Each row compares matched runs using median completed frame time or total export time. Hardware results can differ.

On WebGL2, Riffglass submitted the 72 animated mantas in **0.78 ms** vs **1.44 ms** for instanced Three.js. The full frame took slightly longer and the [95% interval](docs/benchmarks/README.md#instanced-school-after-the-animation-update) includes a tie.

[Rectangular lights](docs/benchmarks/README.md#rectangular-studio-lights) · Across 18 test scenes, mean RGB error against numerical integration was **0.31/255** for Riffglass and **1.40/255** for Three.js. [See the lights on a mechanical watch.](docs/sidereal.md)

[Methods, images and raw runs](docs/benchmarks/) · [Action plan](docs/release/plan.md) · [Tested platforms](docs/release/support.md)

---

[Language](docs/language.md) · [Studio](docs/studio.md) · [Examples](docs/examples/) · [JavaScript API](docs/javascript-api.md) · [MCP](docs/mcp.md) · [VS Code](docs/editor.md)

**0.1 prerelease** · No npm release or license yet. [Security](SECURITY.md) · [Third-party notices](THIRD_PARTY_NOTICES.md)
