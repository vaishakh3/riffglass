# Timed subtitles

Use timed subtitles for dialogue, accessibility cues, and localized text that needs its own playback timing. A full film delivery writes WebVTT and SRT sidecars when its edit has subtitle cues. To publish the sidecars on their own, run `riffglass export-subtitles Film`. That command needs neither FFmpeg nor a frame render.

## Import, attach, and edit

Copy a UTF-8 WebVTT or SRT file into the project and run this from the project root.

```sh
riffglass ingest-subtitles dialogue.vtt
```

Paste the printed `input dialogue: SubtitleTrack = subtitleFile("subtitles/objects/...")` declaration into the project. The import receipt gives the original file hash, normalized object hash, and cue count. Keep the normalized object with the project so it can rebuild after the original file is removed. The film manifest records its digest.

Tracks can also come directly from code.

```riffglass
video Film {
    let track = subtitles([
        subtitleCue(250ms, 1250ms, "Écoute la station\nالمسار 23"),
        subtitleCue(1500ms, 2500ms, "CHECKPOINT READY")
    ])
    let style = typography(align = "start", safeArea = 0.08)
    let shot = card("CHECKPOINT", "SESSION 23", 3s)
        .withSubtitles(track, at = 100ms, burn = true)
        .withTypography(style)
    sequence [shot.trim(500ms, 2500ms).retime(3, 2)]
}
export Film to "film/checkpoint.mp4" at 24fps
```

Use `at` to shift a track on its clip's clock. A negative offset shifts cues earlier. Cues follow the clip through trim, retime, cuts, and composition. Cues are clipped to the surviving time window and shifted by the clip's position in the edit. Visible inset clips contribute cues to the same film track. An overlap after composition produces a diagnostic.

`burn = true` draws the active cue into the full picture using its typography and safe area. A burned cue takes precedence over a main-picture `.withCaption` caption. Inset captions keep their own placement. Burning samples cues at presentation frames. The default `burn = false` delivers timed text in sidecars, which can change between frames. Batch preflight checks glyph coverage, safe-area fit, and frame visibility for burned cues. [Typography](typography.md) · [Batch delivery](batch.md)

## Supported interchange profile

| Property | Profile |
| --- | --- |
| Files | UTF-8 WebVTT or SRT, including an optional BOM. Import accepts LF and CRLF. A file can contain up to 4,096 cues and use up to 1 MiB. |
| Timing | Nonnegative, increasing, non-overlapping half-open intervals within 24 hours. WebVTT uses dot milliseconds and permits omitted hours. SRT uses comma milliseconds and numeric cue identifiers. |
| Text | Plain text of up to four nonempty lines and 2,048 UTF-16 code units per cue. Import accepts `amp`, `lt`, `gt`, `nbsp`, `lrm`, `rlm`, and numeric character references. SRT also accepts bare ampersands. |
| WebVTT blocks | Optional unique cue identifiers and `NOTE` comments are accepted. Region, style, inline markup, and position settings produce a diagnostic. Identifiers and comments are input annotations. |
| Export | Fresh UTF-8 files with decimal millisecond timestamps in WebVTT and comma milliseconds in SRT. Exact cue boundaries round to the nearest millisecond, with ties rounding later. A range that collapses at that precision produces a diagnostic. |

The text profiles work with a WebVTT video player and SRT tooling. Independently inspect the packets with FFprobe. [WebVTT specification](https://www.w3.org/TR/webvtt1/) · [FFprobe documentation](https://ffmpeg.org/ffprobe.html)

```sh
riffglass export-subtitles Film --json
ffprobe -v error -select_streams s -show_packets -of json build/film/checkpoint.srt
```

Single-frame, PNG-range, and audio-only commands preserve their focused output. Full MP4 and full PNG-and-WAV deliveries publish sidecars with the film and verify them on reuse.

The retimed conformance fixture exported cue windows of 125–525 ms and 592–925 ms in both formats. Chrome showed the first cue at 200 ms, no cue at 550 ms, and the second cue at 700 ms. [Reproduce the timing checks](../test/subtitles.test.mjs)

## Agents and automated delivery

The `ingest-subtitles` and `export-subtitles` MCP jobs use the same command pipeline. Read a cue page with `riffglass_subtitles` using the video target, optional offset, and optional limit. It returns exact timeline times as rational strings and includes a source and inputs fingerprint. Read the exported files through verified job artifact links.

The motion template builds English, Spanish, and Arabic editions with two cues each. Use `riffglass render-batch variants.json --check --json` to verify cue counts and `riffglass render-batch variants.json` to deliver all three with sidecars. [Reproduce the edition batch](batch.md)
