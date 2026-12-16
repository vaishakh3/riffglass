# Attach a verified studio movie

Start with a site from the current `web/pack.mjs` and the completed
`cycles/encode.mjs` delivery for that project. From the repository root run

```sh
node --expose-gc --max-old-space-size=1768 benchmarks/presenter/web/studio.mjs SITE PROJECT FRAMES DELIVERY
```

Pass the directory containing `0000.png` through `0119.png` as `FRAMES`.
Keep `render.json` and
`.frames/0000.json` through `.frames/0119.json` alongside the PNGs.
`DELIVERY` is the directory containing `build/cycles.video.manifest.json`,
`build/cycles.wav` and `build/cycles.mp4`. FFmpeg and ffprobe must be on PATH.

The adapter regenerates the packed site once in a temporary directory to
compare the live stream, project fingerprint, labels, templates and runtime
files byte for byte. Repack the site after changing the web player. It
reuses the Cycles verifier to check all six models and hair guides, the
shot, ordered frame receipts and PNGs, the aligned narration, SDK mix,
delivery checksums and decoded video and audio. The encoder's portrait
width is read from its manifest, including 540 × 960 and other supported
9:16 dimensions. The live and native dimensions remain 432 × 768.

Only `studio.mp4` and an additional `studio` object in `config.json` are
published. The object has `src` equal to `studio.mp4`, lowercase hex
`sha256`, and integer `width` and `height`. The shared `count` and `fps`
still describe 120 frames at 24 fps. A native movie can be attached
before or afterwards using `web/proxy.mjs`. An existing native movie is
checked against its recorded site checksum. Its source delivery remains
the responsibility of the native verifier. An existing studio movie is
never replaced. Rebuild into a new directory to change takes.

Use trusted local inputs and an idle, writable site on a filesystem
supporting hard links and rename. Run attachment commands sequentially
before serving the site. The checks detect mismatched or damaged files.
A person controlling all original records could also rewrite the hashes.
Keep the source project, frame receipts and WAV master outside the served
directory.

To run the synthetic test with both attachment orders, use

```sh
RIFFGLASS_MEDIA_TEST=1 node --test benchmarks/presenter/web/studio.test.mjs
```

The fixture uses a skinned block, a generated tone and calibration PNGs.
No portrait renderer or external media is required.
