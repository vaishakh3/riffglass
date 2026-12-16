# Mira • an editable presenter

Can one small program direct a speaking human in a portrait video, change a performance and render it again without generating new pictures? Start with a single fully clothed fictional adult, one sentence and a locked camera. The first delivery is a research example. No likeness, face photograph, cloned voice, training service or video generation model is needed.

[How we will judge realism](REALISM.md) covers close-ups, motion and a blinded comparison against filmed controls. No human-equivalence result is available.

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
