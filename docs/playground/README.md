# Browser playground measurements

[Desktop capture](film-1280.png) · [Phone layout](film-390.png) · [Before](before.json) · [After](after.json) · [Creator guide](../playground.md)

The revised playground puts the preview and live controls first on small screens. On a 390 × 844 viewport the top of the canvas moved up **372 CSS pixels**. All six settings fit on the first screen. On a 320 × 640 viewport the first two fit. Users can scroll to reach the remaining settings and the source editor.

| Viewport | Original film canvas | Revised film canvas | Top edge before → after | Fully visible settings before → after |
| --- | --- | --- | --- | --- |
| 1280 × 760 | 608 × 342 | 677 × 381 | 200 → 120 | 0 → 6 |
| 390 × 844 | 358 × 201 | 362 × 204 | 541 → 169 | 0 → 6 |
| 320 × 640 | 228 × 128 | 292 × 164 | 424 → 169 | 0 → 2 |

Measurements use the default **Turning beacon** example, paused at zero, followed by one selection of **Beacon** to view the model. All sizes are rounded CSS pixels at device scale 1. Each viewport starts with fresh browser storage. Both versions already offered the model after one selection and the GLB after a download click. Now four model settings can change the geometry or colors directly. The timeline adds two more for camera angle and duration. The nine bundled examples expose settings on all 13 exports.

## What changed for the editor and renderer

The desktop preview gained 24% in displayed area. The desktop source textarea shrank from 639 × 613 to 514 × 541, with a separate line gutter. At 390 × 844 the source textarea now starts at y = 891. Long lines scroll inside the editor. Neither version overflowed the viewport horizontally.

The original example used three shapes and three static shots. The new example uses a 17-part, 6,656-triangle lantern and a continuous turntable with bloom. In these single runs the desktop worker reported 1,387 ms for the original film and 2,963 ms for the revised one. The new example also took longer at both emulated phone sizes. The machine was shared with other jobs, the scenes differ and the status excludes page and engine startup. These times cannot isolate UI overhead or establish typical device performance. No real phones or human usability sessions were involved.

## Edit latency on the same box

[SwiftShader samples](edit-time.json) · [Software samples](edit-time-software.json) · [Probe](edit-time.mjs)

One small, untextured box lets both revisions compile identical Riffglass source and draw matching geometry. The probe edits only the width, waits for a completed frame and checks for changed pixels. It tests the old page's editor, the revised editor and the revised page's numeric control. The controls write the exact same source text. The test dispatches synthetic events, so it excludes time a person spends finding the setting and typing.

| Renderer | Method | Median ms | Range ms | Below 1 s |
| --- | --- | ---: | ---: | ---: |
| SwiftShader | Original source editor | 586 | 407–1,167 | 13/16 |
| SwiftShader | Revised source editor | 604 | 381–1,502 | 13/16 |
| SwiftShader | Revised control | 474 | 216–1,606 | 12/16 |
| Software fallback | Original source editor | 469 | 348–686 | 16/16 |
| Software fallback | Revised source editor | 456 | 347–1,129 | 15/16 |
| Software fallback | Revised control | 265 | 133–766 | 16/16 |

The guided edit had the lowest median in each run. The SwiftShader control also had the longest single delay. A one-second target was inconsistent on that path. The source editor waits 250 ms after typing. Controls schedule an update after 90 ms and allow another while a drag is in progress.

Each path made eight different width edits twice, reversing path order for the second pass. Each pass started in a clean page at 1280 × 760 after loading the box. The timer runs in the page from dispatch through the first animation callback where compilation has finished, the frame counter has advanced and a 96 × 54 red-channel checksum has changed. At each width those checksums matched across all three paths within each renderer. This coarse check catches stale pictures. It cannot prove full-image equivalence. Pixel readback is included in elapsed time. Raw results retain all observations from these runs.

SwiftShader handles WebGL2 at 960 × 540. The software fallback draws at 480 × 270 and scales up. Both ran on the CPU. The shared host had changing load, and no timing here measures physical GPU performance. Chromium's WebGL disable flag alone left worker WebGL enabled in an initial check. The software run uses all the disable flags in its JSON and verifies that the fallback canvas is visible.

### Where the time went

Separate traces add timestamps to temporary copies of the revised page and worker. They use eight widths per method. The [first WebGL trace](trace-swiftshader.json) and [first software trace](trace-software.json) grouped animation callbacks and pixel checks together. The [second WebGL trace](readback-swiftshader.json) and [second software trace](readback-software.json) separate the cost of reading pixels. These runs are diagnostic and excluded from the latency table.

