# Editing the presenter performance

Use Python 3.10 or later with the standard library. Load the five-second alignment from the voice generator. From the directory containing `cues.py`, run `python3 test_cues.py` to exercise the timing rules. The following example expects an alignment called `speech.json`.

```python
import json
import wave
from pathlib import Path
from cues import cues, metrics, sample

speech = json.loads(Path("speech.json").read_text())
with wave.open("speech.wav", "rb") as sound:
    tracks = cues(speech, pcm=sound.readframes(240000))
print(metrics(speech, tracks))
print(sample(tracks["blink"], 40 / 24))
```

The builder passes the verified five-second mono 48 kHz PCM16 recording to `cues`. The generator measures the energy and timing of each aligned vowel. Softer vowels open the jaw less. Strong vowels at least 370 ms apart can raise the brow ahead of a nod and influence the breath. The sweater expands up to 65 ms before the body lifts. The recording stays unchanged. Use `cues(speech)` for the original timing from the alignment alone.

Run `python3 test_prosody.py` to check that changing relative vowel energy shifts the accents while preserving contacts, blinks and the key budget.

Each track contains ordered `[seconds, value]` pairs. Interpolate linearly, including for the eyelids. The clip starts at frame 0 and displays frames 0 through 119 at 24 fps. The key at 5 s closes the editing interval.

- `open`, `wide`, `round`, `seal`, `smile`, `brow`, `blink` and `breath` use 0–1 weights. The model determines the distances. Check that a full seal closes both lips and a full blink covers the eyes.
- `yaw`, `pitch` and `roll` are head angles in degrees. Positive yaw turns toward +X, pitch lowers the nose and roll tilts counterclockwise. `look` and `up` are local eye offsets in units of 8° toward +X and 6° upward. Include both head and eye animation for camera gaze.
- M, B and P close the lips through the full phone interval. A contact can start early to land on a picture. F and V use partial pressure. Diphthongs change the mouth shape during the sound.

For another read, supply new ordered Flite intervals with sample indices and matching word references. Allow roughly 400 ms before speech and at least 650 ms after speech for the closing smile. The performance follows vowel and pause timing, with a separate emphasis on the word “smile” when present. `metrics` reports full closures and blink frames plus a small-angle estimate of gaze direction. Check lip contact, eyelids and gaze on the actual model after retargeting.

## A glance between phrases

Pass `--delivery candid` to `build.py` for one brief look away from the lens. The builder uses the pause between words nearest 55% of the spoken line. The pause must last at least 80 ms with 360 ms of the line before it and 420 ms after it. Without a suitable pause you get the casual performance. The recording and the five casual mouth tracks stay unchanged.

The eyes move first, the head follows and the eyes return before the head settles. A blink that would cover the glance moves earlier. In `performance.json`, `glance.afterWord` is the zero-based word index. The four values of `glance.timesMs` mark departure, arrival, return start and renewed eye contact. A null `glance` means no pause qualified. To edit the motion, use `miraLookKeys`, `miraUpKeys` and `miraMotion` in `main.rg`.

With `--probe`, each eye must stay within 2° of the intended point whenever at least half its normal opening is visible. During the glance, the point moves in the lens plane according to the plan in `performance.json`. Each eye’s `glance` rows in `eyeGeometry` report both its actual angle from the lens and its error from the planned point at visible frame starts. The full hold must be visible for at least two frames. Run `python3 test_candid.py` with the presenter build dependencies to check the timeline and the moving iris and lid geometry.

## Finding the phone lens

Pass `--refocus` with `--camera phone` to start on the display and look up before speaking. The first fixation sits 53 mm below the lens and 15 mm to one side. A 62–70 ms rise ends at least 112 ms before speech. If the first sound or blink arrives too soon, the presenter starts at the lens instead.

During a long hold, the eyes can pick up a nearby point in the direction of the next turn. The timing favours a vowel when one is close. The planning rule looks for 735 ms or more near the lens with open lids and no rapid change in direction. It skips existing blinks and the larger candid glance. These timings are artistic choices. The display is approximated by an upright plane through the current camera position. Combine the option with `--handheld` to follow a moving phone.

Only the generated `look` and `up` curves change. `performance.json` records the offsets in millimetres and timing in milliseconds under `refocus`. The two `screen.timesMs` entries mark the rise and arrival. A null `screen` means the opening was too short. Each correction names four times for departure, arrival, the start of the return and renewed eye contact. Edit `miraLookKeys` and `miraUpKeys` in `main.rg` to redirect them.

