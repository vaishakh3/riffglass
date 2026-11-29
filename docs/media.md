# Cut footage and mix narration from code

The import step freezes external media into an immutable Riffglass input. Once the object is present, frame previews and the WAV master run without calling an external decoder. MP4 delivery uses FFmpeg.

Place a short H.264 MP4, a PCM WAV and a PNG in your project. Run these from the project root with `ffmpeg` and `ffprobe` on PATH.

```sh
riffglass ingest footage.mp4
riffglass ingest narration.wav
riffglass ingest slate.png
```

Rename the three printed declarations to `reel`, `voice`, and `slate` and paste them into `main.rg`. For this edit, use footage at least one second long.

```text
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

## Import profile

| Source | Accepted streams and normalized representation |
| --- | --- |
| MP4 | One square-pixel SDR H.264 8-bit 4:2:0 video stream and optional AAC audio. Pictures are normalized to 30 fps RGBA. Bake display rotation before import. |
| WAV | PCM s16, s24, s32 or float32. Import resamples to stereo 48 kHz signed 16-bit PCM. |
| PNG and JPEG | One still image. PNG alpha is retained in PNG deliveries as straight RGBA. JPEG is opaque. |

Each source is limited to 64 MiB, 120 seconds and 2,073,600 pixels per picture. A materialized object fits within 128 MiB, and one film can load up to 256 MiB of distinct objects. Raw RGBA can reach the byte cap before the duration cap. Use short cuts or smaller proxies with this profile. The materialized header includes the original file hash and stream dimensions or counts. Materialization uses the local decoder's color conversion. Platform cross-certification, ICC conversion, color-profile conformance, and image sequences remain release work.

The software renderer fits pictures into the output frame and holds the source frame at or immediately before the requested time. Source windows are half-open. Narration placement is relative to the clip when `.narrate()` is called. Outer trims clip narration to the resulting window. Outer retimes change both playback speed and pitch. Audio boundaries floor to the preceding PCM sample and interpolation uses the same absolute sample index in standalone ranges. Multiple narration calls mix together. Pan ranges from -1 for left to 1 for right. MP4 delivery is opaque.

## Verify the workflow

`RIFFGLASS_MEDIA_TEST=1 node --test test/media.test.mjs test/mcp.test.mjs` builds two edits from H.264/AAC, WAV and PNG, samples frames out of order, checks the trim and speed against a timed red-to-blue source, and decodes a straight-alpha pixel independently. It also checks that narration starts at sample 15,000, is isolated to the left channel, and gives byte-identical PCM when mixed in uneven ranges. The two delivered MP4s decode to 24 and 30 frames at their respective 48 and 30 fps delivery rates. The MCP test imports a PNG as a job, reads its artifact, edits the source, checks its pin and previews a frame.

[Media filters and normalization](https://ffmpeg.org/ffmpeg-filters.html) · [FFmpeg format support](https://ffmpeg.org/ffmpeg-formats.html)
