# One portrait, two performances

[**Watch both lines in Cycles · 4.25 s**](https://raw.githubusercontent.com/vaishakh3/riffglass/main/docs/benchmarks/portrait/mara-cycles.mp4) · [Software take A](https://raw.githubusercontent.com/vaishakh3/riffglass/main/docs/benchmarks/portrait/mara-a.mp4) · [Software take B](https://raw.githubusercontent.com/vaishakh3/riffglass/main/docs/benchmarks/portrait/mara-b.mp4) · [Build both](../../../benchmarks/presenter/PAIR.md) · [Measurements](measurements.json)

Mara starts with [one generated still and a hand trace](../../../benchmarks/presenter/portrait/fixtures/mara/). A perspective fit shapes an adult head, then a visibility pass projects skin detail. Riffglass builds the eyes, teeth, tongue, groom and clothing as separate geometry. Change [one line of dialogue](../../../benchmarks/presenter/lines/mara-a.rg) and the fit stays put.

| Full blink · A5 | Closed M · A10 | Open vowel · A21 | Wide vowel · B24 |
| --- | --- | --- | --- |
| ![Lids meet during the first blink](mara-a05.png) | ![Lips touching at the start of Maybe](mara-a10.png) | ![Teeth and tongue during Bob](mara-a21.png) | ![A different lip shape during the second line](mara-b24.png) |

The **Cycles cut** shows “Maybe Bob prefers blue” and “We were really
early” in the same room. These are four original 720 × 1280 frames from
the two takes. Each pixel uses 15 paths over three shutter samples.
The edit takes frames 0–50 of each reading and cuts at frame 51. It keeps
every spoken sound and trims the silent tails. A synthetic voice and an
abrupt return to the starting pose make the cut easy to hear and see.

The [delivery check](mara-cycles.json) found 102 displayed pictures at
24 fps, 204,000 presented stereo sample frames at 48 kHz and zero measured
audio delay on each side of the edit. It compared the recorded identity and
neutral geometry digests and verified the hair guides and six model files
before encoding. The `performer` field names the underlying Mira rig.
[Reproduce the cut](../../../benchmarks/presenter/PAIR.md#cut-a-short-cycles-sample).

The two five-second **software previews** use 432 × 768 and a plain set.
Compare [the same instant in the software renderer](mara-a21-native.png).
The shadows are harder and the hair is visibly coarser.

### Frame 21 at the window

| Plain room · software | Window seat · software | Window seat · WebGL2 |
| --- | --- | --- |
| ![Original plain set](mara-a21-native.png) | ![Mara with fixed daylight and a chair](mara-a21-window.png) | ![Chrome WebGL2 capture at the same instant](mara-a21-webgl.png) |

All three frames show “Bob” at 0.875 s. The two window views use one take
with `--native-room --native-shade` and the same 432 × 768 output size.
The new set adds 6,122 triangles. The camera moves through 120 distinct
views while the set stays still. Its daylight and leaf shadows are baked.
The soft shadow helps separate the nose from the cheek, but the hairline
still has a hard edge and individual brow hairs break into dots.

The software renderer used `--spatial 2`. Chrome 159 used SwiftShader
with four antialiasing samples. Each WebGL capture drew 128,812 triangles
in 22 calls. Seeking 21 → 5 → 10 → 21 reproduced every RGBA byte at
frame 21 on this machine. The two renderers differ at the eyelashes,
brows and collar. [Rebuild the set](../../../benchmarks/presenter/PORTRAIT.md#apartment-preview)
or [read the browser frames](../../../benchmarks/presenter/web/OFFLINE.md).

## What the fit recovered

| Original fictional adult | −15° | Fitted camera | +15° |
| --- | --- | --- | --- |
| ![Mara reference](../../../benchmarks/presenter/portrait/fixtures/mara/mara.png) | ![Mara at minus fifteen](mara-left15.png) | ![Mara front](mara-front.png) | ![Mara at plus fifteen](mara-right15.png) |
| ![Nari reference](../../../benchmarks/presenter/portrait/fixtures/nari/nari.png) | ![Nari at minus fifteen](nari-left15.png) | ![Nari front](nari-front.png) | ![Nari at plus fifteen](nari-right15.png) |
| ![Simone reference](../../../benchmarks/presenter/portrait/fixtures/simone/simone.png) | ![Simone at minus fifteen](simone-left15.png) | ![Simone front](simone-front.png) | ![Simone at plus fifteen](simone-right15.png) |

Each row uses the same identity and frontal light across all three Cycles views. Only the first column is a source image. The near-frontal fit uses 22 points. Seven other points measure geometry error. We divide their mean distance in pixels by the observed pupil spacing. Lower is better. The outline column uses separate contour samples.

| Actor | Camera alone | Fitted | Fitted error | Outline MAE | Observed skin atlas |
| --- | ---: | ---: | ---: | ---: | ---: |
| [Mara](../../../benchmarks/presenter/portrait/fixtures/mara/) | 4.28% | 2.56% | 6.95 px | 3.56 px | 31.76% |
| [Nari](../../../benchmarks/presenter/portrait/fixtures/nari/) | 6.20% | 2.92% | 7.28 px | 2.59 px | 36.34% |
| [Simone](../../../benchmarks/presenter/portrait/fixtures/simone/) | 3.34% | 2.41% | 7.32 px | 3.42 px | 29.27% |

The [coverage map](mara-coverage.png) marks 296,360 of Mara's 933,127 mapped texels as directly observed in white. Grey marks uncertainty. Black includes procedural fill and unused space. The eyes and mouth interior remain free to move. A single image leaves depth, hidden anatomy and reflectance uncertain. All three portraits influenced development. There are no independent side-view photos or viewer scores here.

[![Bare head surfaces before and after fitting across nine angles](mara-clay-overview.png)](mara-clay-overview.png)

[Move the key light across the bare mesh](mara-clay-relight.png). These views isolate the head surface before assembly. The open eye sockets and neck edge show where the other parts attach.

## What changed when the script changed

The measurements below cover both full five-second readings. Frame 54 of
A falls outside the shorter Cycles cut.

| Check on Mara | A | B |
| --- | --- | --- |
| Typed script | [Maybe Bob prefers blue.](../../../benchmarks/presenter/lines/mara-a.rg) | [We were really early.](../../../benchmarks/presenter/lines/mara-b.rg) |
| Aligned word interval | 0.400–1.857 s | 0.400–1.386 s |
| M, B and P phones / fully sealed frames | 6 / 9 | 0 / 0 |
| Full blink frames | 5, 54 | 5, 43 |
| Peak vowel gap | 12.56 mm | 6.99 mm |
| Maximum ordinary gaze error | 1.084° | 1.081° |
| PCM versus decoded audio delay | 0 samples | 0 samples |
| Check the flagged motion | [A19 and A22](mara-a-review.jpg) | [B11](mara-b-review.jpg) |

Frame numbers start at zero. A's shortest measured contact overlaps a bilabial by 18.62 ms. Its F roll uses frames 28–30. In the decoded previews, the motion detector flagged local brightness reversals as the teeth emerged during rapid vowel changes. Inspect the surrounding frames. The teeth remain visible across several frames. The fast delivery and long silent tails are noticeable.

- The two scripts produced different audio, mouth curves and take hashes. All six GLBs, the groom guides, the fitted neutral and the assembled rest geometry matched within each identity. Mara uses 122,690 triangles across the six models. The face has eight named shapes. Separate geometry carries the gaze and tongue movements.
- The [paired validator](../../../benchmarks/presenter/validate_portrait.py) sampled 62 poses per actor counting repeats, reversed order and shuffled seeks. Returning to frame zero reproduced the pose. Across the sampled positions the largest per-axis SDK difference was 0.00003154 mm. This tests numerical agreement between evaluators.
- Both software previews contain 120 displayed frames at 24 fps. The audio comparison covers 240,000 samples per channel at 48 kHz. Decoding AAC produced 640 extra samples of padding per channel. Zero audio lag measures the transport of the waveform. Lip sync also depends on the speech timings and geometry.
- Flite SLT synthesized the speech. The [native fitter](../../../benchmarks/presenter/PORTRAIT.md) uses explicit geometry, image processing and numerical optimization on a [MakeHuman-derived template](../../../benchmarks/presenter/source/). Cycles used Open Image Denoise 2.5.1, a learned filter. The choreography, camera and speech tracks are evaluated from code. There is no video generation model.

## Try it

Follow the [setup and player guide](../../../benchmarks/presenter/PAIR.md). Run from the checkout root with Node 22+, Python, the locked dependencies, Flite, FFmpeg and FFprobe. Use a fresh output directory outside the repo for the site.

```sh
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1
p=benchmarks/presenter
python3 -B "$p/pair.py" ../mara --render native --site ../watch-mara
python3 -m http.server --directory ../watch-mara --bind 127.0.0.1 8071
```

Open [the local player](http://127.0.0.1:8071). Switch lines, step through the closures and open live 3D to adjust the smile. For a different fit, choose `--fixture nari` or `--fixture simone`. To inspect the offline look with Blender 4.3.2 and a local OIDN binary, run the following after stopping the server.

```sh
python3 -B "$p/pair.py" ../mara --render cycles --frames 5 10 21 24 --oidn ../oidn/bin/oidnDenoise
```

Add `--views` for the full pose, camera and lighting sweep. Use `--portrait IMAGE LANDMARKS` with a new [annotation](../../../benchmarks/presenter/PORTRAIT.md#prepare-another-portrait). The [measurement file](measurements.json) records the original source and renderer revisions, model and media hashes, per-take probes and costs. The pair command wraps these steps in a reusable cache. Renderer changes can alter the result.

### Cost of one measured run

These were separate commands on shared Linux x86-64, AMD EPYC 7763 with a four-CPU quota. The two software rendering jobs overlapped. Each started with zero cached frames. The table reports process wall time, user plus system CPU, and peak child RSS. The reading step includes speech and project creation without player packaging.

| Step | Wall seconds | CPU seconds | Peak KiB |
| --- | ---: | ---: | ---: |
| Fit, bake, maps and review | 25.86 | 25.55 | 323,940 |
| Read A | 15.19 | 15.10 | 712,692 |
| Read B | 19.90 | 15.88 | 731,120 |
| Software film A | 1,412.40 | 1,153.26 | 1,607,560 |
| Software film B | 1,464.69 | 1,200.54 | 1,604,352 |

## What still breaks the illusion

1. The lower eyelid has a dark, uneven ridge. The irises look flat under the front key, especially on Nari. Compare wet edges and glints during a blink under a moving light.
2. The mouth opens quickly and exposes a very regular row of teeth. Review contact through the middle of “Bob” and the tongue behind the incisors. [Compare the short vowels](mara-short-vowels.png) and [Nari's lip fit](nari-lip-study.md).
3. The neck is paler than the face on Mara. The hairline looks solid in the software film. The neutral fit also changes the ear outline and cheek width compared with the reference.
4. The synthetic voice leaves long pauses in both clips. The next perceptual check needs a matched [aligned recording](../../../benchmarks/presenter/NARRATION.md) and a [blinded review](../../../benchmarks/presenter/panel/LIKENESS.md) with separate questions about resemblance, human appearance and motion.

These are controlled development examples. They demonstrate reuse and timing. Photorealism remains an open [research goal](../../../benchmarks/presenter/REALISM.md).
