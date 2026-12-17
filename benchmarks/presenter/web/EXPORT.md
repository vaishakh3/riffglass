# Export the WebGL2 presenter

Start with a trusted [packed player](README.md) or the selected page of a
[shared pair](OFFLINE.md#shared-identity). The exporter uses the same
[offline frame reader](OFFLINE.md) as a scripted seek. It draws the authored
pose, camera, lighting and full smile from the packed stream. Site scripts,
attached movies, browser playback clocks and speaker output stay out of the
capture.

## Check a few frames

Run from the checkout root with Node 22+, the locked packages, Playwright
and Chromium. Set `RIFFGLASS_CHROME` to pick a local browser executable.
Use a new directory with an existing parent outside the input folders.
Keep exports private if the performance, dialogue or device details are private.

```sh
tool=benchmarks/presenter/web/export.mjs
site=../mira-site
node "$tool" "$site" ../mira-select --width 270 --frames 21,5,10 --probe 5,21
node "$tool" --verify ../mira-select "$site" --width 270 --frames 21,5,10
```

This writes `0021.png`, `0005.png` and `0010.png` plus `webgl.json`. Frame
21 starts at 0.875 s, stereo sample 42,000 per channel. Each picture records
its sample, active caption, byte count, PNG hash and decoded RGBA hash.
`--frames all` writes all 120 PNGs without invoking FFmpeg. The PNG path
leaves audio in the source pack. Captions remain editable data in the receipt.

- Use zero-based frame numbers 0 through 119. Lists preserve order.
  `--probe` revisits selected frames in the same context and checks both
  hashes. Repeats are allowed in probes. By default the exporter revisits
  the middle, first and last entries, removing duplicate indices.
- Width defaults to 432. Choose a multiple of 18 between 90 and 1080.
  Height follows the 9:16 frame. `--width 1080` requests 1080 × 1920.
- The browser selects the adapter. MSAA is requested by default. The receipt
  records the observed sample count. `--no-aa` requests a separate single-sample
  capture. An unsupported buffer configuration stops the export.
  On a local machine without a GPU, `--swiftshader` explicitly enables
  Chromium's software WebGL backend. Use this only for trusted local data.

## Encode a five-second movie

Install FFmpeg with libx264 and AAC plus FFprobe. Omit `--frames` for the full
movie. Optional posters retain selected original PNGs beside it.

```sh
node "$tool" "$site" ../mira-webgl --posters 0,21,119
node "$tool" --verify ../mira-webgl "$site" --posters 0,21,119
```

The encoder streams all 120 pictures in order at 24 fps. The master comes
from the same packed 48 kHz stereo performance, exactly 240,000 samples
per channel. The export includes `build/webgl.mp4`, `build/webgl.wav`,
`build/webgl.video.manifest.json`, `report.json` and `webgl.json`.
The encoder verifies each incoming packet against its source PNG, then
decodes the movie, checks presentation times and compares AAC to the master.
Output is staged privately and published only after successful probes.
Progress goes to stderr. The final JSON summary goes to stdout.

## What verification covers

`--verify DIRECTORY SITE` runs without a browser. It checks the source
configuration, selected take, shared identity where applicable, reassembled
stream, WAV and receipt. It decodes retained PNGs. For a movie it also
verifies the archived packet list, encoded files, audio and video. For shared
pages the original files and raw stream must match. A different zlib may
compress the temporary browser transport differently, so its digest is
recorded only for the original session. Pass
the expected width and frame or poster list to assert those choices.
The renderer records the browser build, adapter, framebuffer settings and
hashes of the installed stage modules used at capture time. Verification
does not redraw frames or establish identical pixels across devices.

To compare a packed reading with its original six-model presenter project,
add `--project ../take/project` to both commands. This recompiles the
performance to a temporary pack, checks its uncompressed contents,
captions, fingerprint and WAV, and checks the project seal over
`performance.json`, `main.rg` and `guides.npz` with the model digests.
Leave it out to work directly from a standalone player. Source digests
can detect changed inputs. They cannot authenticate an untrusted receipt.

The `webgl2` renderer has its own delivery profile. Use this verifier for
its movies. The [five-second film checker](../FILMCHECK.md) retains its
native and Cycles input requirements. A successful export says nothing
about perceived likeness or natural motion.

```sh
node --test benchmarks/presenter/web/export.test.mjs
RIFFGLASS_MEDIA_TEST=1 node --test benchmarks/presenter/web/export.test.mjs
```

These tests use a synthetic framebuffer and the real pack reader. The
second command exercises the encoder and independent decode. Use a
[Chromium readback test](OFFLINE.md#tests) or the first example above
to check an actual adapter.
