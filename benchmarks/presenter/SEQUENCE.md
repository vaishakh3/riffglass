# Cut from a talking presenter to a product

The benchmark makes a 15-second vertical film from two five-second presenter projects and numbered product pictures. It uses 24 fps, 48 kHz stereo and hard cuts. The sequence is a local JSON plan consumed by the Python assembler and the browser module. No change to Riffglass syntax is required.

| Displayed frames | Default picture | Narration samples per channel |
| --- | --- | --- |
| 0–119 | Hook | Hook audio, 0–239999 |
| 120–239 | Product | Silence, 240000–479999 |
| 240–359 | Close | Closing audio, 480000–719999 |

The endpoint at 15 seconds is exclusive. Picture cuts may move while the audio and captions keep their original sample positions. Product audio is never mixed. The benchmark does not synthesize a score, ambience or effects.

## Prepare the edit

Run from the repository root. Use new output paths. These lines fit the five-second stock voice slots. Supplied voices need their own five-second alignments.

```sh
p=benchmarks/presenter
python3 -B "$p/speech.py" hook-speech --line 'Watch the light move across the glass.'
python3 -B "$p/speech.py" close-speech --line 'That little detail makes all the difference.'
python3 -B "$p/build.py" hook --performer ines --camera phone --handheld --refocus \
  --delivery casual --attitude curious --speech hook-speech
python3 -B "$p/build.py" close --performer ines --camera phone --handheld --refocus \
  --delivery casual --attitude warm --speech close-speech
python3 -B "$p/sequence.py" hook close fixed.json
```

Use the same presenter and wardrobe in both projects. The resolver compares the performer, portrait metadata and six meshes. Eye calibration can differ between phone and studio. It expects the single narrated shot emitted by the presenter tools, with the optional phone path and subtitle cues. It verifies the generated project's timeline, aligned transcript, media object and GLB hashes. Projects with a Cycles guide archive retain the same take seal as `cycles/take.mjs`. Paths are supplied on the command line, never loaded from the receipt.

To cut early, pass `--glass` or save the following as `cut.json` and pass `--edit cut.json` instead.

```json
{
  "id": "show-glass",
  "kind": "visualCut",
  "from": "hook",
  "to": "detail",
  "anchor": { "word": "glass", "occurrence": 1, "edge": "start" },
  "offsetSamples": -3840
}
```

Occurrences are one-based, matched case-insensitively. Choose `start` or `end`. Each output frame spans exactly 2,000 samples. The resolver rounds the requested cut to the nearest frame, with half-frame ties going to the later frame. Signed error equals actual minus requested, in samples.

For example, a word starting at sample 144000 gives a request at 140160, displayed at frame 70 or sample 140000. The error is −160 samples. This example requires 170 product frames. The stock voice may put the word much earlier. Read the actual receipt or the shortage error before generating footage.

```sh
python3 -B "$p/sequence.py" hook close lead.json --glass --detail-frames 199
```

The number above is an example supply, not a playback rate. A cut at frame 41 needs 199 product pictures. If only 120 are available the resolver reports a 79-frame shortage. The [Solstice campaign](../../docs/solstice-campaign.md) has a 7.5-second maximum in its standard brief. A longer insert needs a longer authored shot or an additional view. There is no silent freeze, loop or time stretch.

## Preview by frame and sample

Serve the JSON and module under the same origin as the preview. The module does no file or network access. Give it the parsed receipt and use the same shot IDs and zero-based local frames as the final encoder.

```js
import { sequence } from './web/sequence.mjs';

const edit = sequence(await (await fetch('./lead.json')).json());
const state = edit.frameAt(73);
const { shot, localFrame, cameraCue, gestureCue, target, speaker } = state;
const caption = edit.captionAt(146135)?.text ?? '';
```

`frameAt` returns the caption at that frame's starting sample. `captionAt` handles arbitrary audio samples in half-open intervals. Set DOM caption text with `textContent`. The speaker field identifies the active narration lane even during pauses. The camera and gesture IDs identify existing shot tracks. The target denotes the intended lens, display or glanced-at point. Product frames carry no gesture or eye target.

Captions are grouped from aligned words. Reword them without shifting timing by saving a cue-ID map, for example `{"hook.caption.1":"Watch the light"}`, and passing `--captions words.json`. The JSON preserves exact sample intervals. WebVTT uses the nearest millisecond that preserves which 24 fps frame starts lie within each caption. A caption must reach at least one frame start. Optional burned text starts on the first displayed frame in the sample interval.

## Native PNGs

The SDK can render both presenters and the [Néroli insert](insert/README.md). Use self-contained projects in separate folders and a new output directory for each shot. The default is 1080×1920, spatial 1. Spatial 2 evaluates a 2160×3840 grid at that size.

```sh
node "$p/insert/create.mjs" neroli
node "$p/insert/check.mjs" neroli
mkdir png
render_frames() {
  node --expose-gc --max-old-space-size=2000 "$p/native-frames.mjs" "$@"
}
render_frames hook png/hook --probe 119,0
render_frames close png/close --probe 119,0
render_frames neroli png/detail --target Insert --spatial 2 --range 0:120
render_frames neroli png/detail --target Insert --spatial 2 --resume --probe 198,0
render_frames neroli png/detail --target Insert --spatial 2 --verify
```

Ranges are half-open. Omit the range to process the entire film. To preview, set the same smaller `--size 270x480` on all three shots. Resume checks the requested pictures and fills any gaps. Verify checks their receipts without writing files. Probes redraw the specified frames in order and compare PNG bytes. The final JSON separates newly rendered frames from reused files and lists the probes. Timings include setup and probes. Per-frame rows go to standard error.

