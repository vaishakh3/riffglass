# Inspect a model or film

Send a contact sheet and a short question to a visual reviewer. For example, ask which features of the radio establish its scale, whether the handle meets the cabinet, and what breaks the silhouette in profile. Keep the measurements alongside the PNG so a reviewer can name the view, frame and part to change.

![Radio in front, three-quarter, right, back, left and high views](examples/radio-views.png)

## Six angles in one call

From a checkout with dependencies installed, make a new project and inspect the [radio](examples/radio.json).

```sh
node bin/riffglass.mjs init radio --template asset
node bin/riffglass.mjs compose docs/examples/radio.json > radio/main.rg
node bin/riffglass.mjs inspect Model --project radio --json
node bin/riffglass.mjs inspect Film --project radio --subject product --frames 0,12,24,36,46
```

The first sheet is `radio/build/_inspection/Model.png`. Use `--out build/_inspection/review.png` to give it another name. Each label sits below the actual picture. A warm label marks a tile with flags. The radio has 9,096 triangles. The front grid found 16 of its 24 named parts. The six views found all 24, including the socket and rear vents.

- Mesh defaults to 240×240 per view, with a fitted camera and studio light. Use `--views front,quarter,right,back,left,high,low,rear` for all eight. Front looks from positive Z and right from positive X. Angles are relative to the exported model.
- `parts` lists unique named groups or generated piece numbers. `partIndices` and `unsampledParts` use zero-based indices into that order. The first 128 labels, first 64 hits per tile and first 64 misses are listed. A corresponding `Total` field indicates truncation.
- A part can be visible on the asset and missing from every film sample. A miss can indicate a thin feature, an occluder, clipping or an enclosed solid. Zoom in or use more angles before deciding.

## Check a named part

Which pieces hide the radio’s rear port? Keep the whole model in view and compare the rays that reach the port with those that would reach it in isolation.

```sh
node bin/riffglass.mjs inspect Model --project radio --part port --views front,back --size 144x96 --json
```

From the front, the dial and pointer block all 41 rays to the port. From the back, 45 of 61 rays reach it and the socket blocks the rest. Check `tiles[].subject.visible`, `potential` and `blockers` for those counts. The full model still determines the camera, `tile.coverage` and `partIndices`. The label changes color on a flagged view.

Use an exact, case-sensitive key such as `pair/stud`. All pieces with that key count together. Generated numbers such as `#1` cannot select a part. A missing key produces `missing-part`. The 89×89 grid treats surfaces as opaque. With zero hits in isolation (`unsampled`) or just one to three (`sparse`), `subject.visibility` is `null`. Up to eight blockers are listed in descending hit count, with `blockersTotal` if more were found.

