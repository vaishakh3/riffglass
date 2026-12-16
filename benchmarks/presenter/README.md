# Mira • an editable presenter

Can one small program direct a speaking human in a portrait video, change a performance and render it again without generating new pictures? Start with a single fully clothed fictional adult, one sentence and a locked camera. The first delivery is a research example. No likeness, face photograph, cloned voice, training service or video generation model is needed.

[How we will judge realism](REALISM.md) covers close-ups, motion and a blinded comparison against filmed controls. The [local comparison kit](panel/) can rehearse this protocol without a camera or a network connection. No human-equivalence result is available.

## Rebuild a take

Run from the repository root. The recorded Linux build used Node 24.22.3, Python 3.12, NumPy 2.3.5, SciPy 1.17.0, Pillow 13.0.0, FFmpeg 7.1.5 and Debian’s `libflite1`. Install the Python packages in a virtual environment. The [head data](source/) is included. The build runs locally after dependency installation and requires a **new** output directory.

```sh
npm ci
python3 -m pip install numpy scipy Pillow
python3 -m unittest discover -s benchmarks/presenter
python3 benchmarks/presenter/build.py ../mira --probe
node --expose-gc --max-old-space-size=1768 benchmarks/presenter/check.mjs ../mira --preview
```

Inspect `../mira/main.rg`. It contains six mesh inputs, a neck weight field, facial tracks, a movable camera, panel lights and a synchronized narration. The controls adjust head sway, eye contact, smile amount and breath amplitude. The generator checks the project with the CLI before moving it into place. `--probe` also measures the animated lid and lip geometry. See the [first two takes](../../docs/benchmarks/mira/README.md) for measurements, a native render command and limitations.

### Try a new line

```sh
python3 benchmarks/presenter/speech.py ../another-read \
  --line "Be honest. Would you keep this take, or try one more?"
python3 benchmarks/presenter/build.py ../another-mira --speech ../another-read --probe
node --expose-gc --max-old-space-size=1768 benchmarks/presenter/check.mjs ../another-mira --preview
```

You can also [use your own aligned WAV](NARRATION.md). Keep each `speech.wav` with its own `speech.json`. The [voice guide](VOICE.md) explains the supported English text and duration. The [performance guide](CUES.md) explains how phonemes become facial poses. A different read generates a new media object and new animation keys. The six GLBs can stay identical.

## Baseline and experiment

Riffglass already has [morphs and joint animation](../../docs/language.md), material maps, [shot controls](../../docs/scenes.md) and [audio](../../docs/media.md). The two-box [expression fixture](../../test/fixtures/expressions.mjs) proves combined playback. At [eded7a8](https://github.com/vaishakh3/riffglass/commit/eded7a8465f35e11e4ab3cf80bdb92b90b76c124) there was no speaking human example, checked facial rig, phone-to-mouth track, or human realism study. A green rig test cannot tell us whether someone looks alive.

**Mira** is a fictional presenter around age 30. The shot lasts five seconds at 24 fps. She says “Hi, I'm Mira. Even this smile was made with code.” She looks near the lens, blinks twice, emphasizes a few words and holds a smile after the line. Keep a neutral delivery and a silent still for comparison. Portrait framing should show the complete head and upper shoulders, including a small margin for the hair. Listen to the cut and check the actual pixels at normal size and magnified.

## In order

| Stage | Deliverable | Condition for moving on |
| --- | --- | --- |
| 1 · Inputs | CC0 head topology and selected expression offsets from [MakeHuman](https://github.com/makehumancommunity/makehuman/tree/a8bc2d54ff0ac92e78ff71431b1023eda42bf482), filtered to head and upper neck. [Stock speech](VOICE.md) and timing from one local utterance. | Trace each input to its source and checksum. Confirm integer PCM boundaries, a 48 kHz clock and 240,000 samples. Retain no full-body donor file. |
| 2 · Character | Code shapes the face, eyes, mouth, skin, hair and knitted clothing. Separate assets keep the facial deformation budget independent of the costume. | Validate every GLB, reject nonfinite values, confirm named targets survive import. Inspect neutral, jaw open, sealed, blink and smile poses from the front and both three-quarter views. Check lash, lip, collar and hair intersections before animating. |
| 3 · Direction | Editable mouth, gaze, blink, expression, posture and breath curves synchronized with the phone list. Riffglass source owns shot, animation, lighting, camera and audio. | Require a visible lip seal on the three groups of M sounds within one picture, an open vowel with measurable separation, two complete blinks and a final smile. Sample the transitions. Compare to a still face with the same voice. |
| 4 · Delivery | A native portrait MP4, its source project, controls and a selection of full-resolution frames. | Decode 120 consecutive pictures with monotone timestamps. Check dimensions, audio, duration and start alignment within one picture. Remake representative frames out of order. Verify a timing or expression change while keeping identity and voice files byte-identical. |
| 5 · Reuse | Test another line, a changed view and a second appearance. Add a live browser performance test and portable motion where supported. | Publish which tracks survive each path, total file sizes, frame cost and every feature loss. Show a new edit without refitting a mesh by hand. |
| 6 · Realism | Compare versions in randomized, equally lit silent and voiced pairs. Ask independent viewers about eye contact, speech timing, anatomy, skin and credibility. | Freeze the questions, sample size and scoring before collecting judgments. Report agreement and failures. Do not infer photorealism or production readiness from timing checks. |

Before writing this plan we located the donor, checked part and target limits, tried an offline voice with two pronunciation overrides and prepared a neutral shape. The first line is a development case. It is unsuitable as independent evidence of generalization.

## What the numbers can tell us

Record the neutral mouth gap, maximum vowel gap, corner lift, minimum visible eye area and maximum delay at the M contacts. Compare these with actual rendered crops to detect leaks, protruding teeth and eyelid clipping. Also check play speed for sliding gaze, frozen shoulders and abrupt changes. Report a missing or unreadable measurement explicitly. Keep separate results for native renders and any external reference. Never substitute an externally rendered portrait for the native result.

The first shot does not test hands, full-body motion, conversational turn-taking, multilingual speech, hair simulation or suitability for impersonating an individual. Prioritize defects visible in close-up over extending the cast. Keep the offline asset generator outside the core runtime until another character can use the same controls.