Keep logs and output outside the generated project. The recipe binds the whole project directory, the SDK source tree, package metadata and lock, driver, platform, Node, zlib, estimate fingerprint, target and sampling settings. Changes require a fresh output folder. Receipts in `.native` precede publication of complete numbered PNGs. Keep `native.json` and the ledger beside the images.

## Assemble and verify

Supply separate directories of zero-based consecutive numeric PNG files, such as `0000.png`. By default, use exactly 120 pictures per presenter and enough product pictures for the resolved edit. All images must share one size. Supply 8-bit RGB or opaque RGBA. Pillow checks selected pictures for transparency and repeated RGB pixels before encoding. Delivery requires 1080×1920. Use `--review` for smaller even 9:16 sizes such as 162×288, 216×384 or 540×960.

```sh
python3 -B "$p/assemble.py" hook close png/hook png/detail png/close film \
  --renderer 'cycles-4.3.2' --burn
python3 -B "$p/sequence_check.py" film hook close
```

Pass the same edit options to the assembler that you used for planning. It resolves again from actual media coverage, binds the insert hash and publishes a new directory only after its checks pass. If a presenter directory contains Cycles receipts, the take, recipe and every PNG must agree. For native directories the assembler checks the recipe and each supplied picture receipt. It also matches native presenter projects and take seals. The product recipe records the originating project digest. Run `--verify` with that project to check it independently. Use `--detail-frames 120` to assemble only the fixed-cut prefix of a longer insert while later frames are pending. A plain PNG directory has no independent binding to a presenter. Confirm its origin before assembly.

### Render only the part before the cut

For an early cut, add `--trim-hook` together with `--glass` or `--edit`. The assembler resolves the word against the final hook alignment and requires every picture from zero up to the cut, exclusive. At frame 70 this means hook pictures 0–69, 170 product pictures and all 120 closing pictures. It ignores any hook pictures after that interval, including frames produced out of order. A missing picture inside the interval still fails. The original hook project, 120-frame clock, full audio and captions stay intact.

```sh
python3 -B "$p/assemble.py" hook close png/hook png/detail png/close early \
  --glass --trim-hook --renderer 'cycles-4.3.2' --burn
python3 -B "$p/sequence_check.py" early hook close
```

`presenter.delivery/2` records this choice in `trimHook`. When a Cycles ledger is present, the assembler saves the exact render recipe beside the movie. The verifier rechecks it against the project, re-resolves the cut and checks the number of hook images. It can still check complete `presenter.delivery/1` films using the recorded digest alone.

### Finish on the product while the presenter speaks

Use [the separate 63-frame shot](insert/README.md#close-on-the-fluted-cap) to end on a readable label. The cut is independent of the first product insert. `--difference` requests the start of the first “difference” in the closing line minus 3,840 samples. Alternatively, pass `--end-edit JSON` with the same visualCut fields as the first edit, `"from":"close"`, `"to":"card"` and a distinct cue ID. The delivery uses only the selected prefix of the closing presenter. Both voices keep their full five seconds.

```sh
python3 -B "$p/sequence.py" hook close final.json --glass --detail-frames 199 \
  --difference --end-frames 63
python3 -B "$p/assemble.py" hook close png/hook png/detail png/close final \
  --glass --trim-hook --difference --end-png png/card --burn \
  --renderer 'cycles-4.3.2 + native'
python3 -B "$p/sequence_check.py" final hook close
```

Check your own alignment first. With the paced Mara readings, “glass” starts at sample 102895. The first cut is frame 50, so the insert uses 190 frames. “Difference” starts at global sample 597389. The requested cut at 593549 falls on frame 297 after rounding, 451 samples later. Frames 240–296 show 57 presenter pictures. Frames 297–359 use all 63 product pictures. A later cut at 310 would use only card frames 13–62. The last picture always comes from the end of the card. An insufficient number of frames fails before encoding.

A closing edit emits `presenter.sequence/2` with `endEdit`, `endSha256` and a fourth picture span. Its `sourceStartFrame` records any skipped prefix. `localFrame` includes that offset. `card.camera` controls the picture while `speaker` stays `close`. The verifier rechecks `presenter.delivery/3` against both projects, both product hashes and the complete card receipt if present. Plans without a closing edit retain the original schema. Timing-only plans need both `--detail-sha256` and `--end-sha256` to bind the picture cache.

### Delivery files

The output includes `sequence.mp4`, `narration.wav`, `captions.vtt`, `sequence.json`, `delivery.json`, `input.sha256` and `check.json`. With `--burn`, it also includes `captions.ass` and requires FFmpeg with libass and DejaVu Sans. The movie uses H.264 BT.709 and AAC-LC stereo. The verifier checks every video timestamp, frame count, selected input hashes, duplicate decoded pictures, sustained freezes, the exact PCM master, AAC priming, decoded padding, both waveform offsets and the silent interval. These checks do not grade performance, product legibility or lighting.

The plan records source, geometry, performance and alignment hashes. Separate keys cover source layers, planned picture order, narration and captions. For a particular encode, also compare the actual selected PNG hashes, dimensions, burn setting, encoder settings, and if burned the caption hash. Integrators can reuse unaffected renders. A timing-only plan without `--detail-sha256` has no final picture cache key. The simple assembler always encodes a new delivery.

## Tests

```sh
(cd benchmarks/presenter && python3 -B -m unittest test_sequence test_assemble)
node --test benchmarks/presenter/web/sequence.test.mjs benchmarks/presenter/native-frames.test.mjs
(cd benchmarks/presenter && RIFFGLASS_MEDIA_TEST=1 python3 -B -m unittest test_assemble)
```

The media test encodes a synthetic 162×288 sequence. The parity test compares all 360 frame records in shuffled order across Python and JavaScript. Both are independent of Blender and browser rendering.
