# Archive a recorded stage performance

A Tidelands crossing fits in **2.93 MB** for storage. Restore it to get the exact 20.57 MB `.take` file, including its original content hash, pose order, stereo audio, cues, lighting and textures.

## Try it

Use Node 22 or newer from the repository root. The first command records the [Tidelands route](examples/tidelands/route.json). Omit that step when you already have a take.

```sh
node bin/riffglass.mjs --project docs/examples/tidelands capture Tidelands --input route.json --compact --out takes/evening.take
node bin/riffglass.mjs pack-take docs/examples/tidelands/takes/evening.take --out evening.rgta
node bin/riffglass.mjs unpack-take evening.rgta --out restored.take
node benchmarks/take-storage.mjs docs/examples/tidelands/takes/evening.take
```

With the installed CLI, use `riffglass pack-take` and `riffglass unpack-take`. Both commands operate relative to `--project` or the working directory. They need no manifest. The destination must be a new file outside the project object stores. Missing parent directories are created.

Both commands print the output size and SHA-256. Add `--json` to get `input`, `output`, `inputBytes`, `bytes`, `inputSha256` and `sha256`. Compare the restored digest with the original capture's content hash.

- Keep using ordinary `capture` or `capture --compact`. Archiving is an optional step after a successful capture. The 32 MiB source limit still applies.
- Use the restored `.take` with `takeFile()` and the film tools. The archive holds the take alone. Keep the associated `.replay.json`, source and toolchain separately for resimulation.
- The tool accepts the single-line UTF-8 JSON written by stage captures /1, /2 and /3, with or without a final LF. It rejects hand-reformatted JSON to preserve byte identity. Grid and rally recordings use other formats.
- The [JavaScript API](javascript-api.md#archive-a-stage-capture) exports `packTakeStorage(bytes)` and `unpackTakeStorage(bytes)`. Both are synchronous and work with `Uint8Array` bytes. Use them off the game loop.

## Measurements

One run per existing file with Node 24.22.3 and Brotli 1.2.1 on Linux x64. All sizes are bytes. Gzip at level 6 and Brotli at quality 4 compressed the original take as a single stream. RGTA also uses Brotli quality 4. The benchmark verified byte-for-byte restoration and a second identical pack of each restored take.

| Capture | Ticks | Stage format | Original | Gzip | Brotli | RGTA | Saved vs original |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| [Tidelands](examples/tidelands/) | 360 | /3 | 20,569,856 | 7,954,662 | 7,117,160 | **2,927,546** | 85.77% |
| [Carillon](examples/carillon/) | 432 | /1 | 16,677,204 | 4,155,263 | 4,033,277 | **2,148,026** | 87.12% |
| [Aphelion](examples/aphelion/) | 252 | /3 | 11,770,198 | 3,103,540 | 3,160,173 | **2,278,589** | 80.64% |
| Gallery, no audio or textures | 150 | /3 | 420,441 | 204,140 | 203,814 | 204,104 | 51.45% |

Tidelands used a browser input recording of the example run. Carillon used `melody.json` with default capture. Aphelion used `route.json` with `--compact`. The Gallery control illustrates the envelope cost. With no media to separate, RGTA added 290 bytes over a direct Brotli stream. Inputs, game versions and codec versions affect these numbers. This is an offline storage comparison. It measures neither frame rate nor lower memory usage during playback.

## RGTA/1 layout

The first seven bytes are ASCII `RGTA/1\n`. A little-endian unsigned 32-bit integer gives the length of a UTF-8 JSON header. The header has a `source` record with take format, byte count and SHA-256 digest, one `body` descriptor and a `media` array of descriptors. Each block descriptor contains `codec`, compressed byte count `stored`, original byte count `bytes` and a lowercase SHA-256 `digest` of the original block. The remaining bytes are independent Brotli streams in descriptor order.

1. The `json` body preserves the source, replacing just the media base64 strings with empty strings. Existing stage compression and repeated pose slots stay intact.
2. Each sound follows in array order. Decode 16-bit little-endian differences per channel, starting at zero and wrapping modulo 65536. `pcm1` stores one channel when every original left and right pair matched. Duplicate each reconstructed sample into both channels. `pcm2` preserves both channels interleaved. The declared size and digest always refer to the original stereo PCM.
3. Textures follow in array order. `rgba` and `rgbe` store the original four bytes per pixel.
4. Reinsert canonical base64 strings, verify the complete take digest, then validate the take against its stage format. No game code runs to reconstruct the capture.

The decoder checks the 64 KiB header limit, all stream lengths, the padded base64 output size, up to 64 sounds totaling 16 MiB of stereo PCM and up to 256 textures totaling 8 MiB before decompressing. The archive limit is 32 MiB plus 128 KiB. Each stream has a hard output cap and must consume its entire declared input. The normal limits on poses, parts, frame count and decoded mesh assets still apply. Digests detect corruption. Verify the source digest against a trusted copy when provenance matters.

Run `node --test test/take-storage.test.mjs` to check all three stage versions, exact audio, restored film sampling, file safety and malformed inputs.
