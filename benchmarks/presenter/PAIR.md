# One portrait, two readings

[Watch the two takes](../../docs/benchmarks/portrait/) · [Source portrait](portrait/fixtures/mara/) · [Line A](lines/mara-a.rg) · [Line B](lines/mara-b.rg) · [How the fit works](PORTRAIT.md)

Build one 3D actor, then direct two five-second takes. Each reading has its own script,
voice, face motion, camera track, editable project and browser player. Both use the same
six models. [Mara](portrait/fixtures/mara/), [Nari](portrait/fixtures/nari/) and
[Simone](portrait/fixtures/simone/) are fictional adults. Each started with one generated
still and a manual trace. No video model runs during fitting, speech or rendering.

## Make the pair

Run the [presenter setup](README.md#make-your-first-shot) from the checkout root.
Use Python 3.10+, NumPy, SciPy, Pillow, Node 22+ with the locked dependencies and
Flite SLT for the examples. Give the builder a **private** directory outside the
checkout. Reuse that directory across commands.

```sh
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1
p=benchmarks/presenter
out=../mara-pair
python3 -B "$p/pair.py" "$out" > ../pair-run.json
```

The final JSON on stdout points to a checked `pair.json` receipt. Progress goes to
stderr. All paths inside the receipt are relative to the private output directory.
`validation.json` beside it records geometry, contact, gaze and seek checks.
`identityFolder` contains the [fitted actor and diagnostics](PORTRAIT.md#files-and-invalidation).
Each `reading` contains `line.rg`, a `project/` folder, the word editor and `timing.json`.
Copy a reading **out** before editing it.

## Start with an unmarked photo

Install the optional [local detector](portrait/TRACE.md#install-once) first.
For a controlled fictional adult, this command estimates a draft, fits that
geometry and builds both WebGL readings. Use a lens prior for your own image.

```sh
p=benchmarks/presenter
m=$p/portrait/fixtures/mara
python3 -B "$p/pair.py" ../auto-pair --detect "$m/mara.png" \
  --model ../face_landmarker.task --id mara --focal-pixels 3900 \
  --groom loose-knot --native-room --native-shade --site ../auto-watch
```

To try the same geometry without installing MediaPipe, replace `--detect`
through `--groom loose-knot` with `--portrait "$m/mara.png" "$m/points.json"`.
The automatic draft has no manual collar, wardrobe, ear or hairline adjustments.
Expect differences from `--fixture mara`.

Drafts are cached by input bytes, the model digest, SDK version, detector code,
ID, groom and focal length. Inspect the JSON path printed on stderr, even if
the fit fails. The private pair index also records `draft` and `draftSha256`.
[Correct points](portrait/TRACE.md) outside the cache and supply that file with
`--portrait`. Rerun with `--identity` for new lines without the source photo or
the optional detector installed.

## Dress and voice a fourth actor

[Dev](portrait/fixtures/dev/) uses the same automatic estimator. Author
the green crew neck with `--sweater forest --crew`. The colour is a choice.
The crew option sets the existing 6 mm neck spread. Both flags are specific
to `--detect`. The original detector result stays untouched in `detectorDraft`
and `draft` points to the styled copy. This reuses detection when only wardrobe
changes. The actor is baked again because the collar meets the neck and both
are part of its six models.

```sh
p=benchmarks/presenter
python3 -B "$p/speech.py" ../dev-a --voice rms --line "Maybe Bob prefers blue."
python3 -B "$p/speech.py" ../dev-b --voice rms --line "We were really early."
python3 -B "$p/pair.py" ../dev-pair --detect "$p/portrait/fixtures/dev/dev.png" \
  --model ../face_landmarker.task --id dev --focal-pixels 3900 \
  --groom loose-knot --sweater forest --crew --native-room --native-shade \
  --speech-a ../dev-a --speech-b ../dev-b --site ../dev-watch
```

Use fresh voice folders once. The subsequent command can reuse them.
[Flite RMS](VOICE.md) is a stock synthetic voice. No voice or acting
information comes from Dev’s picture.

## Review both takes

Add `--site` with a **new directory outside the cache**. This copies only the files the
players need. The exported site includes the speech, captions and meshes, plus the movies
if you requested full renders. Check the rights to that material before sharing it.

```sh
python3 -B "$p/pair.py" "$out" --site ../mara-watch
python3 -m http.server --directory ../mara-watch --bind 127.0.0.1 8071
```

Visit [the player](http://127.0.0.1:8071) in a WebGL2 browser. Switch between **Take A**
and **Take B**. Only the current take loads. Select **Blink**, **Lip seal** or **Vowel**
to pause on a measured frame. The arrows step one frame at a time. The available buttons
depend on the sounds in the line. A tongue movement may be hidden behind the teeth.
**CC** toggles the captions. On a rendered take, **Open live 3D** keeps your position
so you can edit the smile. No edits affect the recorded movie.

The joined live player stores the mesh, textures and morph tables once in
`identity.bin`. Each `take.bin` holds its own poses, camera, audio and speech-dependent
lip and tongue joint weights. Export checks both original files, compares the shared
geometry and textures byte for byte, then rebuilds each full serialized take and
compares it to its source. The private standalone players keep their complete files.

Serve the site over HTTPS or localhost with `.bin` as `application/octet-stream`.
The player checks both file hashes before decompressing. Keep the two pages and the
shared file together. The browser can reuse the identity on the second page, depending
on HTTP cache policy. Movie playback loads these files only when you open live 3D.

To rehearse this site in local Chromium, install the repository's Playwright browser
or set `RIFFGLASS_CHROME` to its executable. Run
`node "$p/web/pair/smoke.mjs" ../mara-watch ../mara-check` with a fresh report directory.
The rehearsal serves only the staged assets through Playwright's local route. It checks
the controls, the active take and the layout at six sizes. Keep `$out` private.
It can include the source crop, landmarks, voice metadata and previous dialogue.

## Change a single input

```sh
python3 -B "$p/pair.py" "$out" --scripts "$p/lines/mara-a.rg" "$p/lines/mara-finish.rg"
python3 -B "$p/pair.py" "$out" --fixture nari
python3 -B "$p/pair.py" "$out" --campaign
```

The first command keeps the A performance and replaces B with the closing line.
The second fits Nari and directs the same two default lines. The last returns
to Mara with the two paced [Solstice readings](SEQUENCE.md). [Plan and assemble the ad](CAMPAIGN.md) from
that pair and the product shots.

- Pass `--portrait PHOTO LANDMARKS` for another [annotated portrait](PORTRAIT.md#prepare-another-portrait).
  Use an authorized, front-facing adult with a relaxed mouth and visible eyes.
  PNG, WebP and JPEG stills work. [Draft correspondences](#start-with-an-unmarked-photo) locally.
- Pass `--identity DIR` for a previously baked portrait. The builder checks the
  manifest, both eye calibrations, meshes and hair guides. In that case
  `identityFolder` is null. Keep the supplied directory if you plan to reuse it.
- For custom readings use two different lines, one matching `Presenter.Portrait`
  ID and phone framing in both [.rg scripts](lines/mara-a.rg).
  `--speech-a DIR` and `--speech-b DIR` take [aligned recordings](NARRATION.md).
  Omit synthesis controls on recorded lines. The words and audio must match.
- The default reconstruction runs `--review --orbital-support --lower-crease`.
  The speech passes enable `--short-vowels --labiodental --tongue-lift`.
  To compare other fits, run [reconstruct.py](reconstruct.py) first and pass its output
  as `--identity`.

## Choose a render

```sh
python3 -B "$p/pair.py" "$out" --render native
python3 -B "$p/pair.py" "$out" --render cycles --frames 5 10 21 24
python3 -B "$p/pair.py" "$out" --views
```

| Option | What it produces |
| --- | --- |
| Default | [Live WebGL2](web/) and two SDK motion captures |
| `--render native` | [Two native movies](web/NATIVE.md) at 432 × 768 with live playback available |
| `--render cycles --frames …` | Selected 720 × 1280 Cycles frames for each reading and two live players |
| `--render cycles` | Both full [studio movies](cycles/ENCODING.md) and matching players |
| `--campaign --render cycles` | Two 1080 × 1920 campaign takes, 12 samples per pixel |
| `--views` | 21 independent stills of the same identity at the fitted camera |

Add `--native-fill` to widen the window and lower the reflector in the native
scene. Both live players and both native movies use this lighting. You can
reuse the baked identity and change the light without changing the scripts.
Use `--native-shade` to include the fill and reduce glare in the eye sockets
and dental arches. The [material adjustment](PORTRAIT.md#two-speaking-takes)
is fixed across the take. Check the enamel in a smile and the glints in motion.
Cycles sets up its own lights. Its cache still checks the editable scene, so
keep the option consistent when resuming renders.

Add `--native-room` to a live or native pair for the [window seat](PORTRAIT.md#apartment-preview).
Use `--native-shade --native-room` to combine it with softer light and local
eye and dental shading. Cycles and `--views` build their own room.

Movies require FFmpeg with libx264 and AAC, plus FFprobe. Each contains 120 displayed
frames at 24 fps and 240,000 stereo sample frames at 48 kHz. Both paths run
the delivery verifier and [film review](FILMCHECK.md). Inspect the `movie` and
`review` paths in the receipt. Investigate flags in their surrounding frames.

[Cycles](cycles/) and `--views` use Blender 4.3.2 CPU. Pass `--blender PATH`
if needed. The default CPU thread count is one. The 720-wide shot uses 15 samples
per pixel and three shutter times. Try selected frames before paying for both
movies. Even a list of all frame indices requests previews only. Omit `--frames`
to finish and encode. Keep identical renderer options to reuse earlier images.
`--oidn PATH` selects a local Open Image Denoise executable for learned denoising.
With multiple workers, use the same `--filter-lock DIRECTORY` to serialize their
highest-memory filter passes.

For `--views`, inspect neutral, seal, open, blink, brow, smile, wide, round and
cheek in that order. The neutral pose also appears at ±15°, ±35° and ±90°
and under left, right, overhead, warm, cool and rim light. Profiles are
extrapolations. The projected texture covers only the visible part of the face.

## Cut a short Cycles sample

For a **two-excerpt sample**, render the same prefix of both readings.
Use the `reading/project` and `frames` directories from each entry in
`pair.json` as A, B, A_FRAMES and B_FRAMES below. The example uses pictures
0–50 from each take and cuts directly to the second performance at frame 51.
At 24 fps this yields 102 frames over 4.25 seconds. The new entrance may
change head position or expression abruptly. The five-second projects
remain independent. This example builds with your checkout. The
[published sample](../../docs/benchmarks/portrait/mara-cycles.json)
records the earlier source and renderer revisions. It used Blender 4.3.2
and Open Image Denoise 2.5.1.

```sh
python3 -B "$p/pair.py" "$out" --render cycles --frames $(seq 0 50) --oidn ../oidn/bin/oidnDenoise
python3 -B "$p/proof_pair.py" --frames-per-take 51 A B A_FRAMES B_FRAMES ../sample
python3 -B "$p/proof_pair.py" --verify --frames-per-take 51 A B A_FRAMES B_FRAMES ../sample
```

Choose 10–60 frames per take, default 60. Keep every aligned word, spoken
phone and nonzero PCM sample. For Mara’s measured Flite pair the first
line ends at sample 89,113, yet its waveform continues through 101,728.
A 46-frame cut would truncate it. The tool refuses missing, repeated or
stale images. It keeps the exact stereo prefixes in `narration.wav` and
writes `sample.mp4`, the FFmpeg input hashes and `sample.json` in a new
directory. Keep the projects and Cycles ledgers to rerun verification.
It rechecks the selected source frames, compares both decoded AAC excerpts
to the PCM and checks the movie for gaps, freezes and duplicate pictures.
A waveform match alone cannot establish perceptual lip sync.

## What gets reused

Each stage checks its inputs and output hashes before reuse. An interrupted build can
leave completed stages or individual Cycles frames. Run the same command again.
Keep a fixed local toolchain. After changing system libraries, voice binaries or
codecs, choose a fresh output directory. The receipts are local checksums.

| Change | Stages affected |
| --- | --- |
| Photo or annotation bytes, bake settings or fitter | A new identity and dependent work if its manifest changes |
| One script or its recording | Its reading, motion capture, player and any derived movies |
| Capture dimensions or sampling code | Capture and dependent renders |
| Cycles settings, executable, denoiser or renderer code | A new frame directory |
| Player code | Player packaging |
| WebGL [exporter](web/EXPORT.md), campaign assembly or short sample tools | Only the requested export |
| Order of requested frames | The receipt records the request. Existing verified frames remain usable. |

Both takes undergo the [paired audit](PORTRAIT.md#what-the-paired-audit-covers) even
on a warm run. The test rejects different geometry, repeated audio, identical mouth
tracks, missing M/B/P seals and inconsistent sampled poses. It checks the mouth
lining between expression keys and compares each displayed lining triangle
with its corresponding SDK capture. The per-take report is in
`validation.json` under `takes[].performance.lining`. It cannot decide
whether someone resembles the portrait or whether the acting feels human.
Use the [offline comparison](panel/LIKENESS.md) for those questions.
