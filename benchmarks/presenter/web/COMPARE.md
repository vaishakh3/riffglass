# Check the studio and native player together

Use a trusted, local site built by the current packer with both the studio
and native attachments. Install the normal Playwright development
dependency and provide Chromium with H.264 and AAC decoding, FFmpeg and
ffprobe. From the repository root, run

```sh
RIFFGLASS_CHROME=/path/to/chrome node benchmarks/presenter/web/compare-smoke.mjs SITE
```

Chrome defaults to Playwright's installed version. Set
`PRESENTER_PLAYWRIGHT` to a Playwright `index.mjs` file when using
an installation outside this checkout. Use the separate `smoke.mjs`
check for native-only portraits and detailed visual reviews.

The check verifies the three file digests, intercepts requests on a
loopback origin, and rejects requests outside the test path. It starts
no server. It uses real video playback and opens the site's live WebGL
scene. Run it only on a trusted generated site. No site file is changed.
A zero exit means all scenarios completed without a failed assertion,
unexpected request, page exception or crash.

Checks include the following interactions.

* Switch between editions at rest, during playback and at the last frame.
  Verify the playhead, mute, keyboard focus, accessible names and decoded
  image dimensions. Enter live editing via the smile control and return
  to the selected movie.
* Hit-test controls at desktop, narrow phone and landscape sizes. Exercise
  a touch step and check the failed-edition warning at 320 × 568.
* Load studio alone, native alone, and the legacy native path without a
  checksum. Confirm that switching is hidden for single editions.
* Intercept missing files, malformed paths, incorrect dimensions, a shorter
  FFmpeg remux with a valid digest, and modified movie bytes with an intact
  decoder payload. Require an explicit warning and fallback to an available
  edition or to live playback.

## Reproduce with synthetic media

To generate a temporary skinned block, tone and two marked movies, run
the opt-in test below. It uses the same packer, frame receipts, encoders
and attachment commands as the full player. No portrait project is needed.
The test removes its temporary fixture when complete.

```sh
RIFFGLASS_COMPARE_TEST=1 RIFFGLASS_CHROME=/path/to/chrome node --test benchmarks/presenter/web/studio.test.mjs
```

The test's `--calibration` option checks exact displayed pixels only on synthetic
fixtures with eight horizontal black or white bands. Each band carries a
bit, least significant first from the top. The first seven bits encode
the zero-based frame index and the last is one for native, zero for
studio. Use the default mode for regular portrait sites.
