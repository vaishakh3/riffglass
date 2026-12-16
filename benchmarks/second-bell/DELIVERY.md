# Second Bell delivery and frame reuse

Use a complete paired [revision replay](README.md) and the exact engine
and example files used to produce it. For a replay from `2c3c99d`, add
these three delivery files to that snapshot. Even a change to a shared
graphics module changes the saved game and film fingerprints.
Freeze this protocol and `deliver.mjs` before running the study. Keep the
first attempt, including any failures. Record any changes and reruns.
The replay measures authoring. This separate run measures frame reuse
and tests every delivered picture.

## Run

From the repository root, substitute the paired directory for `REPLAY`
and a new sibling directory for `OUT`. Choose the flags before the run.

```sh
node --test test/second-bell-deliver.test.mjs
node benchmarks/second-bell/deliver.mjs REPLAY OUT --clean --movie
```

Omit `--clean` to skip the independent final draw. Omit `--movie` for PNG
sequences and WAVs only. The movie option needs FFmpeg with libx264 and
FFprobe on PATH. Set `RIFFGLASS_MEDIA_TEST=1` to include a four-picture
encode and decode in the synthetic test.

Allow about 128 MiB of new disk space for the supplied compact recording
and PNG study, or 200 MiB with both options. These estimates include
one copy of the take per project, up to 418 distinct frame slots in
`OUT/project`, 96 more in `OUT/clean`, checksums, audio and reports.
Actual compression and file system allocation vary.

The runner reads only the paired report, base inputs, recording and
final English and file sources. It checks the local protocol and script
hashes, the ten staged files against the example, the take hash and both
clients' checkpoint agreement. It reconstructs each successive literal
replacement and checks the resulting full source SHA-256 and film
fingerprint against the paired run. It trusts that run for the MCP
observations. Publish its report digest with the results. No existing
build cache, editor session or copied delivery is required.

## Measurement order

Use one software worker, 320 × 180, one spatial sample and one temporal
sample at frame start. Each full cut has 96 frames at 24 fps. Keep the
same new project and its cache throughout the four revisions.

1. Deliver the original EveningService bridge shot as a separate control.
2. Deliver the saved SecondBell and repeat it immediately. Repeat this
   pair after each cumulative change in the table. Keep every PNG
   sequence. The native delivery overwrites the manifest at the same
   path, so the runner also saves a numbered copy of each first receipt.
3. In the new project only, replace frame 84 of the final cut with frame
   36, leaving frame 84's sidecar untouched. Deliver again. Require a
   redraw of the damaged slot and restoration of all picture and WAV
   bytes. Report all additional redraws.
4. Deliver the original EveningService bridge again. Its fingerprint,
   pictures and WAV must still agree. Keep these two deliveries separate
   from trailer reuse.
5. With `--clean`, reconstruct the final source, take and modules in
   an empty project. Compare its 96 fresh pictures and WAV to the first
   final delivery.
6. With `--movie`, encode the final proxy from the measured project
   and run `verifyFilm` with comparison enabled. Keep decoder warnings,
   sample counts, SSIM, PSNR and audio measurements in the report.

| Step | Changed shot | Expected changed frames, inclusive |
| --- | --- | --- |
| Bridge light to turquoise | bridge | 48–71 |
| Opening roll to −6 degrees | paddle | 0–23 |
| Quay light to apricot | quay | 72–95 |

## Read the results

`OUT/report.json` records progress, the replay digest, tool and host
versions, settings, source and output identities, timing and checks.
Only `status` equal to `complete` indicates success. Input checks run
before creating the output directory. Retain any partial report on failure. Each `renderMs` measures the native
render call, including its cache checks and delivery. Preparation,
the subsequent independent PNG and manifest audit and movie decoding
are outside that interval.

- `edits` totals the three first deliveries after changes, 288 slots.
  The expected visible changes cover 72 slots. The other 216 should
  retain byte-identical PNGs. `unchangedRedraws` counts those actually
  drawn again. `repeats` totals the four immediate retries, 384 slots.
  The initial cold draw, repair, original film, optional clean draw
  and movie encode are separate.
- `drawn` records absolute zero-based frames from the timeline sample
  calls. With one worker and one sample per frame, their count plus
  native `reusedFrames` must equal the selected length.
  `reusedFromRevision` is the native count from earlier cuts.
  `sameRevision` is the remainder. `reusedDelivery` describes the output
  files. Report misses even when every picture is correct. The current
  [shot cache](../../docs/render-quality.md#reuse-frames-after-a-cut-changes)
  excludes takes and composed clips, so zero cross-revision reuse is
  possible even with identical pictures.
- The audit checks the PNG sidecars, decodes every PNG, reconstructs the
  ordered digest in the manifest and checks the WAV output hash against
  the replay's 192,000 stereo sample pairs. Each `check` uses half-open
  frame ranges. `missed` lists targeted frames with identical decoded
  RGBA. `spill` lists other frames with changed PNG bytes.
  `failedHits` is the subset that skipped drawing. A missed visible change
  alone cannot identify its cause. `probe.staleHit` tests acceptance of
  damaged bytes directly. The optional clean comparison tests for final
  picture drift even when a wrong checkpoint has a matching sidecar.

## Movie checks

With `--movie`, keep `build/_frames` alongside the delivery. To rerun the
read-only H.264 and AAC decode and comparison, use the saved manifest.

```sh
node bin/riffglass.mjs verify-film build/film/second-bell.video.manifest.json --project OUT/project --compare --json
```

A larger master is a separate job with its own storage and timing.
For example, after the study, use the same final project with a
distinct sampling profile. These commands are outside the disk estimate.

```sh
node bin/riffglass.mjs render SecondBell --project OUT/project --size 960x540 --spatial 2 --temporal 2 --shutter 180 --json
node bin/riffglass.mjs verify-film build/film/second-bell.960x540.aa2.t2-s180.video.manifest.json --project OUT/project --compare --json
```
