# Does earlier lip movement prevent a flash of teeth?

For the four stock takes of “Maybe Bob prefers blue.”, both timing settings exposed teeth on frame 16 and hid them on frames 15 and 17. Moving the onset of rounding and spreading left that specific flash in place. A [separate short-vowel option](CUES.md#rescuing-a-vowel-between-two-closures) split the opening across frames 16 and 17.

![Two native Mara frames before and after redistributing the short vowel](../../docs/benchmarks/portrait/mara-short-vowels.png)

**Mara, 540 × 960 software renderer.** Read across for frames 16 and 17. The top row uses the usual curves, the bottom row uses `--short-vowels`. Each 160 × 90 crop starts at (208, 490) and is shown at 2× with nearest-neighbour sampling. The brief bright patch becomes a thin, broken highlight in both pictures. The smile also softens. Speech naturalness still needs a playback study.

## Run the stock matrix

Use the [presenter setup](README.md#make-your-first-shot) and a fresh output directory. The full run includes actual synthesis, model construction, SDK export and CPU geometry checks. It can take tens of minutes. The small unit suite omits synthesis and export.

```sh
export OPENBLAS_NUM_THREADS=1
p=benchmarks/presenter
(cd "$p" && python3 -B -m unittest test_lip_matrix test_lip_timing test_short_vowels)
python3 -B "$p/check_lip_timing.py" ../lip-study --short-vowels
```

Omit `--short-vowels` to run just the 24 takes. The program pairs the usual timing and [18 ms earlier rounding, 8 ms earlier spreading](LIP-TIMING.md) for Mira and Inés, studio and handheld phone, and each of these Flite SLT lines.

| Line | Check | Full seal frames per take |
| --- | --- | ---: |
| Maybe Bob prefers blue. | Six bilabials and a short /iy/ between B sounds | 9 |
| We were really early. | Rounding and spreading without bilabials | 0 |
| Be honest. Would you keep this take, or try one more? | Emphasis on “keep”, extra 120 ms pause after “take” and a directed glance | 7 |

Each line uses the same 48 kHz WAV and sample alignment across cameras and performers. Within a pair the script matches the PCM, six model hashes, groom guides, contact and blink frames and the full generated program after removing only the two varied key lists. It verifies the neutral shape across recordings and permits only the eyes to be refitted between the two lenses. The short-vowel comparison uses four extra takes with the usual lead settings and permits changes to the five mouth lists.

[Validation](validate_portrait.py) checks the exported geometry, compares all shape weights on every frame and re-evaluates selected poses in forward, reverse and shuffled order. The depth pass decodes the SDK’s 540 × 960 animation GLB and samples the same camera on a 1080 × 1920 grid. It rasterizes the moving face and oral meshes using reciprocal depth at pixel centres. The checker isolates the two dental arches, separating each broad gum component from the eight crowns. One exposed pixel is sufficient to count a frame. The test flags a new exposure lasting exactly one frame between two zero counts.

A JSON file per pair includes all 120 samples of each series. `gapMm` measures the projected separation of seam vertices 521 and 524 along the viewing plane’s up axis. Negative values mean overlap in this projection. `widthMm` measures the 3D span between lip-border vertices 502 and 7251. `crownsPx` and `tonguePx` count visible samples in a 288 × 168 mouth crop. The PNGs show a central strip from the label buffer. Ivory and beige mark upper and lower crowns. The pass omits shading, antialiasing, hair occlusion and motion blur. A single exposure in this pass need not cause a visible flicker in a finished film.

## Compare two fitted identities

The same 24-take check accepts two already baked [portrait assets](PORTRAIT.md). For the supplied fictional adults, prepare the identities once or point the last command at two existing identity folders.

```sh
export OPENBLAS_NUM_THREADS=1
p=benchmarks/presenter
for actor in mara nari
do
  ref="$p/portrait/fixtures/$actor"
  python3 -B "$p/reconstruct.py" "$ref/$actor.png" "$ref/landmarks.json" \
    "../$actor-fit" --orbital-support --lower-crease
done
python3 -B "$p/check_lip_timing.py" ../fitted-study --portraits ../mara-fit ../nari-fit --stills
```

Both timings use short-vowel redistribution, fitted F/V contact where present, and tongue lift. The phone takes add handheld motion, refocus and fixation. Only the two lip timing curves vary within each pair. Both editions undergo the full matrix checks, including distinct neutral geometry across actors. Optional `--stills` renders one 360 × 640 software picture per take. The fixed comparison frames are 37 for the bilabials, 11 for the glides and 26 for the question. Omit the option for depth labels and measurements alone.

Choose a private output directory. The script prints the final `results.json` path after both editions pass. Follow each relative `directory` from the chosen output root to its `pair.json`, `depth.png` and optional stills. Temporary projects and SDK captures are discarded after each take. A completed pair keeps a [receipt](pair.py) covering every retained file. Repeating the command checks these files and resumes unfinished pairs. Changing either identity, the synthesized recording or alignment, the code or the stills option invalidates affected pairs. Use a new directory after changing runtime dependencies or editing a cached file.

## Results

[Measured rows and hashes](../../docs/benchmarks/portrait/lip-matrix.json) cover the 24 stock takes, four short-vowel trials and one calibrated portrait pair. The stock captures used the presenter code at `44d4006`. The additional trials used `9e2d67b` for stock and `1fc8468` for Mara with the short-vowel change released in `9d66490`. Different versions of the fixture, Flite or the renderer can produce different counts and hashes.

All 12 original and lead-adjusted pairs passed. Across their 2,880 display frames, the checks found 72 aligned bilabials, 128 full seals and 48 full blinks. Every seal kept its frame, projected gap and zero exposed crowns. Peak visible gaze error was 1.251° against the 2° target. The smallest measured blink area reduction was 99.859%. The largest channel used all 128 keys. There were 472 seek evaluations and no order-dependent poses.

Lead adjustment changed the measured span by up to 1.634 mm and central gap by up to 0.324 mm. No new isolated crown exposure appeared. The highest difference in exposure was 64 samples, on frame 26 of the handheld Inés question.

The short /iy/ spans samples 30,586 through 34,804 of the 48 kHz recording. The normal approach reaches full seal at 713 ms. The trial reaches it at 723 ms, ahead of the aligned B at 725.10 ms. For this line, only the displayed measurements at frames 16 and 17 changed. All nine full seals and both blinks stayed in place.

| Performer and framing | Original crown samples, frames 16 / 17 | Trial crown samples, frames 16 / 17 | Shortest measured bilabial overlap in ms, original → trial |
| --- | ---: | ---: | ---: |
| Mira, studio | 577 / 0 | 128 / 123 | 23.25 → 21.16 |
| Mira, phone | 680 / 0 | 171 / 178 | 22.67 → 18.62 |
| Inés, studio | 633 / 0 | 149 / 143 | 23.17 → 20.65 |
| Inés, phone | 746 / 0 | 207 / 197 | 22.35 → 17.31 |
| Mara, phone with F/V calibration | 710 / 0 | 199 / 182 | 22.67 → 18.63 |

The overlap is estimated by interpolating the displayed lip gap against the phone interval. The later approach costs a few milliseconds of this estimated overlap. The control curves still keep every bilabial closed throughout its aligned interval. Listen for weaker consonants and compare the jaw’s pace before using the option on another voice.

## Repeat the portrait check

Use the [fictional Mara fixture](portrait/fixtures/mara/) and a fresh folder. Both takes use [calibrated F/V contact](PORTRAIT.md#bring-the-lower-lip-toward-the-incisors-on-f-and-v). Reuse an existing Mara identity by skipping the reconstruction and setting the same path for both takes.

```sh
export OPENBLAS_NUM_THREADS=1
p=benchmarks/presenter
r=$p/portrait/fixtures/mara
m=../mara-vowels
mkdir "$m"
python3 -B "$p/reconstruct.py" "$r/mara.png" "$r/landmarks.json" "$m/identity" --size 1024
for take in before after
do
  flag=
  if [ "$take" = after ]
  then
    flag=--short-vowels
  fi
  python3 -B "$p/read.py" "$p/lines/mara-a.rg" "$m/$take" --identity "$m/identity" --labiodental --no-player $flag
  node --max-old-space-size=1720 "$p/cycles/sample.mjs" . "$m/$take/project" Mira 540 960 1 > "$m/$take/motion.bin"
  python3 -B "$p/cycles/check_clearance.py" "$m/$take/motion.bin"
  node --expose-gc --max-old-space-size=1800 "$p/native-frames.mjs" "$m/$take/project" "$m/$take/frames" --size 540x960 --range 16:18
done
python3 -B "$p/check_lip_timing.py" "$m/compare" --portrait-pair "$m/identity" "$m/before" "$m/after"
```

The paired audit ignores the word editor’s source-derived ID while comparing the caption and accent plan. Both captures cleared the native and subdivided oral checks. Minimum native lip-to-arch clearances on frames 28, 29 and 30 were 0.4179, 0.2577 and 0.4884 mm in both takes. The signed central gaps at frames 16 and 17 moved from 2.253 and −0.357 mm to 1.197 and 1.195 mm. Mean absolute change between these two native RGB crops fell from 9.77 to 5.72 channel levels on an 8-bit scale. This figure includes ordinary motion of the head and camera. Only this calibrated pair has shaded images in this study. Each two-frame render including project load used 28.06–30.26 CPU seconds on Linux x86-64 with Node 24.22.3. Native process peak RSS reached 1,335 MiB. These are small diagnostic runs on a shared CPU.