| Mean time in the second trace | SwiftShader control | Software control |
| --- | ---: | ---: |
| Change through scheduling and dispatch | 98.81 ms | 92.83 ms |
| Prepare and copy previous frame | 4.55 ms | 0.03 ms |
| Worker compilation and evaluation | 3.29 ms | 0.95 ms |
| Worker drawing call | 3.75 ms | 144.24 ms |
| Worker wait, message overhead and UI update | 37.08 ms | 8.37 ms |
| Wait for a frame with changed pixels | 129.66 ms | 15.20 ms |
| Pixel probe, including readback stalls | 370.26 ms | 0.28 ms |

WebGL submits drawing asynchronously. Its worker drawing call covers submission only. Reading pixels can force outstanding work to finish and the measurement can itself delay the browser. The normal editor has no checksum or polling readback. A browser trace on a physical GPU would help distinguish rendering from compositor scheduling. The fallback spends most time rasterizing and scheduling. The [slider experiment](drag.md) measures temporary drafts while a pointer is moving and checks every settled frame before download.

## Regression checks

- The control tests check exact edits and undo across neighboring literals and CRLF source files, reject stale edits, and evaluate every export at both numeric extremes. The two sweeps set all numeric controls to their minimum or maximum together. They do not exhaust the combinations.
- Chromium rendered two 960 × 540 PNG downloads from the same paused frame. Over 1,500 pixels lost at least 20 red levels and gained at least 20 blue levels after changing enamel. The timeline also produced a lit picture when scrubbed fully right.
- Two GLBs had zero validation errors with glTF Validator 2.0.0-dev.3.10. Three.js 0.187.0 read the edited enamel and measured a 0.30 m increase in height within 1 mm. Changing rails from six to nine raised the inspected part count from 17 to 20.
- An emulated touch tap changed the lens height. Undo restored 0.72 m. A clean reader opened a link carrying edits to two files, including multiline text and a Boolean.

Earlier runs caught a displaced test click that missed Play, a native change event during target switching, duplicate trim keys, invalid procedural texture settings and excess tree recursion. A follow-up probe also caught loss of a pending file edit on tab switches, caption undo after entering a hex value, and failure to encode long links. The mobile regression tests now verify all three fixes. The game check now clicks the actual Play button and still verifies ticks and changed pixels. The controls ignore late events from discarded fields. The examples use distinct trim keys, vary the noise seed, keep relief positive and cap recursion at four levels.

## Accessibility

The layout script ran axe-core 4.10.3 with the WCAG tags listed in each JSON file on the paused film. It recorded zero violations across both revisions and all three viewports. The revised desktop run passed 27 applicable rules and each phone layout passed 26. Both desktop runs left the textarea color contrast for review. The opaque CSS foreground and background gave 15.03∶1 originally and 16.55∶1 after the change, using WCAG relative luminance.

The separate keyboard test reached all 30 expected desktop stops and found a visible focus style on each. Automated checks cover only a subset of accessibility. Screen reader use, real touch hardware and full WCAG conformance remain unverified.

## Reproduce

From a checkout with the dependencies installed, point `RIFFGLASS_CHROME` to a local Chromium executable. These captures used Chromium 159.0.8154.6, Playwright 1.65.1, SwiftShader via ANGLE, Node 24.22.3 and one logical CPU on Linux. The script extracts each trusted revision with Git, builds its static site in a temporary directory and serves it only on loopback. It needs `tar` and access to the recorded Git objects. The raw layout reports retain their original commit IDs. After an authorship correction the Git trees stayed identical. The commands below use the revised commits with those same `tree` values.

```sh
out=$(mktemp -d)
node docs/playground/measure.mjs cdf42ef628b8af87dc3c42b507f4f24ea9e66a21 "$out/before"
node docs/playground/measure.mjs 4e488b2f9b9fd73732c3517d75e9f7ad4e5ac94e "$out/after"
before=cdf42ef628b8af87dc3c42b507f4f24ea9e66a21
after=414654733bd0833fa6fea2247d812bc87370d91a
for renderer in swiftshader software
do
  node docs/playground/edit-time.mjs "$before" "$after" "$out/edit-$renderer.json" "$renderer"
  node docs/playground/edit-time.mjs "$before" "$after" "$out/trace-$renderer.json" "$renderer" trace
  node docs/playground/edit-time.mjs "$before" "$after" "$out/readback-$renderer.json" "$renderer" readback
done
CI=1 RIFFGLASS_ACCESS_REPORT=1 node --test --test-concurrency=1 \
  --test-name-pattern='playground|controls|control edit|mobile preview|all example targets' \
  test/playground.test.mjs test/playground-controls.test.mjs test/accessibility.test.mjs
```

The layout capture used the initial control commit. The latency probe includes the follow-up fixes for pending file edits, links and control scheduling. Both revisions have the same UI and examples.

The [layout script](measure.mjs) writes six screenshots and one JSON file per revision. Full-page captures include changing duration text, so reruns can produce different screenshot hashes. The two linked screenshots above match the revised JSON. The test command runs against the current checkout. In the recorded run all eight selected tests passed.
