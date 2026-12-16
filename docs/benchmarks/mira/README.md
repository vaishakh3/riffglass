# Mira’s first two takes

<img src="open.png" width="30%" alt="Open vowel at frame 14"> <img src="contact.png" width="30%" alt="Closed lips at frame 27"> <img src="smile.png" width="30%" alt="Smile after the first read, frame 104">

These are **native Riffglass software renders** at 432 × 768 with 2× spatial sampling. They show the same person speaking and smiling, including several problems. The brows break into dots, the hairline and neck have sharp boundaries and the upper cheeks look sculpted. The stock voice sounds synthetic. The geometry checks below establish timing and rig behavior. [A realism evaluation](../../../benchmarks/presenter/REALISM.md) is still outstanding.

See the [panel and roughness benchmarks](frame-cost.md) and the [two-performer raster comparison](raster.md) for separate development versions. The latter saved 25.1% of measured frame CPU time and increased setup CPU by 3.6%.

## What changed

At [b2da896](https://github.com/vaishakh3/riffglass/commit/b2da896fea4f4b789c9ac380a7f9210bebfe0153) we used the same six generated models for “Hi, I'm Mira. Even this smile was made with code.” and “Be honest. Would you keep this take, or try one more?” Both use the stock Flite SLT voice at 48 kHz. Both are five-second development takes at 24 fps. Frames start at zero.

| Check | Introduction | Question |
| --- | ---: | ---: |
| Words / phone records | 10 / 35 | 11 / 36 |
| B, P or M phones | 4 | 3 |
| Fully sealed frames | 27–30, 57, 65–66 | 10, 39–41, 76–78 |
| Projected opening at all full seals | 0 mm² | 0 mm² |
| Largest projected opening | 458.08 mm² at 12 | 442.60 mm² at 67 |
| Full blinks | 40, 95 | 5, 98 |
| Smallest reduction of open area at a full blink | 99.898% | 99.894% |
| Largest gaze error over visible eyes | 0.783° | 0.790° |
| Changed pixels at first seal / frame 104 with smile set to zero | 0 / 2,901 | 0 / 2,827 |
| Geometry | [Measurements](introduction.json) | [Measurements](question.json) |
| Project | [SDK audit](introduction-sdk.json) | [SDK audit](question-sdk.json) |

The six GLBs contain 107,784 triangles in 7,574,732 bytes. Every file hash matched across takes. The Khronos validator reported zero errors, zero warnings and seven information messages about non-power-of-two maps. Rebuilding the first take reproduced every file on the same machine, including `guides.npz`. Different system voices, codecs, math libraries or toolchains can affect those hashes.

[A motion transfer test](weight-timing.md) measures how closely Three.js follows both scripts between frames. Preserving authored key times held all 13 lip-contact boundaries across the two reads.

## How to check the result

Use the [build instructions](../../../benchmarks/presenter/README.md) at the revision above. The head starts from CC0 MakeHuman topology and expression offsets. The program shapes and rigs the adult face and builds the pigmentation, eyes, brows, mouth, garment and hair. The result contains no photograph or generated video frames.

* The [lip check](../../../benchmarks/presenter/contact.py) uses a fixed mouth-space projection. The grid spacing is 0.2 mm across 120 samples and 0.05 mm for static poses. Full contacts showed no opening, teeth or tongue at that resolution. The curve check also verifies the keys **between** sampled pictures. Coarticulation outside those contacts is approximate.
* The [eye check](../../../benchmarks/presenter/eye_check.py) integrates positive gaps between lid seams. It compares each closure with the median open area for that eye and measures the pupil axis against the lens while at least half that area is visible. It does not resolve eyelashes or test the appearance of reflections.
* The [SDK check](../../../benchmarks/presenter/check.mjs) replays frames 104, 0, 14, 27, 40 and 104 at 144 × 256. All five poses produced distinct RGBA hashes. The repeated frame matched. The real preview command proposes a bounded edit and compares two frames. Source, models and voice remain unchanged. An out-of-range smile is declined. Both soundtracks matched their ingested 240,000 stereo PCM16 pairs exactly.

To recreate the pictures, run this from the checkout after building `../mira`. Allow several minutes and about 2 GiB of free memory for the checks. These are development renders on CPU.

```sh
node --input-type=module <<'JS'
import { writeFileSync } from 'node:fs';
import { openProject } from './src/api.mjs';
const film = openProject('../mira').film('Mira');
for (const [frame, name] of [[14, 'open'], [27, 'contact'], [104, 'smile']]) {
  writeFileSync(name + '.png', film.framePng(frame, 432, 768, { spatial: 2 }), { flag: 'wx' });
}
JS
```
