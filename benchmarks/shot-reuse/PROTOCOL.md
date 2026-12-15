# Does a camera edit redraw the other two shots?

The [campaign experiment](../campaign.mjs) counted reuse across separate film targets. This study measures two edits **inside one target**, including a cut whose position in the film changes. An unchanged PNG means the picture could have been reused. Only observed avoided draws and the renderer's matching count earn credit.

## Frozen workload

Commit this protocol, [runner](run.mjs), synthetic tests and named shot support before the first observation. Preserve the complete first report, even on failure. Recheck any later implementation with this same protocol, runner, source assets and package lock. Report the two edit results separately.

Use the exact 24 parts and background from [radio.json](../../docs/examples/radio.json) with the asset template's project and lock files. Replace the turntable duration with the following three shots, 8 fps, default aspect and padding. The runner checks fixture SHA-256 values.

| Shot | Part | Duration | Start | Sweep | Elevation |
| --- | --- | ---: | ---: | ---: | ---: |
| wide | whole | 1 s | −36° | 40° | 12° |
| tune-in | dial | 1 s | −18° | 36° | 8° |
| back | whole | 1 s | 155° | 35° | 12° |

Use a 160 × 90 single-sample software delivery. Set `RIFFGLASS_RENDER_WORKERS=1` inside the runner. Open the SDK afresh for each delivery in the same directory, keeping its cache. Run these steps in order.

1. Compose the original film with the CLI and require byte equality with the SDK. Deliver it from an empty cache, then repeat unchanged.
2. Change only `elevation_tune_in` from `8deg` to `-19deg`. Deliver all 24 frames again.
3. Keep that angle. Change only `duration_tune_in` from `1s` to `1.5s`. Deliver all 28 frames.
4. Compose and deliver the two edited sources again using the CLI in separate, empty project directories. Do these cold controls last.

## Checks and goals

- Select the typed control from the SDK sheet, requesting preservation of Model. Preview frames 0, 10 and 23 without writing. Apply only the fingerprinted preview through the MCP project service. A stale second apply must fail. Require the only affected target to be Film. Check the exact literal span, untouched surrounding bytes, old digest and full source from a fresh composition. Record UTF-8 sizes of source, changed literals, minified plan, typed request and apply arguments. These exclude transport, sheet discovery and response bytes. They do not measure inference or tokens.
- Hash the standard and editable GLBs in every pass. Both original files must pass Khronos validation with no errors or warnings. Both hashes must stay unchanged.
- Check the shot ranges and every frame-start camera bearing and elevation independently from the plan. The dial target is (0.2, 0.22, 0.13) metres. Require distinct cameras, PNGs and decoded frames across each film. A change of elevation must change **all eight** middle cameras and PNGs and leave the sixteen outer ones identical. After retiming, compare old frames 16–23 with new frames 20–27. Old middle frames 8, 10, 12, 14 match the same phases at 8, 11, 14, 17. No other middle picture or camera may match.
- Around each SDK delivery wrap the software draw call, mapping its camera back to the unique frame index. Require each drawn frame exactly once, with no missing call unless covered by reported reuse. A hit on an edit must match both camera and PNG from one frame of the preceding delivery. Verify 0 cold hits, 24 repeat hits, no repeated encode on the warm copy and no claim of whole-delivery reuse across edits. Record same-index matches separately.
- For each of six deliveries, verify the manifest, complete PNG digest and sidecars, H.264/AAC timing, WAV master and decoded picture comparison with `verifyFilm({ compare: true })`. Require no warnings, mean SSIM ≥0.95 and minimum ≥0.90 relative to encoder inputs. SSIM measures encoding fidelity only. Require silence and exactly 144,000 or 168,000 compared 48 kHz stereo sample pairs. The silent model-plan soundtrack tests duration, not musical sync.
- Cold and saved versions of each edited film must match exactly in ordered PNGs, raw decoded YUV420p frames, WAV, GLBs, source, cameras and fingerprint. Retain full-file MP4 hashes and report differences separately. Encoded predictions can change other frames when a cut changes, so across different edits report decoded matches without requiring them. Only the identical warm repeat must preserve the MP4 bytes.
- **Reuse goal for each edit** — avoid drawing all sixteen outer frames, even after shifting the last cut. Extra hits in the middle cannot offset missed outer frames. A correct rerender with zero avoided draws is a measured miss. An incomplete run or incorrect result fails verification. No time or speed claim follows from counts.

## Reproduce

Use Node 24 with locked dependencies installed, FFmpeg with libx264 and ffprobe on PATH. Use a clean committed checkout and a fresh directory outside it. Leave the checkout unchanged until the runner finishes.

```sh
node --test test/shot-reuse.test.mjs
work=$(mktemp -d)
node benchmarks/shot-reuse/run.mjs "$work/study"
node benchmarks/shot-reuse/run.mjs --verify "$work/study/results.json"
```

The output includes original and edited media, completed step receipts and a compact report. The original and first edit are archived in `first/` and `angle/`. The last edit remains in `shared/`. Each folder works with `riffglass verify-film` using the included manifest and frames. A failed measurement exits nonzero. Keep the directory and label any follow-up run separately. The offline check recalculates scores and digest relationships from the report. It regenerates the planned sources but cannot recover pixels from hashes or independently attest to provenance. To recheck the media, reproduce the experiment on the recorded revision.
