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
| [Courtyard · WebGL2](docs/benchmarks/stages.md#completed-frames) | **140.64 ms** | 210.09 ms | 33.1% |
| [Courtyard · WebGPU](docs/benchmarks/stages.md#completed-frames) | **322.13 ms** | 389.01 ms | 17.2% |
| [72 mantas · WebGL2](docs/benchmarks/stages.md#completed-frames) | **189.25 ms** | 211.84 ms | 10.7% |
| [72 mantas · WebGPU](docs/benchmarks/stages.md#completed-frames) | **261.00 ms** | 325.02 ms | 19.7% |
| [72 moths · WebGL2](docs/benchmarks/stages.md#completed-frames) | **189.12 ms** | 234.28 ms | 19.3% |
| [72 moths · WebGPU](docs/benchmarks/stages.md#completed-frames) | **243.15 ms** | 297.69 ms | 18.3% |
| [240 frames to MP4 with sound](docs/benchmarks/README.md#delivering-saffron-court-with-sound) | **21.77 s** | 30.52 s | 28.7% |

Chromium 159 · **SwiftShader software rendering** · 640 × 360 · 4× MSAA. The first six rows measure median completed frame time across six fresh browsers each. The last measures a separate warm export. Hardware results can differ.

Riffglass had lower median frame times in all six comparisons. Three.js submitted the WebGL2 moths faster on the CPU, and the [p95 frame times](docs/benchmarks/stages.md#completed-frames) there were too close to call. [Pictures and CPU costs](docs/benchmarks/stages.md#cpu-submission)

[Turn the grain of a brushed plate](docs/benchmarks/README.md#brushed-surfaces-under-rectangular-lights) under a strip light. Across 36 panel scenes, mean RGB error against numerical integration was **1.25/255** for Riffglass and **7.99/255** for Three.js. [See the 18 unbrushed cases](docs/benchmarks/README.md#rectangular-studio-lights) · [Watch study](docs/sidereal.md)

[Methods, images and raw runs](docs/benchmarks/) · [Action plan](docs/release/plan.md) · [Tested platforms](docs/release/support.md)

---

[Language](docs/language.md) · [Studio](docs/studio.md) · [Examples](docs/examples/) · [JavaScript API](docs/javascript-api.md) · [MCP](docs/mcp.md) · [VS Code](docs/editor.md)

**0.1 prerelease** · No npm release or license yet. [Security](SECURITY.md) · [Third-party notices](THIRD_PARTY_NOTICES.md)
