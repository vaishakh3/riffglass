# Cut footage and mix narration from code

The import step freezes external media into an immutable Riffglass input. Once the object is present, frame previews and the WAV master run without calling an external decoder. MP4 delivery uses FFmpeg.

Place a short H.264 MP4, a PCM WAV and a PNG in your project. Run these from the project root with `ffmpeg` and `ffprobe` on PATH.

```sh
riffglass ingest footage.mp4
riffglass ingest narration.wav
riffglass ingest slate.png
```

Rename the three printed declarations to `reel`, `voice`, and `slate` and paste them into `main.rg`. For this edit, use footage at least one second long.

```riffglass excerpt=examples/media.rg
video LaunchCut {
    let shot = footage(reel, sound = false)
        .trim(250ms, 1s)
        .narrate(voice, at = 125ms, gain = 0.8)
        .withCaption("FIRST SIGNAL")
    sequence [still(slate, duration = 500ms), shot]
}
export LaunchCut to "launch.mp4" at 30fps
```

```sh
riffglass check LaunchCut
riffglass render LaunchCut --frame 17
riffglass render LaunchCut --size 1280x720
riffglass render LaunchCut --portrait
```

The SHA-256 in each `media/objects/<digest>.rgmedia` path is checked before sampling. The export manifest records the hashes of inputs used by that target. Keep original files and immutable objects with the project when moving it between machines. Re-import a changed source and update its declaration to adopt the new hash.

## Cut a numbered image sequence

```sh
riffglass ingest-sequence 'plates/shot-%04d.png' --first 1001 --count 12 --rate 30000/1001
```

Use one `%d` or `%0Nd` placeholder in a project-relative PNG or JPEG pattern. Import requires a count and an exact rate. The first image number defaults to zero. The example reads `shot-1001.png` through `shot-1012.png` in numerical order. Each file must be readable and have the same square-pixel dimensions. Import publishes one immutable RGBA object with the ordered sources' digest, first image number, and canonical frame-rate fraction. The originals can be moved once the project pins that object. [FFmpeg numbered image format](https://ffmpeg.org/ffmpeg-formats.html#image2-1)

Rename the import's printed declaration to `plates`. Add a clip next to footage or artwork already in the edit.

```riffglass excerpt=examples/media.rg
const plateRate = rate(30000, 1001)
video Flight {
    let opening = footage(reel, sound = false).trim(0s, seconds(15, plateRate))
    let art = imageSequence(plates).trim(seconds(2, plateRate), seconds(10, plateRate))
    let credits = compose([art]).retime(2).narrate(voice, at = seconds(1, plateRate))
    sequence [opening, credits]
}
export Flight to "flight.mp4" at rate(30000, 1001)
```

`imageSequence` starts at the imported range's first image. Trimming still uses elapsed time within that range. The clip holds the source image at or immediately before the sampled time, preserving the original cadence across different output rates. Studio shows the original image number for a direct sequence preview and exposes the source rate and image count in the current clip's inspector. [Studio workflow](studio.md)

## Import profile

| Source | Accepted streams and normalized representation |
| --- | --- |
| MP4 | One square-pixel SDR H.264 8-bit 4:2:0 video stream and optional AAC audio. Pictures are normalized to 30 fps RGBA. Bake display rotation before import. |
| WAV | PCM s16, s24, s32 or float32. Import resamples to stereo 48 kHz signed 16-bit PCM. |
| PNG and JPEG | One still image. PNG alpha is retained in PNG deliveries as straight RGBA. JPEG is opaque. |
| Numbered PNG or JPEG range | Consecutive, uniform-dimension stills. Import keeps one RGBA image per source at the exact requested rate, up to 120 fps. PNG keeps straight alpha throughout the sequence. |

Each source or ordered range is limited to 64 MiB of input, 120 seconds, and 2,073,600 pixels per picture. A materialized object fits within 128 MiB, and one film can load up to 256 MiB of distinct objects. Raw RGBA can reach the byte cap before the duration cap. Use short cuts or smaller proxies with this profile. The materialized header includes the source digest and stream dimensions or counts. Materialization uses the local decoder's color conversion. ICC conversion and full color-profile conformance remain release work.

The software renderer fits pictures into the output frame and holds the source frame at or immediately before the requested time. Source windows are half-open. Narration placement is relative to the clip when `.narrate()` is called. Outer trims clip narration to the resulting window. Outer retimes change both playback speed and pitch. Audio boundaries floor to the preceding PCM sample and interpolation uses the same absolute sample index in standalone ranges. Multiple narration calls mix together. Pan ranges from -1 for left to 1 for right. MP4 delivery is opaque.

## Verify the workflow

`RIFFGLASS_MEDIA_TEST=1 node --test test/media.test.mjs test/mcp.test.mjs` checks stills, exact-rate numbered imports, half-open trims, seeking, alpha preservation, narration and delivery. In the mixed sequence fixture, Studio's frame 17 matches the same CLI frame byte for byte and reports original image 1007. FFmpeg decodes a 19-frame landscape MP4 and a 15-frame portrait MP4. The landscape WAV contains 30,430 stereo sample frames. Set `RIFFGLASS_MEDIA_STUDIO_BROWSER=1` to seek in Studio and play both MP4s in the installed Chrome. The desktop CI matrix runs that browser check using its macOS and Windows hosts. MCP conformance imports a sequence, previews an exact source image, and reopens the completed import job in another client. [Film tests](../test/media.test.mjs) · [Desktop film workflow](../.github/workflows/desktop.yml)

[Media filters and normalization](https://ffmpeg.org/ffmpeg-filters.html) · [FFmpeg format support](https://ffmpeg.org/ffmpeg-formats.html)
