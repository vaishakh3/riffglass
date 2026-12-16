# Review a delivered presenter film

Run this local check after [Cycles verification](cycles/ENCODING.md) or
[native verification](web/NATIVE.md). Supply the delivery directory with
its original MP4, WAV and video manifest together under `build/`. The input
must be one trusted five-second, 24 fps, 9:16 presenter delivery. Use
FFmpeg, ffprobe, Python, NumPy and Pillow. No browser, renderer, face model
or network connection is required.

```sh
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1
python3 -B benchmarks/presenter/filmcheck.py DELIVERY NEW_REVIEW
```

For a phone shot built with `--probe`, supply the timing file and the
original local project to inspect the eye and mouth regions. Two takes
can use the same narration while the presenter moves differently.

```sh
python3 -B benchmarks/presenter/timing.py PROJECT timing.json
python3 -B benchmarks/presenter/filmcheck.py DELIVERY NEW_REVIEW --tracks timing.json --project PROJECT
```

The timing reader accepts trusted phone projects from [the builder](README.md).
It checks the six model files and the packed voice against their recorded
hashes and reads the specific animation syntax emitted by this builder.
To also compare the sampled 3D landmarks against a matching SDK export,
pass `--capture FILE.bin` to `timing.py` using the file from
[the Cycles sampler](cycles/README.md). The check covers displayed frames.
Use [the clearance tests](README.md) for between-frame motion.

With `--project`, use Node 22+ and the same SDK revision and dependencies
as the render. The check verifies all six models and recomputes the
hashes in `presenter.timing/1` from the local project. These cover
`main.rg`, `performance.json`, the take including `guides.npz`, and the
stereo SDK mix. For a native delivery the SDK project fingerprint must
also match the video manifest. Missing or mismatched hashes stop the
review. This step draws no frames and needs no hosted site.

Check `timingMatch` in `audit.json`. Every timing file must match the
stereo WAV master. With `--project` the result is `audio and project hashes`.
Cycles reports the same with `--tracks` alone because its manifest
includes the script and performance hashes. If the original project or
SDK is unavailable, a native review with only `--tracks` reports
`audio only`. Treat its cue locations as unverified. Without `--tracks`
the field is `null`. These checks assume trusted local files. They cannot
detect a deliberate rewrite of all the records.

## Read the results

- `review.jpg` shows six chronological samples and three five-frame strips.
  The outline marks the selected frame. The reversal strip prioritizes
  localized changes away from a large predicted aperture change. Closure
  strips highlight the weakest measured response for each kind of cue.
  Without a cue, strips show the central crop of other notable transitions.
- `audit.json` records time, frame index, counts, hashes, review prompts
  and raw measurements for all 120 frames. Frame zero starts at zero
  seconds. A prompt directs attention to a frame for inspection. It does
  not establish a defect. An uneventful report cannot certify realism.
- Rewatch the original MP4 at normal speed, then step through each flagged
  moment at native resolution. Keep the unlabelled original separate from
  this diagnostic sheet. The review contains images from the input.

## Measurement boundaries

The parser checks the MP4 and WAV hashes, ordered input packet digest,
H.264 and AAC format, all picture timestamps and decoded picture count.
It samples actual decoded limited-range BT.709 luma at up to 216 × 384.
Subpixel detail can disappear under downsampling. JPEG crops are enlarged
for inspection after conversion to sRGB. Metrics come from decoded video.

| Prompt | Measurement |
| --- | --- |
| `repeated-input` | The manifest lists the same SHA-256 for another input PNG. See `sameInputAs`. A planned hold can have identical inputs. |
| `identical-decoded-sample` | All sampled Y, U and V bytes match the previous sample. Only the analyzed resolution is compared. |
| `local-reversal` | A 12 × 12 window contains at least eight luma values 24 or more code levels outside the full range of both neighbouring frames' 3 × 3 neighbourhoods. The reported box uses analysis pixels. |
| `widespread-reversal` | At least 8% of the picture meets that reversal test. Fast motion, compression, deliberate cuts and flashes can also produce it. |
| `bright-limit`, `dark-limit` | At least 2% of the sample is at or above Y′ 234, or 10% is at or below Y′ 17. These are near the 16–235 nominal limits. |
| `narrow-range` | The difference between the 95th and 5th luma percentiles is at most 24 levels. |
| `*-little-response` | At a closure cue, average absolute luma change in the 24 × 12 sampled region is at most 1.5 levels compared with the nearest more-open pose within five frames. The reference gap must be larger by 3 mm for an eye or 2 mm for the lips. A missing reference leaves this check unevaluated. |

The timing boxes come from projected geometry. Pixel differences inside
them are independent image measurements. They cannot identify a hidden eye
or establish that a lip actually sealed. A moving shadow or camera can
change the pixels. A static or obscured region can hide a real gesture.
The sheet de-prioritizes a reversal overlapping an eye or mouth when the
predicted aperture changes by at least 1 mm over that three-frame window.
Every reversal remains in the JSON. Thresholds are fixed inspection aids.

Audio matching uses the more energetic stereo channel. The search compares
4.6 seconds of the WAV with decoded AAC over ±200 ms, first at 8 kHz,
then at the original 48 kHz around the strongest peak. A normalized peak
below 0.70, a competing peak within 0.08 beyond 10 ms, or a boundary
maximum leaves `lagSamples` unresolved. Positive `totalDelayMs` means
later audio relative to the master, including stream start. A delay over
1 ms in either direction prompts review. This is an encoding timing check.
It cannot judge phoneme alignment, expression or perceived lip sync.

## Calibration

```sh
python3 -B benchmarks/presenter/test_filmcheck.py -v
RIFFGLASS_MEDIA_TEST=1 python3 -B benchmarks/presenter/test_filmcheck.py -v
```

The second command also needs Node 22+ and the SDK dependencies. It
tests tiny generated MP4s with a held input, moving swatch, mock closure,
single-frame patch, white flash and a delayed chirp. A local SDK card
project tests rejection of a changed picture with identical narration.
The temporary fixtures use no presenter models or recorded media.
