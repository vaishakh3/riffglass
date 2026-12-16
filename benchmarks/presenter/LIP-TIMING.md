# Test lip anticipation separately from the jaw

Use a paired take. Keep the five-second WAV, integer phone alignment, actor, camera, lighting, head motion, jaw settings and blinks identical. Compare the original cues with one opt-in timing change.

Use `read.py SCRIPT DEST --lip-timing 18 8` or add `--lip-timing 18 8` to `build.py`. Both record the offsets in `performance.json`. With `read.py --check`, the same settings appear in the resolved shot. To compare cue weights directly, use the following on a matching speech alignment and PCM.

```python
from cues import LipTiming, cues, metrics

options = dict(pcm=pcm, conversational=True, independent_cheeks=True, jaw_inertia=True)
original = cues(speech, **options)
trial = cues(speech, **options, lip_timing=LipTiming(round_ms=18, wide_ms=8))
assert all(original[k] == trial[k] for k in original.keys() - {"round", "wide"})
assert metrics(speech, original)["closedLipFrames"] == metrics(speech, trial)["closedLipFrames"]
```

A positive offset begins preparation earlier. A negative offset shortens it. Each accepts −30 to +30 ms. Try `LipTiming(18, 0)` or `LipTiming(0, 8)` to isolate one control. Omitting the option or passing two zeros retains the original curves. The 18 and 8 ms values are experimental settings.

The experiment recomputes the rising influence of strongly rounded or spread targets. The difference between the two target weights scales the offset, reaching full strength at a difference of 0.55 and fading to zero at 0.20. Both the weighted value and the total influence change. Low total influence still blends toward rest. Peak timing, diphthongs, release and the first sound after a long pause retain their original rules. The shift cannot reach back across a lip closure. Smile still uses the original rounding envelope to avoid changing an extra channel.

Run `python3 -m unittest test_lip_timing test_cues test_jaw test_prosody test_candid`. On matching renders inspect whether /uw/ begins too early, /w/ blends naturally into /iy/, teeth appear at the wrong time, or spreading suggests a smile. Review the full contact intervals as well as the nearest pictures. A smoother coefficient curve alone is insufficient to judge the performance.

[OpenFaceFX dominance functions](https://github.com/OpenFaceFX/OpenFaceFX/blob/7333dc2ffa844e8b3efdecdcfdc813162aea673a/src/openfacefx/coarticulation.py#L1-L15) and [lip timing](https://github.com/OpenFaceFX/OpenFaceFX/blob/7333dc2ffa844e8b3efdecdcfdc813162aea673a/src/openfacefx/coart_jali.py#L118-L153) motivated the comparison. The experiment uses the existing presenter targets and timing functions, with no new runtime dependency.

The [24-take matrix](LIP-MATRIX.md) checks this change on decoded SDK geometry. A separate comparison follows one brief vowel through to the shaded portrait.