For a film that orbits a hidden part, [try a different start angle](javascript-api.md#reveal-a-hidden-detail). Check both contact sheets. [Two studs](benchmarks/angle-recovery/) passed the ray test while barely standing out against their backing.

### Check the visible edge

A clear line of sight does not guarantee that a detail stands out. When you select a part, `tiles[].contrast` measures the displayed color change where that part meets another surface or the background. The measure uses each unlabelled preview tile at its native resolution. No extra view, isolation render or color change is involved.

- `pixels` counts the selected object’s visible part pixels after depth testing. Multiple pieces sharing a key count together. `touchesBorder` indicates contact with the frame.
- `pairs` counts horizontal and vertical neighbors across the visible edge, including occluders. Each side counts once. Offscreen neighbors do not count. `excludedPairs` counts boundaries with a nonopaque endpoint.
- `deltaE` summarizes the OKLab distance in D65 sRGB. `deltaL` is the absolute lightness change. `deltaC` compares chroma magnitudes. `deltaAB` includes changes in hue at constant chroma. Each reports `p10`, `median` and `p90`. With zero pairs all four summaries and `nearEqualFraction` are `null`.
- `nearEqualPairs` counts unrounded distances below `nearEqualThreshold` (0.02). Divide by `pairs` for `nearEqualFraction`. This descriptive bin uses the scale in [CSS Color 4](https://www.w3.org/TR/css-color-4/). It cannot establish readability, accessibility or viewer preference.

[See the 64-frame comparison](benchmarks/angle-recovery/#do-the-revealed-edges-stand-out) for a dial, rear port, key and two studs.

The edge needs one lit opaque raster view. `contrast.reason` records `transparent` for visible translucent geometry or clear water and `requires-single-lit-view` for unlit, captioned or composited pictures. Film tiles use layout lighting and a pinhole view. Bloom, shadows, framing and resolution can change these measurements. Review the image at delivery size before choosing a finish.

## Look at an unsaved change

```sh
riffglass init bridges --template asset
printf 'Set deck finish to #233748' | riffglass inspect CreekCrossing --project bridges --input - --views front,quarter,high,back --size 200x160 --compare --out build/_inspection/review.png --json
```

Read one request from stdin or a project-relative `.txt` file. The CLI writes the proposed pictures to `review.png` and the matched originals to `review.saved.png`. Without `--out` the draft name is `CreekCrossing.draft.png`. Omit `--compare` to draw only the draft. Source stays unchanged.

Read `status` before opening a file. A refusal returns `declined` with a reason and writes nothing. An earlier sheet may still exist. For `proposed`, check `affectedTargets`, `inspection.output` and, when requested, `comparison.saved.output` and `comparison.changedPixels`. The counts exclude the labels. Film comparisons use absolute frame numbers from the draft, so choose frames common to both cuts. See [the SDK](javascript-api.md#preview-before-saving) for details.

For [the train](javascript-api.md#move-a-named-part), run `riffglass check Model --sheet placements --json`. Create `move.json` in the project, replacing the placeholder with the current `sheetRevision`.

```json
{
  "sheetRevision": "<digest from the placement sheet>",
  "move": "Could the wagon go to the right of the engine?"
}
```

Use `inspect` to check the geometry and compare the draft with the saved model.

```sh
riffglass inspect Model --input move.json --compare --views front,quarter,right,back --json
```

For `proposed`, confirm `child` is `wagon`, `support` is `engine` and `side` is `right`. You can also supply those three fields in place of `move`. Check `audit.moved` for the wagon and lamp. It gives each displacement in metres.

If `fitSize` would resize a part, the move is refused. To keep the pieces at their original sizes and allow the overall dimension to change, add `"keepPartSizes": true`. Review `fit` for the previous and new dimension in metres. The [lamp example](javascript-api.md#keep-part-sizes) shows why the train gets taller.

Both forms need a JSON file and a current placement sheet revision. A `.txt` file or stdin supplies a control direction. `propose` only handles literal control changes.

## Measure a joint

Add `--contacts` to a mesh inspection to check nearby surfaces. Use `--pair` to focus on one joint. Both keep the same PNG and return advisory measurements in metres. The [part contact guide](part-contacts.md) covers deliberate overlaps, partial results, a reviewed repair and independent geometry checks.

```sh
node bin/riffglass.mjs inspect Cabinet --project docs/examples/workshop --pair case,drawer3/tray --views quarter --json
```

The drawer fits inside the case with 1.5 mm of clearance. The SDK and `riffglass_inspect` accept `contacts: true` or `contacts: ["case", "drawer3/tray"]`. Use the same pair before and after an unsaved patch. An omitted pair in the summary means the distance still needs a focused check.

## Find a moment

Run the [Aphelion capture](examples/aphelion/README.md) first. From the same project directory, inspect all six contacts, then isolate the last shot that contains a contact.

```sh
node ../../../bin/riffglass.mjs inspect Eclipse --subject moon --event-fraction fraction --frames 66,108,150,189,225,264 --json
node ../../../bin/riffglass.mjs inspect Eclipse --subject moon --shot eclipse --event-fraction fraction --count 4 --out build/_inspection/finish.png
node ../../../bin/riffglass.mjs framing Eclipse --subject moon --margin 0.02 --shot eclipse
node ../../../bin/riffglass.mjs render Eclipse --shot eclipse --preset proxy
```

![Eclipse at three ball contacts and three banks](examples/aphelion/contacts.png)

The last ball contact is frame 264. The tick's end lands at 271 because of slow motion. `--event-fraction fraction` uses the event's own numeric `fraction` field in [0,1] on the same clock as `timeAt`. Supply the actual field name. A missing field or omitted option selects the tick end. Markers follow the clip's trim and speed and use the first picture at or after the event. If multiple events land on one frame the report shows the first.

- Video defaults to six 256×144 tiles. Specify 2–8 via `--count` or request 1–8 distinct absolute zero-based indices in any order via `--frames`. `--shot` restricts either form to that shot. The reported range excludes its end.
- Automatic selection starts with both ends. When space allows, it includes event, transition and animation landmarks and reserves space for visual change. Up to 16 thumbnails guide the remaining choices by mean absolute RGBA difference from the closest selection. Ties prefer the largest time gap. `reasons` lists the landmarks at each picture. `markerLimit` means a scan reached its 4,096-entry budget. A sample can miss a cut, a brief flash or an entire action. Check important frames explicitly.
- For an animated rectangular light (`withPanelTrack`) in a base shot or a captured 3D game clip, the selector can move up to four nearby uniform probes to interior light keys. It keeps reserved landmarks and possible subject turns. A key only suggests when to look. A `change` tag still requires different thumbnail pixels. A separate scan covers up to 4,096 interior light keys across the range. Dense cues, very short pulses between output frames and changes between the remaining probes can still be missed.
- With `--subject`, automatic selection also checks the subject’s world position on the same thumbnails. A sharp change of direction in a position track on the subject or its parent can nominate extra candidates within the 16-probe limit. A `subject-turn` tile marks a sampled bend beyond 90°. Among such bends, selection favors the biggest difference between the path through a bend and a straight line between its neighbors. Events, cuts and endpoints keep their reserved slots.
- For [interpolated 3D game takes](scenes.md), inspection also checks the requested object’s recorded positions and sphere rebounds between ticks. A missing object, mesh change or move beyond the clip’s `maxDistance` breaks the path even when no thumbnail shows the break. Keep object IDs stable. A replacement with the same ID and mesh within that distance looks like continuous motion. Held takes retain event and image selection.
- A separate budget covers 4,096 recorded ticks and intermediate sweep points across the requested range. If a segment exceeds the remaining budget, inspection skips motion analysis for that segment and subsequent takes. Use `--shot` to narrow the range.
- `subjectTravel` sums distances in metres between successive automatic probes of the subject origin within authored 3D base shots and eligible take segments. Cuts and missing subjects break the measurement. It is absent without a comparable pair, including on explicit frame requests. A camera pan or light sweep can change every image while travel stays zero. A spin in place, deformation or movement between probes can also read as zero. Travel rounds to six decimals. A bend must add over a micrometre compared with the straight line to count as a turn. Check the pose and visibility on either side of a suspected failure.
- A caption can fit the requested picture and overflow a tiny thumbnail. In that case the selector draws at the requested size and averages the pixels into the thumbnail grid. `textProbes` counts these retries. Text that still overflows raises RG438. Increase the tile size or adjust the text.
- The displayed pictures match individual software `layout` previews at the tile size. The change detector alone caps directional shadow maps at 256 pixels per side and reports `probeShadowLimit` if used. Exact selections render zero probes. Layout omits lens sampling and path tracing and can substitute work lighting. Use an authored preview to judge the final materials and light.
- Supply `--subject product` with the actual scene object ID to track pose, coverage, blockers, margin and named part sightings. `--margin 0.05` asks for a five percent inset. `cameraStates` and `subjectPoses` count sampled camera and rigid transform states rounded to six decimals. `distinctImages` counts different unlabelled RGBA pictures. None alone proves motion, timing, articulation or continuity.
- To check one named part, add `--part face/letters` to `--subject post`. Use the full, case-sensitive key. Each tile measures this part’s [margin and visibility](render-quality.md#check-the-framing) even if a pole or support leaves the picture. The pose, travel, automatic frame selection and lists of sampled keys still refer to the whole object. A key seen on one tile can be hidden on another.
- A pinhole ray grid tests the nearest triangle as opaque, including glass. Assets use 89×89 rays. Films use 65×37 or its portrait transpose. Composite pictures include the layers, but geometry facts apply only to the base. Cards and other non-3D frames report `no-camera`. Check the [full framing report](render-quality.md#check-the-framing) and decode the [delivered film](javascript-api.md#render-and-verify-a-film) before accepting the edit.

### A one-frame light pulse

A light briefly illuminates a stationary box. Neither its pose nor the camera changes. At 20 fps, a pulse at 850 ms falls on frame 17 between the old probes at 13 and 20. A three-picture inspection now shows frames 0, 17 and 99.

| Previous selection · 0, 46, 99 | Light keys considered · 0, 17, 99 |
| :---: | :---: |
| ![Three views of a dim box](benchmarks/authoring/pulse-before.png) | ![The middle view shows the box lit at 850 ms](benchmarks/authoring/pulse-after.png) |

The [reproduction](../benchmarks/panel-inspection/METHOD.md) moves the pulse through every interior frame in that five-second shot. With the same 16 probes per request, the previous selector caught 14 of 98 pulses and the new one caught 98 of 98. Each peak changed 484 pixels in a separate 96 × 64 layout preview. Turning the panel away left all pixels unchanged in three control cases, and none received a `change` tag. These offsets test one shot. Other motion may dominate the thumbnail differences.

### A one-frame reversal

The orange actor moves one metre to the right at frame 17 and returns at 18. The blue panel moves throughout the shot. Looking only at full-frame pixel differences missed the reversal. Selecting with `--subject actor` found it on the existing budget of 16 probes.

| Earlier selection | With subject travel |
| --- | --- |
| ![Frames 0, 20 and 99 show the same orange pose](benchmarks/authoring/turn-before.png) | ![Frame 17 now catches the actor to the right](benchmarks/authoring/turn-after.png) |
| One pose in three different pictures | Two poses and 2 m of sampled travel |

It also catches the turn when only the parent moves. With a moving light, a camera pan or three static placements separated by cuts, travel remains zero. The [reproduction](../test/inspect-subject.test.mjs) includes trimming, retiming, counter-motion and a recorded take. A sampled distance is a clue. It can miss a short move with no key near the chosen probes.

### A reversal in a game recording

The [stage test](../test/inspect-take.test.mjs) records a puck at 20 ticks per second. It moves one metre right on tick 17 and returns on tick 18 without emitting an event. The puck changes draw order on every tick, a stripe crosses the background and the camera pans. On an interpolated clip, a three-picture request for `--subject puck` now selects 0, 17 and 99. The earlier selection of 0, 20 and 99 missed the turn. Both used 16 probes.

With a trim and double speed, the visible turn lands on frame 26. Doubling speed from the beginning instead drops the turn between pictures. Inspection reports zero sampled travel there. A recorded impact can suggest **when to look** even between ticks, but the rendered frames still have to show the reversal.

## Use with a model

```js
import { openProject } from 'riffglass';
const project = openProject('radio');
const { png, report } = project.inspect('Film', {
  subject: 'product', frames: [0, 12, 24, 36, 46], size: '256x144'
});
```

The JavaScript API returns PNG bytes in memory. For [MCP](mcp.md), send `riffglass_inspect` the same fields plus `target` and optionally the `fingerprint` from `riffglass_check`. Both server profiles return an image block and structured data. Forward the image to a vision-capable model. A text-only client can use flags and measurements, then route the PNG to a reviewer. No model service is called by Riffglass. Keep the original brief and desired changes separate from tool output.

1. Compare proportions, framing, continuity and occlusion to the brief. Record the relevant frame numbers or angles.
2. Read only the affected declaration. Try an [unsaved patch](mcp.md#review-an-unsaved-change) on the same sheet. Save it with the exact source revision and reviewed target fingerprint.
3. Repeat the same explicit views or frames on the new fingerprint. Verify that the defect is fixed and unaffected areas remain intact. Use `render --frame` or `render --shot` before the full export.

Tile dimensions must be even and between 64 and 320. Sheets allow up to 400,000 triangles per sampled scene and 1,000,000 PNG bytes. MCP runs one inspection at a time per server in a cancellable worker with a 45-second timeout and a 512 MiB V8 old-generation limit. This limit does not bound all process memory. For `RG410`, try a single exact frame, fewer angles or a simpler model. For `RG426`, refresh the target fingerprint. Read-only inspection does not write to the project over MCP.
