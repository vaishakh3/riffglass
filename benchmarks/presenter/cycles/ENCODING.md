# Deliver a Cycles presenter take

Use Node 22 or later and put FFmpeg with libx264 and AAC, plus ffprobe, on
PATH. Run from the repository root. The presenter source and the finished
frames stay in their own directories. Choose a **new** delivery directory
whose parent already exists.

```sh
node --expose-gc --max-old-space-size=1680 benchmarks/presenter/cycles/encode.mjs PROJECT FRAMES DELIVERY
node --expose-gc --max-old-space-size=1680 benchmarks/presenter/cycles/encode.mjs --verify PROJECT FRAMES DELIVERY
```

- `PROJECT` is the generated presenter project with target `Mira`, its
  aligned voice media, `speech.json` and `performance.json`.
- `FRAMES` must contain `0000.png` through `0119.png` and no other numbered
  PNGs. Keep the `render.json` recipe and `.frames` receipts from [look.py](README.md) with them. Use opaque non-interlaced 8-bit RGB with the sRGB display transform
  already applied. The encoder checks the dimensions, CRCs and image data,
  removes optional metadata, and streams the images in order.
- The default is 540 × 960. Append the same width to either command for
  another 9:16 size, e.g. `1080` for 1080 × 1920. The allowed widths are
  multiples of 18 from 72 through 2160. Images are never resized.
- Both commands open the project to compute the SDK mix. The mix must
  reproduce the aligned stereo narration exactly across 240,000 sample pairs.
  Neither command renders pictures or modifies the project.

The encoder publishes `DELIVERY` after checking the staged files. Keep the
folder together for verification.

| File | Contents |
| --- | --- |
| `build/cycles.mp4` | Five seconds at 24 fps, H.264 slow CRF 15, yuv420p, limited-range BT.709, AAC-LC stereo 192 kb/s, fast start |
| `build/cycles.wav` | Exact 48 kHz stereo PCM16 SDK master |
| `build/cycles.video.manifest.json` | Ordered encoder input hashes, source digests, timing, settings and output hashes |
| `report.json` | Initial verification results, packet hashes and source digests |

The shared [movie helper](../web/movie.mjs) converts sRGB to BT.709, checks
the ordered PNG packets FFmpeg received, then verifies the output hashes,
timestamps, stream metadata and decoded frame count. The audio comparison
covers every source sample, tolerates up to one millisecond of duration
rounding in the container, and accounts for end padding from AAC. Review
any warnings about peaks or loudness. The WAV is the lossless reference.

`--verify` repeats the decode and compares the manifest to the current
project files, original PNG bytes, stripped encoder packets and SDK mix.
A matching record establishes consistency with the inputs used at assembly.
The recorded take binds `main.rg`, `performance.json`, `guides.npz` and all six models to the render recipe. Each numbered image must match a receipt for that recipe. These records are local checksums. Anyone able to replace the render can also replace the checksums.

## Integration check

```sh
node --test benchmarks/presenter/cycles/check-encode.mjs
```

This uses a generated tone and 120 small calibration frames. It exercises
the complete encode and decode path, then checks failures including missing,
corrupt and replaced frames, stale alignment, changed timing or gain,
silence, and a damaged WAV. It requires the same FFmpeg tools as delivery.
