# Stream a native web proxy

For a trusted local five-second presenter project, run these commands from the Riffglass repository. Use a new output directory. The [generated site](README.md) from `pack.mjs` is a separate directory.

```sh
node --expose-gc --max-old-space-size=1680 benchmarks/presenter/web/render-proxy.mjs ../mira ../mira-proxy --posters 0,14,23,104,119 --cache ../mira-frame-cache
node benchmarks/presenter/web/render-proxy.mjs --verify ../mira-proxy ../mira
node benchmarks/presenter/web/proxy.mjs ../mira-site ../mira-proxy/build/native.mp4
```

The first command sends native SDK PNG packets to FFmpeg in order. The software renderer samples each axis twice at 432×768, once in time, for 120 pictures at 24 fps. The script writes one JSON progress record per source frame to standard error, then prints the verified output paths and measurements to standard output. It needs FFprobe and FFmpeg with libx264 and AAC. It uses the same BT.709 conversion as film delivery, x264 slow at CRF 15, limited-range yuv420p, fast-start MP4, and 192 kb/s AAC-LC.

Both rendering flags are optional. Use `--posters` for the original zero-based source pictures in `posters/0000.png` etc. Use `--cache` to trade disk space for restartability. If interrupted, run the same command with the same local cache. Each completed cache packet has a SHA-256 checksum and belongs to one SDK project fingerprint, take length, size and sampling setup. A missing or damaged packet is drawn again. Without the cache the script retains only selected PNGs. The final delivery is installed under its new directory name only after verification succeeds.

`build/native.wav` contains the complete stereo SDK mix at 48 kHz, including 240,000 sample pairs. The script compares every PNG hash against FFmpeg's copy of the actual input packet. The SDK then decodes the MP4 to check all frame timestamps, codec and colour tags, and compares decoded AAC to the PCM master. The frame list, ordered digest and verification results are in `report.json`. The verifier can also check the source project fingerprint when you supply the project as the last argument. Omitting that argument checks the archived movie, soundtrack, poster checksums and source digest without loading a project. The movie is lossy. A saved PNG hash describes the encoder input, so it cannot be recovered from a decoded H.264 frame.

Use the same project revision when packing the site and building its native proxy. The packer saves the SDK project fingerprint, frame dimensions, timing and SHA-256 checksums for the compressed live take and stereo WAV in `config.json`. The attachment command requires `build/native.video.manifest.json` beside `build/native.mp4`. It checks the software renderer, sampling profile, 432×768 size, frame range [0, 120), sample range [0, 240000), matching project and audio, and the checksums and timestamps described above. It verifies the copied movie again before publishing its relative path and SHA-256 in the site configuration.

Use a trusted local delivery. The manifest contains hashes without a digital signature. These checks catch accidental substitutions or corruption. They cannot establish authorship if someone can rewrite the manifest and its files. Keep external Cycles comparisons separate from the native proxy.

The [two-performer timing study](../../../docs/benchmarks/mira/raster.md) compares drawing the same frames before and after reusing buffers. Renderer changes affect the project fingerprint. Use the same SDK version for rendering, packing, attaching and rechecking an archived project.

## Tiny local check

```sh
RIFFGLASS_MEDIA_TEST=1 node --test benchmarks/presenter/web/render-proxy.test.mjs
```

The test uses six 72×128 pictures of two text cards and a generated tone. It exercises the SDK mix, corrupt-cache recovery, frame order, cancellation, cleanup and independent verification. Without the environment flag it skips the FFmpeg integration test.
