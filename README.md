<h1 align="center"><img src="https://raw.githubusercontent.com/vaishakh3/riffglass/main/docs/media/mark.svg" width="39" alt=""> Riffglass</h1>

<p align="center"><strong>A typed language for 3D games and films.</strong><br>
Build a world, play it in a browser, then direct the replay.</p>

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="https://raw.githubusercontent.com/vaishakh3/riffglass/main/docs/media/tidemark.jpg">
  <img width="100%" src="https://raw.githubusercontent.com/vaishakh3/riffglass/main/docs/media/reel.webp" alt="A hydrofoil races through a gate, a manta swims above the reef, focus shifts between brass-ringed planets, orange blossoms frame a perfume bottle, and a camera glides through a courtyard.">
</picture>

<div align="center">

[**Tidemark**](docs/examples/tidemark/) · [**Pelagic**](docs/examples/pelagic/) · [**Meridian**](docs/examples/meridian.rg) · [**Solstice**](docs/path-tracing.md#solstice) · [**Saffron Court**](docs/examples/court.rg)

</div>

## Race the strait

Build the first game in the reel with [Node.js 22+](https://nodejs.org/). For a local `.tgz`, [install the archive and try Switchyard](docs/install.md).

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

| [Watch *Evening Service* · 12 s proxy](https://raw.githubusercontent.com/vaishakh3/riffglass/main/docs/benchmarks/demos/tidelands/Evening.mp4) | [Watch *Solstice* · 5 s at 1080p](https://raw.githubusercontent.com/vaishakh3/riffglass/main/docs/benchmarks/films/Solstice.mp4) |
| :--- | :--- |
| [![A paddle ferry sails beneath the lantern bridge at sunset](https://raw.githubusercontent.com/vaishakh3/riffglass/main/docs/examples/tidelands/opening.jpg)](https://raw.githubusercontent.com/vaishakh3/riffglass/main/docs/benchmarks/demos/tidelands/Evening.mp4) | [![Light shines through a perfume bottle between a whole orange and a cut half](https://raw.githubusercontent.com/vaishakh3/riffglass/main/docs/benchmarks/films/Solstice-film.jpg)](https://raw.githubusercontent.com/vaishakh3/riffglass/main/docs/benchmarks/films/Solstice.mp4) |
| [Steer the ferry in **Tidelands**](docs/examples/tidelands/README.md#cast-off). [Cut your crossing into six shots](docs/examples/tidelands/README.md#film-the-crossing). | [Trace sunlight through **Solstice**](docs/path-tracing.md#solstice) or [direct a new edition](docs/solstice-campaign.md#direct-an-edition). |

[**Fly Sunthread**](docs/examples/sunthread/) · Thread six gates through 1,037 city props. Cut a three-shot film on the beat or [take the course into Three.js](docs/formats.md#gpu-instances-in-a-frozen-scene).

[**Watch Inversion · 18.6 s at 1080p60**](https://raw.githubusercontent.com/vaishakh3/riffglass/main/docs/examples/sable-pass/inversion.mp4) · Follow Vector 04 from sunlit gravel into a single droplet, then through the rain. [Rebuild the car and seven shots](docs/examples/sable-pass/README.md#inversion).

[![The rally coupe, its inverted image in a droplet and the two-car storm](https://raw.githubusercontent.com/vaishakh3/riffglass/main/docs/examples/sable-pass/inversion.jpg)](https://raw.githubusercontent.com/vaishakh3/riffglass/main/docs/examples/sable-pass/inversion.mp4)

[**Drive Sable Pass**](docs/examples/sable-pass/) · Run a wet spruce stage, recut the recorded finish, or watch the roadside focus pull. [Rally milestone](https://github.com/vaishakh3/riffglass/blob/main/docs/release/wet-forest-rally.md)

## Measured against Three.js

| Matched workload | Riffglass | Three.js r187 | Time saved |
| :--- | ---: | ---: | ---: |
| [Courtyard · WebGL2](https://github.com/vaishakh3/riffglass/blob/main/docs/benchmarks/stages.md#completed-frames) | **140.64 ms** | 210.09 ms | 33.1% |
| [Courtyard · WebGPU](https://github.com/vaishakh3/riffglass/blob/main/docs/benchmarks/stages.md#completed-frames) | **322.13 ms** | 389.01 ms | 17.2% |
| [72 mantas · WebGL2](https://github.com/vaishakh3/riffglass/blob/main/docs/benchmarks/stages.md#completed-frames) | **189.25 ms** | 211.84 ms | 10.7% |
| [72 mantas · WebGPU](https://github.com/vaishakh3/riffglass/blob/main/docs/benchmarks/stages.md#completed-frames) | **261.00 ms** | 325.02 ms | 19.7% |
| [72 moths · WebGL2](https://github.com/vaishakh3/riffglass/blob/main/docs/benchmarks/stages.md#completed-frames) | **189.12 ms** | 234.28 ms | 19.3% |
| [72 moths · WebGPU](https://github.com/vaishakh3/riffglass/blob/main/docs/benchmarks/stages.md#completed-frames) | **243.15 ms** | 297.69 ms | 18.3% |
| [240 frames to MP4 with sound](https://github.com/vaishakh3/riffglass/blob/main/docs/benchmarks/README.md#delivering-saffron-court-with-sound) | **21.77 s** | 30.52 s | 28.7% |

Chromium 159 · **SwiftShader software rendering** · 640 × 360 · 4× MSAA. The first six rows measure median completed frame time across six fresh browsers each. The last measures a separate warm export. Hardware results can differ.

Riffglass had lower median frame times in all six comparisons. Three.js submitted the WebGL2 moths faster on the CPU, and the [p95 frame times](https://github.com/vaishakh3/riffglass/blob/main/docs/benchmarks/stages.md#completed-frames) there were too close to call. [Pictures and CPU costs](https://github.com/vaishakh3/riffglass/blob/main/docs/benchmarks/stages.md#cpu-submission)

[Turn the grain of a brushed plate](https://github.com/vaishakh3/riffglass/blob/main/docs/benchmarks/README.md#brushed-surfaces-under-rectangular-lights) under a strip light. Across 36 panel scenes, mean RGB error against numerical integration was **1.25/255** for Riffglass and **7.99/255** for Three.js. [See the 18 unbrushed cases](https://github.com/vaishakh3/riffglass/blob/main/docs/benchmarks/README.md#rectangular-studio-lights) · [Sidereal watch study](docs/sidereal.md)

On [six edits to one synth](https://github.com/vaishakh3/riffglass/tree/main/docs/release/agent-proof/literal), Qwen 7B delivered **1/6 in Riffglass** and **5/6 in Three.js**. One interrupted Riffglass attempt counted as a miss.

[Methods, images and raw runs](https://github.com/vaishakh3/riffglass/tree/main/docs/benchmarks) · [Action plan](https://github.com/vaishakh3/riffglass/blob/main/docs/release/plan.md) · [Tested platforms](https://github.com/vaishakh3/riffglass/blob/main/docs/release/support.md)

---

[Language](docs/language.md) · [Studio](docs/studio.md) · [Examples](docs/examples/) · [JavaScript API](docs/javascript-api.md) · [MCP](docs/mcp.md) · [VS Code](docs/editor.md)

**0.1 prerelease** · No npm release or license yet. [Security](SECURITY.md) · [Third-party notices](THIRD_PARTY_NOTICES.md)
