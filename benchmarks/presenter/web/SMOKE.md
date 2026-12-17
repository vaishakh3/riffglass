# Presenter playback smoke checks

`smoke.mjs` takes a generated static site, its original presenter project and a new evidence directory. All project and site files are read-only. The report directory must have an existing parent and sit outside both inputs. The CLI expects Node 24 and the repository’s Playwright installation. Use an H.264/AAC-capable Chromium with WebGL2.

## Run

This check isolates native playback and live editing, even on a site that also offers a studio movie. It omits the studio entry from its local copy of the configuration. Use the [separate comparison checks](COMPARE.md) for switching between movies.

Run commands separately to limit memory use. The first command uses neither Chromium nor Playwright. Use distinct output directory names for repeated checks.

```sh
cd benchmarks/presenter/web
node smoke.mjs "$SITE" "$PROJECT" --preflight
node smoke.mjs "$SITE" "$PROJECT" "$REPORT/video" --proxy-only
node smoke.mjs "$SITE" "$PROJECT" "$REPORT/interactive" --mobile-live
node smoke.mjs "$SITE" "$PROJECT" "$REPORT/direct" --direct-only
```

- For a quick proxy review, use `--proxy-only`. It covers desktop, mobile with touch, direct `index.html` navigation and two metadata fallbacks.
- With no mode flag the desktop test also loads WebGL, edits the smile and returns to the same video frame. Add `--mobile-live` to change the smile with a touch gesture too.
- `--direct-only` omits the proxy property from the intercepted configuration in a clean context. It opens the WebGL player directly, checks the slider and audio-clock completion, and requires zero MP4 requests. It also accepts an older live-only Mira package. Add `--mobile-live` for a second direct context with touch.
- `--timeout 180000` widens the per-action timeout on a slow software renderer. The default is 120000 ms. The live rendering path may be substantially slower than video.

Pass `--browser /absolute/path/to/chrome` for a local Chrome installation. Otherwise the check uses `PRESENTER_BROWSER`, `RIFFGLASS_CHROME` or the Playwright browser in that order. Use `--playwright` to point to another trusted local Playwright entry file. Use this tool only with a trusted build.

Playwright intercepts requests to a virtual loopback origin. It fulfills site assets directly from disk, handles MP4 byte ranges, blocks service workers and rejects outside requests. No test server is started. A browser process still needs its usual local process and temporary storage permissions. The original project is never exposed to the page.

## Acceptance

A completed run should exit zero with `qa.json` containing `complete: true`, `passed: true`, an empty errors array for each case and PNG screenshots. Layout issues are accumulated across sizes. A browser assertion failure produces a failure screenshot if the page can still respond. Check the console and report for timeouts, missing codecs, GL errors and dropped frames.

| Area | Expected outcome |
| --- | --- |
| Identity | Browser title, heading, canvas and video names match the source performer. Source transcript stays literal. The footer follows the voice source. Omitting the display name retains the portrait ID or stock performer. Omitting all three fields defaults to Mira. Repack older fitted portraits to include `portraitId`. Fallback probes use placeholder HTML labels so static markup cannot mask broken runtime naming. |
| Media | 432×768, 120 frames, 24 fps, five seconds. A real Mute and Unmute interaction changes both the button and media properties. Playback starts unmuted, reaches Replay at 5.00 s, restarts and pauses. Audio byte counts and frame presentation timestamps are recorded when provided by Chromium. |
| Navigation | Native touch range and frame-step buttons work. Desktop checks the range endpoints, arrows and document keyboard shortcuts. Frame number, accessible range text, button availability and paused video time remain consistent. Repeated nonsequential seeks to frame 17 and the smile marker give identical decoded RGBA hashes. |
| Layout | Nineteen desktop and mobile sizes cover desktop, narrow portrait, shallow landscape and CSS breakpoint edges. Buttons and sliders have reachable centres and at least 24×24 CSS px. Controls, labels and the portrait stay in the viewport. No unexpected scrolling or overlap. Inspect the generated PNGs for font wrapping and contrast. |
| Live | Proxy playback does not fetch the live data. First entry into WebGL keeps the same frame. The face and oral smile channels must agree. The eyes follow the independent cheek channel if present, otherwise the smile. The authored and zero-smile screenshots differ at a strong smile. At a documented closed-lip frame with zero smile and zero cheek weight they match exactly. Returning to the smile frame restores the earlier pixels. Reset returns to the previous decoded video hash and does not fetch a second take. |
| Integrity | The packed data and MP4 match the site checksums. The original transcript, performer, audio metadata, frame count and rate agree. The compressed take header contains all six actors, stereo PCM metadata and a varying inhale weight. The harness does not load the full SDK or recompute the SDK project fingerprint. Keep the native manifest verification in the delivery workflow. |

The proxy test uses an actual media element. The browser process is silenced at the OS output. A successful check demonstrates unmuted application playback and decoding. Audible quality still needs a listening test. Touch is Chromium emulation at device scale factor one. Software WebGL and hardware GPU timing may differ. Frame presentation counts are diagnostic because a slow host can drop displayed frames. Exact WebGL comparisons are within one renderer and viewport, never between the MP4 and live lighting.

## Two identity cases

Run the video checks for both default lines. For **Mira**, use the phone framing and include the live reset check. For **Inés**, test the accented name, the metadata fallback, the longer question wrapped at 320×568 and the jacket’s signed inhale. Run desktop and mobile live mode for one identity and a direct live-only test for the other, or use all modes for both when render time allows. If a consented supplied recording is available, verify the supplied-narration footer on that package too.

The harness uses frame 104 if its authored smile exceeds 0.1, otherwise the strongest recorded smile. The blink and first zero-smile closed-lip frame come from the supplied performance and packed weights. The v16 phone examples use closure 27 and blink 41 for Mira, and closure 10 and blink 59 for Inés. New scripts should use their own markers. Missing zero-smile closure metadata results in an explicit warning. The checks assume the default active expression and breathing controls.

## Isolated dry checks

```sh
node --test smoke.test.mjs
```

These tests cover both metadata variants, malformed or changed inputs, byte ranges, title fallback and direct route behavior using a small synthetic fixture. They never import Playwright, launch a browser, bind a port or use the network.
