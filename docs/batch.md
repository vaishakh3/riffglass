# Deliver film variants

Start with the motion template. Use FFmpeg with H.264 encoding on PATH for MP4 delivery.

```sh
riffglass init orbit-variants --template motion
cd orbit-variants
riffglass render-batch variants.json --check --json
riffglass render-batch variants.json --json
```

The English landscape, Spanish portrait, and Arabic portrait editions share the same Riffglass source. Each portrait edition overrides the title, subtitle, captions, station color, and credit line. FFprobe decoded 450 video frames per edition at 30 fps. Their 48 kHz stereo WAV masters each contain 720,000 sample frames. The dimensions were 320 × 180 for landscape and 180 × 320 for portrait. [Example spec](../templates/motion/variants.json) · [Independent decode test](../test/batch.test.mjs)

![Frames decoded from the English, Spanish, and Arabic editions of Orbit Study](media/orbit-batch.png)

## Specify an edition

```json
{
  "format": "riffglass.batch/1",
  "id": "orbit-study",
  "variants": [
    {
      "id": "spanish-portrait",
      "target": "OrbitStudy",
      "portrait": true,
      "size": "180x320",
      "controls": {
        "main.rg#editionTitle": "ESTUDIO ORBITAL",
        "main.rg#stationCaption": "PUESTO DE SONDEO",
        "main.rg#wideCaption": "CONFIGURACIÓN ANCHA",
        "main.rg#accentColor": "#a88df4"
      },
      "expect": {
        "dimensions": [180, 320],
        "duration": "15",
        "frames": 450,
        "audioSamples": 720000,
        "firstMediaSample": null,
        "captions": ["PUESTO DE SONDEO", "CONFIGURACIÓN ANCHA"],
        "subtitleCues": 2
      }
    }
  ]
}
```

Use up to 32 variants in a spec of up to 64,000 bytes. Batch and variant IDs start with a lowercase letter and use letters, digits, or hyphens. Variant IDs are unique within the spec. Use a project-relative JSON filename or pass `-` to read JSON from standard input.

Each edition names a video export. Control keys are the declaration IDs from the Studio inspector or `riffglass_check`. Supply values of the declared type. For a length control in meters, pass a number such as `3.2`. Changes are evaluated in memory. [Declare controls](language.md#author-inspector-controls)

`portrait` selects the 360 × 640 preset. The default is 640 × 360. Use `size` to set both dimensions explicitly. The delivery uses the authored frame rate. Add `--renderer webgl` for WebGL delivery and `--chrome /path/to/chrome` to select a local browser.

An edition can name a `preset` of `proxy`, `1080p`, or `4k` in place of `size`. With the software renderer, set `spatial`, `temporal`, and `shutter` for supersampling and motion. The report exposes `actual.quality` and `actual.work` before encoding. [Render settings and work estimate](render-quality.md)

Set `"stems": true` on an edition to deliver WAV files for its active buses alongside its master. `expect.audioBuses` asserts the exact set of names in any order. The preflight report lists `actual.audioBuses` with their faders. [Film audio and stems](audio-mix.md)

Use `expect.maskKinds` to check the authored mask and vector outline kinds active in the edition. The report returns the sorted kinds in `actual.maskKinds`. [Signal Scope landscape and portrait editions](compositing.md#try-signal-scope)

## Preflight and recovery

`--check` evaluates source and pinned inputs without writing files. It checks title, subtitle, label and caption bounds against the delivery canvas or inset, including the shaped text's safe area. Preflight reports missing glyphs and empty or unsampled captions. [Typography and font coverage](typography.md)

Fields under `expect` are optional assertions. `duration` is a string in seconds, such as `"3/2"`. `captions` matches up to 16 distinct authored caption strings from `.withCaption` on sampled clips. `subtitleCues` asserts the count of timed cues that survive the edit. `firstMediaSample` checks the earliest mixed pinned media at 48 kHz, including baked audio in current take formats. Use `null` when there are no pinned media windows. The report shows exact timeline and delivery spans. Picture rounds up to a whole frame and the WAV master rounds down to a whole stereo sample frame. [Timed subtitles](subtitles.md)

A render returns status `succeeded`, `partial`, or `failed`, with results and diagnostics for each edition. An invalid variant skips rendering. If encoding fails for an otherwise valid variant, the runner records its diagnostic and continues. The CLI exits 1 for a partial or failed batch and still prints the report on stdout with `--json`.

Each attempt writes its own report under `build/_batches/`, updates it as variants progress, and saves the exact input spec at `specSnapshot`. Each successful variant contains the MP4, WAV, provenance manifest, and PNG cache paths, plus WebVTT and SRT sidecars when it has timed cues. Edition directories depend on the variant ID, source and pinned-input fingerprint, dimensions, and renderer. Changing one edition leaves unrelated deliveries available for verified reuse.

After an interruption, run the same command again or pass the saved `specSnapshot` path. The new attempt checks the project again and reuses verified frame and delivery artifacts where the inputs and settings match. The earlier report preserves the last recorded status of each edition.

Use the returned MP4 path to independently check the decoded stream properties. [ffprobe documentation](https://ffmpeg.org/ffprobe.html)

```sh
ffprobe -v error -count_frames -show_streams -of json path/to/film.mp4
```

## Run a batch over MCP

Call `riffglass_batch_preflight` with either `{"path":"variants.json"}` or `{"spec":{...}}`. Then pass the same input plus `"kind":"render-batch"` inside `operation` to `riffglass_job_start`. Batch delivery requires `--allow-jobs`. A WebGL job additionally requires `--allow-gpu`.

Use the returned ID with `riffglass_job_wait`. A partially delivered batch has job status `failed` and result status `partial`. The response includes the complete report, spec snapshot and available artifacts from successful editions. A later MCP session can retrieve the same result and verified artifact links by job ID. [MCP setup and job protocol](mcp.md)
