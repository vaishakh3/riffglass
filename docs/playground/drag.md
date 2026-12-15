# Software preview during slider gestures

[Reproduction script](drag.mjs) · [Recorded gestures](drag.json) · [Latency and layout](README.md)

The browser's software renderer draws 480 × 270 frames and scales them to a 960 × 540 canvas. A continuous pointer drag on a numeric control requests temporary 160 × 90 drafts. A visible badge identifies the draft. Stopping for 250 ms, releasing the pointer, cancelling the gesture or switching to the keyboard requests full quality. The browser disables media downloads while the source is pending. A draft can never become the scene used for a PNG, GLB or film playback. The WebGL2 path keeps its normal resolution throughout.

## Results

The candidate produced more visible changes in all eight comparisons. Every final 960 × 540 RGBA hash matched the original for the same scene. Downloaded lantern PNG pixels matched the final canvas, the exported box GLB was byte-identical across runs, and Undo restored the initial source.

| Scene and revision | Picture changes in four drags | Median changes per second | Median release delay | Longest release delay |
| --- | --- | ---: | ---: | ---: |
| Box before | 0, 1, 0, 0 | 0 | 155 ms | 204 ms |
| Box with drafts | 17, 16, 16, 18 | 6.53 | 107.5 ms | 135 ms |
| Lantern before | 0, 0, 0, 0 | 0 | 1,910.5 ms | 1,968 ms |
| Lantern with drafts | 3, 2, 3, 4 | 1.18 | 1,194.5 ms | 1,584 ms |

The first draft appeared in 167–300 ms for the box and 785–1,111 ms for the lantern. The lantern still took over a second to restore on three of four releases. Two individual box releases took longer with drafts in matching run order. This check does not establish smooth real-time playback or full-quality rendering at the draft update rate.

## Decision rule

Retain this change only if the revised page produces more distinct pictures during the same gesture on both scenes, every settled frame and export matches the baseline, the history restores the original source, and tests cover the return to full quality. Report all release delays including any regressions.

## Method

The harness uses a headless Chromium page at 1280 × 760 with reduced motion, fresh browser storage and the software fallback confirmed on both revisions. The recorded run used Chromium 159.0.8154.6 and Playwright 1.65.1 on a single logical CPU of a shared Linux host. The two scenes are the paused lantern film and a one-box model. The slider visits 36 values from 0.40 m to 1.10 m in 0.02 m increments, targeting a 70 ms interval. The scripted gesture emits pointer-down, range input, pointer-up and change events. A [separate browser test](../../test/playground-drag.test.mjs) holds the native mouse button while changing the range. It checks the badge and disabled download, cancellation, keyboard behavior, one-step Undo, and a matching PNG from a direct source edit.

The probe counts changes to the red-channel checksum of a 96 × 54 canvas sample on animation frames before release. It divides each count by its observed gesture duration and reports the median. This measures visible changes in a replay, including readback overhead. The actual dispatch times in the JSON capture scheduler delays. A repeated hash may miss a subtle change, and the metric cannot measure subjective quality.

The probe records the delay from release through compilation and one animation callback. It checks the SHA-256 of all four channels at 960 × 540, the decoded film PNG and the box GLB. It compares the full source except the exact width literal and confirms Undo restores the original. The order is before, draft, draft, before, draft, before, before, draft. Each side contributes four runs per scene. All observations are included, including gestures that ran longer than the target of 2.52 seconds.

The pilot compared a 480 × 270 intermediate image with 240 × 135 and 160 × 90 drafts. The two smallest-image trials displayed 15 and 18 box changes and two lantern changes each. The largest displayed 9 and 12 box changes and zero and one lantern changes. These exploratory trials motivated the choice of resolution. They are excluded from the final comparison.

## Reproduce

Run from a checkout with dependencies installed. Set `RIFFGLASS_CHROME` to a local Chromium executable. The probe uses local Git archives from the two trusted commits and temporary static sites served on loopback.

```sh
out=$(mktemp -d)
node docs/playground/drag.mjs d3bd329ad3567723ce1896094533ab3919747448 \
  3f6bb1274ce91e247e03673cbab3a1ee378ba195 "$out/drag.json"
CI=1 node --test test/playground-drag.test.mjs
```