Use `--probe` to check both eyes. Each must hold the screen target for at least three visible frame starts if scheduled. The existing 2° gaze error bound applies to the moving target during the rise, and the lens during the smaller corrections. `timing.py` excludes the opening glance from its ordinary lens range and longest hold measurement. Inspect frames 0 through 9, a midline vowel and the release in motion. These checks measure geometry and timing only.

## Jaw motion between lip contacts

Fast speech can turn a short vowel into a one-frame flash of teeth. To soften these peaks, pass `--jaw-inertia` to `build.py`. The builder changes only the `open` curve. It keeps separate controls for lip pressure, pursing, width, the smile and head movement. You can still edit the resulting keys in `main.rg`.

The builder looks 100 ms each way on the original 5 ms grid, giving nearer samples more weight with a Gaussian of standard deviation 34 ms. It reflects the opening curve with opposite sign at the boundaries of each closure. This keeps the jaw closed across the entire contact and stops one vowel from moving the jaw through an intervening M, P or B. The outer ends of the shot hold their original values. The fit keeps the same closure pins and limit of 128 keys per channel.

This is an animation control for a known line. It needs future sounds, so a live microphone would add latency. The time constants are artistic choices. Review a brief vowel next to a consonant, a longer held vowel and a deliberate pause. A smaller jaw excursion can hide a useful emphasis. Compare the signed gap in `timing.py` and watch the two movies at normal speed with the same voice.

## Expression and release

Keep the audio and the camera on the same timeline. Change just one line of [Inés’s direction](lines/question.rg).

```rg
    attitude = Attitude.Curious(),
```

The [reading tool](README.md#direct-a-take-in-a-short-script) maps this field to `build.py --attitude curious`. Compare it to the [original line](lines/ines.rg) at the emphasized word “keep”, the last vowel of “more” and the silent hold. At 24 fps, inspect frames 38, 89 and 104. The silent hold matters. Letting the lips close while the brows and head remain engaged can make a question feel unfinished in a useful way.

| Attitude | What to look for |
| --- | --- |
| `Presenting` | The original two-part greeting and held smile. The word “smile” can set the gesture in this version. |
| `Curious` | A smaller smile and a raised chin and brows near the last vowel. The head stays tilted as the mouth closes. |
| `Reflective` | A dip at the thought break, a quieter last nod and a nearly neutral mouth. |
| `Warm` | A smile through the stressed word and a shorter second lift after speech. |

The last three use the marked vowel of an emphasis when present. Otherwise a vowel’s energy and its distance from the middle of the line determine the main gesture. With no audio, timing alone chooses the vowel. A consonant-only line uses the phrase timing. With separate cheeks, a weighted average over the preceding 115 ms delays some of the lift without smearing the lip contact keys. Gaze compensation follows the directed head angles. The original breath still drives the phone movement. A marked pause and a candid look away work independently of the attitude.

The animation is an explicit direction. It cannot infer sarcasm, listen to a reply, generate intonation or extend the five-second shot. Leave time for the ending to settle. A final syllable at the cut can truncate the gesture. These tests use the same two spoken lines. Review a new one in motion, with and without its audio.

To change lip anticipation independently of the jaw, compare matched takes
with the [rounding and spreading experiment](LIP-TIMING.md).

## Rescuing a vowel between two closures

Try `--short-vowels` on `read.py` or `build.py` when the teeth flash for a single frame in rapid speech. Leave the flag off for the original curves. The option records `shortVowels: true` in `performance.json` even if no phone qualifies.

In “Maybe Bob prefers blue.” the /iy/ between the first two B sounds spans two frame starts. By the second, the normal approach to closure has nearly sealed the lips. Changing the lead of rounding or spreading alone leaves a single glimpse of the teeth. This separate experiment redistributes the excursion on the five mouth tracks across both frames. Compare frames 15–18 with the same voice, lens and lighting.

The solver runs after curve fitting. It considers only a steady vowel touching a bilabial on both sides with exactly two frame starts available at 24 fps. It keeps existing sampled seals, needs 12 ms of clearance at each end and skips any gap, diphthong or longer vowel. The original approach must reach full closure within 12 ms after the second picture. The new approach ends at least 2 ms before the next consonant.

Two shoulders and an intervening peak 20% higher preserve the integral of each linear curve relative to the closed pose, up to key rounding. If a track would exceed its original peak or 128 keys, the entire adjustment for this vowel is skipped. Contact timing inside the consonants, speech, cheeks, eyes and head movement stay fixed. Run `python3 -m unittest test_short_vowels` from this folder. Inspect lip speed and teeth in a shaded render before adopting the trial for another voice.
