# Editing the presenter performance

Use Python 3.10 or later with the standard library. Load the five-second alignment from the voice generator. From the directory containing `cues.py`, run `python3 test_cues.py` to exercise the timing rules. The following example expects an alignment called `speech.json`.

```python
import json
from pathlib import Path
from cues import cues, metrics, sample

speech = json.loads(Path("speech.json").read_text())
tracks = cues(speech)
print(metrics(speech, tracks))
print(sample(tracks["blink"], 40 / 24))
```

Each track contains ordered `[seconds, value]` pairs. Interpolate linearly, including for the eyelids. The clip starts at frame 0 and displays frames 0 through 119 at 24 fps. The key at 5 s closes the editing interval.

- `open`, `wide`, `round`, `seal`, `smile`, `brow`, `blink` and `breath` use 0–1 weights. The model determines the distances. Check that a full seal closes both lips and a full blink covers the eyes.
- `yaw`, `pitch` and `roll` are head angles in degrees. Positive yaw turns toward +X, pitch lowers the nose and roll tilts counterclockwise. `look` and `up` are local eye offsets in units of 8° toward +X and 6° upward. Include both head and eye animation for camera gaze.
- M, B and P close the lips through the full phone interval. A contact can start early to land on a picture. F and V use partial pressure. Diphthongs change the mouth shape during the sound.

For another read, supply new ordered Flite intervals with sample indices and matching word references. Allow roughly 400 ms before speech and at least 650 ms after speech for the closing smile. The performance follows vowel and pause timing, with a separate emphasis on the word “smile” when present. `metrics` reports full closures and blink frames plus a small-angle estimate of gaze direction. Check lip contact, eyelids and gaze on the actual model after retargeting.
