# Tidelands

Steer a paddle ferry under a lantern bridge. Ring three bells before tying up at Tower Quay. One crossing becomes [*Evening Service*](../../benchmarks/demos/tidelands/Evening.mp4), a twelve-second film scored to the journey.

![A red and cream ferry passes under the arched footbridge in the late sun](opening.jpg)

## Cast off

From the repository root with Node.js 22 or newer, run

```sh
npm ci --ignore-scripts
cd docs/examples/tidelands
node ../../../bin/riffglass.mjs build
```

Open `build/play/tidelands.html` from disk. Choose **Cast off** and line up the gold needle with the mint zone. Go left, right, left, then ease right for the quay. Each buoy turns gold as it rings. Arrive within 14 seconds for **Evening express**.

| Key | Action |
| --- | --- |
| **↑** or **↓** | Sail forward or reverse to a missed buoy. Release to coast to a stop. |
| **←** or **→** | Steer across the channel. You can slide along the quay until the ferry lines up. |
| **Space** | Sound the whistle and watch the gulls climb. At rest, hold it and use the arrows to look around from the wheelhouse. |
| **Esc** | Pause, adjust resolution, save or download your inputs. |

Touch controls and gamepads work too. On a slower device try **Settings → Resolution → 640 × 360**. The channel has fixed edges and the houses are exteriors. Take your time exploring before you dock.

## Film the crossing

Continue in this directory. Use [the supplied route](route.json) for the first cut. The commands below need FFmpeg, FFprobe and a WebGL2-capable Chromium. Install Chromium with `npx playwright install chromium` or add `--chrome /path/to/chrome` to the render command.

```sh
node ../../../bin/riffglass.mjs capture Tidelands --input route.json --compact --out takes/evening.take
node ../../../bin/riffglass.mjs framing EveningService --subject ferry --preset proxy --margin 0.05 --check
node ../../../bin/riffglass.mjs render EveningService --preset proxy --renderer webgl --loudness=-16
node ../../../bin/riffglass.mjs verify-film build/film/evening.proxy.webgl.video.manifest.json --compare
```

Play `build/film/evening.proxy.webgl.mp4`. Keep the PNG cache until verification finishes. For the still above, render a single frame with `node ../../../bin/riffglass.mjs render EveningService --frame 72 --size 1152x648 --renderer webgl`.

The [six shots](main.rg) follow the same take. The camera drops to water level 120 ms before the first bell, looks back under the arch for the second and climbs above the quay 160 ms after arrival. Each bell adds a little more of the reed line to [the score](score.rg).

To use your own run, start a fresh game and finish it. In **Saves & recording**, download the inputs, copy the file here and replace `route.json` in the capture command. Use the same source and toolchain you played. The last shot runs to the end of the recording, so the film adapts to your time. Complete the crossing within the first 2,048 recorded ticks (about 68 s) to include the arrival. Long runs can exceed the 32 MiB take limit. Run the framing check again and adjust the camera rails for a different course through the inlet.

## Make a four-second cut

Run these commands from the repository root with a new output directory and FFmpeg on your path. The [staging script](create-cut.mjs) copies the game, records the route and adds [Second Bell](second-bell.rg) to that copy. To reuse a crossing add `--take path/to/evening.take` to the first command.

```sh
node docs/examples/tidelands/create-cut.mjs second-bell
node bin/riffglass.mjs check SecondBell --project second-bell
node bin/riffglass.mjs render SecondBell --project second-bell --size 320x180
```

[Second Bell](../../benchmarks/second-bell/) revisits the east bell from the paddle wheel and under the bridge. Compare a new light or roll angle with the last save while the game, recorded crossing and music stay fixed.

## Build another harbor

The build also produces nine GLBs under `build/models/`. See [the recipe guide](../../tidelands.md) for dimensions, paint controls, lighter meshes and [measured results](verified.json). The geometry, surface patterns, sky, music and effects all come from these Riffglass modules. To check the GLBs against their manifests in Blender, run `node benchmarks/tidelands-blender.mjs` from the repository root after building. This optional [import check](blender.json) uses the local `blender` executable.

To reproduce the published checks from the repository root, run the [tests](../../../test/tidelands.test.mjs), then [drive the offline player](../../../benchmarks/tidemark-play.mjs) in Chromium. Pass its downloaded inputs to the [film benchmark](../../../benchmarks/tidelands.mjs). Both scripts accept a Chrome path in `RIFFGLASS_CHROME`.

```sh
node --test test/tidelands.test.mjs
node benchmarks/tidemark-play.mjs --tidelands --pictures --out build/tidelands
node benchmarks/tidelands.mjs --recording build/tidelands/session.inputs.json --movie --keep
```

For a quicker check, run `node benchmarks/tidelands.mjs` on its own. It builds the game and assets, records the supplied route, verifies replay and checks the edit without encoding. The benchmark expects this exact route. Use the capture command above for your own inputs.
