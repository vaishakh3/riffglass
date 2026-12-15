# A desk from five recipes

[Model plan](../../../examples/desk.json) · [Turntable](Desk.mp4) · [Delivery and counts](verification.json) · [Plan API](../../../javascript-api.md#start-from-an-editable-prop)

The lamp, three drawers, notebook, seven pencils in a cup and two loose pencils come from five shipped assets. The desk surface is a rounded box. Change the seed to vary the arrangement in the cup or close the drawer without rewriting the other props. This is a hand-written example.

From a checkout with dependencies installed, create a new directory for the study. The redirection replaces the new template file.

```sh
node bin/riffglass.mjs init study --template asset
node bin/riffglass.mjs compose docs/examples/desk.json > study/main.rg
node bin/riffglass.mjs check Film --project study
node bin/riffglass.mjs build Model --editable --project study
node bin/riffglass.mjs render Film --project study --size 640x480 --renderer webgl \
  --spatial 2 --temporal 2 --shutter 144 --chrome "$RIFFGLASS_CHROME"
node bin/riffglass.mjs verify-film build/film.640x480.aa2.t2-s144.webgl.video.manifest.json \
  --project study --compare
node --test test/recipe-plan.test.mjs
```

The film commands need FFmpeg, FFprobe and a Playwright-compatible Chromium executable. For this run, Chromium 159 used Mesa llvmpipe on Linux with Node 24.22.3 and FFmpeg 7.1.5. Every delivered frame was decoded against its source PNG. Mean SSIM was 0.9984 and the worst frame scored 0.997838. The soundtrack is silent. This shows the fitted turn from all sides. The lamp shade and drawer occlude parts during the turn.

| Measurement | Result |
| --- | ---: |
| JSON sent, minified | 893 bytes · 346 tokens |
| Standalone `main.rg` | 20,812 bytes · 8,089 tokens |
| Controls | 33 for the model, 4 more for the film |
| Geometry | 117 pieces · 87 part keys · 23,316 triangles |
| Single-mesh GLB | 1,139,356 bytes |
| Editable GLB | 1,248,828 bytes · 87 part nodes · 18 group nodes |

These are representation sizes. For the token counts, use `js-tiktoken@1.0.21` with `getEncoding('o200k_base')` and encode `JSON.stringify(JSON.parse(planText))` and `composeModel(JSON.parse(planText))` separately. They exclude instructions, tool definitions, feedback, conversation history and any repairs. This example exceeds the separate simple-object pilot's geometry and source budgets.

The [import check](check.mjs) runs both exports through Khronos glTF Validator and Three.js r187. Both yielded zero validator messages, with the same triangle total and one drawer clip. After loading, all 87 named objects can be selected in the editable version. ID prefixes preserve repeated parts. The tests compare each standalone asset to its direct import, exercise both ends of the input ranges and check that a change of lamp tilt edits one literal.

```sh
node docs/benchmarks/demos/desk/check.mjs study
```

To repeat the token counts, pass the directory of an external installation as a second argument. Keep generated files separate from the tracked examples.
