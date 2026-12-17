# Draw specific presenter frames offline

For a command that saves PNGs or an MP4 and checks them on disk, use
[the WebGL2 exporter](EXPORT.md).

Use a trusted [packed take](README.md) and the current checkout's WebGL2
renderer. Each call to `frame(index)` draws the six-mesh portrait, any
[apartment set](../PORTRAIT.md#apartment-preview), the authored pose,
full smile amount, lens and lights. It reads the canvas before
presentation. The browser runs offline. Site scripts, HTML, audio playback
and video proxies never load.

Run the following at the repository root with Playwright and Chromium
installed. Set `RIFFGLASS_CHROME` to select a local browser. The example
writes one new PNG, checks the result after a seek and prints the exact
soundtrack sample and caption.

```sh
node --input-type=module <<'JS'
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';
import { withFrames } from './benchmarks/presenter/web/offline.mjs';

const browser = await chromium.launch({
  headless: true, executablePath: process.env.RIFFGLASS_CHROME,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
try {
  await withFrames(browser, '../mira-site', { width: 270 }, async ({ source, renderer, frame }) => {
    const a = await frame(24);
    await frame(19);
    const b = await frame(24);
    if (a.rgbaSha256 !== b.rgbaSha256) throw Error('Seek changed the image.');
    writeFileSync('frame-0024.png', a.png, { flag: 'wx' });
    console.log(source, renderer, a.sample, a.caption, a.sha256);
  });
} finally {
  await browser.close();
}
JS
```

## Shared identity

For a [paired screening](../PAIR.md), extract the live ZIP first. Pass the root
directory for A or its `b` directory for B. The selected page needs only its
own `config.json`, its own `take.bin` and the common `identity.bin`. Each call
reassembles the full wire data for that reading, including its own facial
and oral binding words. Only the exact `./identity.bin` or `../identity.bin`
reference is supported, with the parent form limited to a page named `b`.
Use real paths without symlinks, including parent directories.

The reader checks both file digests and the pairing metadata before combining
them. `source.takeSha256` describes the selected on-disk file. For a pair,
`source.shared.sha256` identifies the shared model and `source.shared.sourceSha256`
records the original pack digest from the exporter. The reader compares
that original digest to the motion record. Verification against an independent
original requires that original file. Compare `source.rawSha256` across the
standalone and joined forms to check equality of the complete uncompressed
data. `source.transportSha256` identifies the gzip bytes sent to Chromium.
Gzip implementations may differ across platforms.

Limits are 128 KiB for the page configuration, 32 MiB per gzip input and the
browser transport, 64 MiB combined decompressed data, and 4 MiB per binary
header. Typed array views must follow the packer's consecutive, four-byte
aligned layout.

## Frame and sound contract

- One callback owns one browser context. Await each frame before requesting
  the next. Do not collect the PNGs in memory. The callback may pass
  `async i => (await frame(i)).png` to a streaming encoder. A caller may
  pass an `AbortSignal` in the options to close the context on cancellation.
- Indices 0 through 119 sample the five-second take at 24 fps. The callback's
  `wav` is the full stereo 48 kHz master reconstructed from the packed signed
  16-bit PCM. The function checks the packed and WAV digests against
  `config.json`. A frame begins at `index * 2000` samples per channel.
  `source.captions` keeps milliseconds. A frame's `caption` is the cue at
  that instant, including the start and excluding the end. Captions stay
  editable outside the image.
- Width defaults to 432 pixels and accepts multiples of 18 from 90 through
  1080 for even 9:16 output. Set `width: 1080` for a 1080 × 1920 framebuffer.
  The output is a top-down opaque sRGB PNG with a SHA-256 for both encoded
  bytes and decoded RGBA8. The renderer records the actual MSAA sample count,
  browser build, adapter and source module digests. Set `antialias: false`
  for a separate single-sample test. No implicit downscale or AA fallback.
- The draw duration `ms` includes GPU readback and excludes transfer to Node,
  PNG compression, audio and video encoding. The first draw may compile
  shaders. Software adapters can take seconds per frame. Check a few samples
  first. Pixel identity across devices, GPU drivers or browser versions is
  unverified.
- Use the original project for changes to the geometry, lighting or speech.
  Regenerate the pack after editing. Keep the configuration and the pack
  together. Their checksums detect mismatched files, but cannot authenticate
  an untrusted source. The API accepts local presenter data only.

The result follows the live stage. On the fitted Mara apartment trial,
432 × 768 Chrome with SwiftShader and four MSAA samples drew seven objects
in 22 calls for 128,812 triangles. The seeks 21, 5, 10, 21 returned the
same raw pixels and PNG bytes on both visits to frame 21. The [native movie](NATIVE.md) uses software
rasterization with spatial sampling and its own texture filtering.
[Cycles](STUDIO.md) adds a room, strand hair and path-traced lighting.
Give a WebGL export its own renderer identity. Its PNGs alone do not constitute
a verified movie.

## Tests

```sh
node --test benchmarks/presenter/web/offline.test.mjs
RIFFGLASS_CHROME=/path/to/chrome node --test benchmarks/presenter/web/offline.test.mjs
```

The first command checks the audio, caption boundaries, checksums, profile,
shared and standalone packs, file paths, typed arrays, image dimensions
and cancellation. The second also renders a moving triangle
through SwiftShader and checks the orientation, colors, seek and PNG decode.
