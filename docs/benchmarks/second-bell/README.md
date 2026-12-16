# Second Bell

One four-second trailer, three changes, two editing methods. Each method produced **the same four source revisions and the same 16 review images**. Giving the focused MCP server the requested changes in English used 6,162 text tokens. Reading `main.rg` once and sending the revised file for each preview and save took 43,991. That’s an 86.0% reduction for these scripted edits.

| Requested change | Before | After | Changed pixels at the midpoint |
| --- | --- | --- | ---: |
| Set bridge light to turquoise | ![Amber bridge](english-reviews/0-60.png) | ![Turquoise bridge](english-reviews/1-60.png) | 13,176 |
| Set opening roll to −6 degrees | ![Paddle wheel at three degrees](english-reviews/1-12.png) | ![Paddle wheel after the roll change](english-reviews/2-12.png) | 14,140 |
| Set quay light to apricot | ![Blue light at the quay](english-reviews/2-84.png) | ![Apricot light at the quay](english-reviews/3-84.png) | 9,579 |

Each pair shows the current and next revision at 160 × 90. All nine other midpoint comparisons stayed identical, including [the buoy](english-reviews/3-36.png) after every edit. Across all 96 frame starts, the camera or light changed only in the intended ranges of frames 48–71, 0–23 and 72–95 respectively. The [delivery protocol](../../../benchmarks/second-bell/DELIVERY.md) checks rendered frames separately.

[Run the cut](../../examples/tidelands/#make-a-four-second-cut) · [Original script](../../examples/tidelands/second-bell.rg) · [Frozen comparison](../../../benchmarks/second-bell/README.md) · [Raw report](report.json)

## What changed in the finished film

[Watch the four-second cut](reuse/SecondBell.mp4) · [Comparison](reuse/comparison.json) · [Reproduction protocol](../../../benchmarks/second-bell/REUSE.md)

After the first render, **216 of 288 frames came from a previous revision**. The original engine drew all 288 again. The candidate drew exactly the 72 frames whose pixels changed. This saved 75% of the redraws for these three edits. We did not measure a speedup.

| Revision | Original drew | Candidate drew | Reused from earlier cuts | Actual changed frames |
| --- | ---: | ---: | ---: | --- |
| First cut | 96 | 96 | 0 | — |
| Bridge light | 96 | 24 | 72 | 48–71 |
| Opening roll | 96 | 24 | 72 | 0–23 |
| Quay light | 96 | 24 | 72 | 72–95 |

Frame numbers start at zero and include both ends. Every one of the **384 PNG and decoded RGBA hashes matched** between engines. All four audio tracks matched. We saw zero stale hits, zero skipped changes and no changes outside the intended shots. Each engine reused all 384 frames on unchanged repeats, repaired only frame 84 after deliberate damage, reproduced the last 96 frames from scratch and agreed on a separate 33-frame bridge sequence.

The test used one recorded take and the [original engine](https://github.com/vaishakh3/riffglass/commit/2c3c99d34ff3fd4b0de98b48a0f3048af5b5d18a) with the [same delivery runner](https://github.com/vaishakh3/riffglass/commit/7d713414aca786f0e35fbef53438c2b677c0f121) in both copies. The only engine change was [the shot cache](https://github.com/vaishakh3/riffglass/blob/f780b6e90c6e035781bfbbb7cd7e57192682dbd2/src/shot-cache.mjs). We ran the software renderer on Linux x64 at 320 × 180, 24 fps, one spatial and one temporal sample per frame. The workload was known before designing the change.

Both encodes produced the same MP4 bytes. The H.264 picture compared with the source frames had mean SSIM 0.982863, minimum 0.973799 and overall PSNR 40.25 dB. The AAC comparison covered 192,000 stereo sample pairs with SNR 25.91 dB. The decoder returned 512 extra pairs of padding. This small proxy is lossy.

Recompute the result from the [original script run](report.json), [original delivery](reuse/before.json), [new script run](reuse/authoring.json) and [new delivery](reuse/after.json). The reports contain frame digests. To regenerate the underlying pictures, follow the reproduction protocol.

```sh
d=docs/benchmarks/second-bell
node benchmarks/second-bell/compare.mjs "$d/report.json" "$d/reuse/before.json" \
  "$d/reuse/authoring.json" "$d/reuse/after.json" | cmp - "$d/reuse/comparison.json"
```

## What the count includes

Both scripts knew the brief and target. Each read project metadata, checked the film, used a preview and checked write per edit, checked again and reviewed four frames at each revision. The file client kept its own local text after the first read. The English client used the built-in grammar with controls designed for this short. No language model generated these requests.

| Tool traffic | English tokens | File tokens |
| --- | ---: | ---: |
| Discovery and initial check | 914 | 914 |
| Read source | 0 | 5,516 |
| Three previews | 915 | 17,034 |
| Three saves | 964 | 17,158 |
| Three repeat checks | 936 | 936 |
| Sixteen reviews | 2,433 | 2,433 |
| **Matched workflow** | **6,162** | **43,991** |
| Extra safety probes | 971 | 11,702 |
| Including those probes | 7,133 | 55,693 |

The matched workflow took 27 and 28 calls respectively, with 16,126 and 115,663 UTF-8 bytes of compact JSON. Both sent another 462,898 bytes of PNGs. Counting the same 2,743-token catalog once per client gives 8,905 versus 46,734 text tokens, an 80.9% reduction. Adding the PNG bytes to matched JSON alone reduces the byte saving to 17.2%. Text accounting uses `o200k_base` for tool names, arguments and structured replies. It excludes wire framing, duplicate text, image tokens and accumulated conversations. A patch client sending small diffs could have different costs.

## Verification

The [English log](english.jsonl) and [file log](file.jsonl) record 31 calls apiece including safety probes. Both clients previewed the last change early. Both stale approvals failed after the first two saves (`RG426` and `RG411`). A fresh check and preview let the final edits go through. The English client also requested 90° of opening roll, outside the ±12° range. It received no approval.

The take, browser game and *Evening Service* fingerprints, nine model exports and their named parts stayed fixed. The entire 48 kHz stereo WAV matched at 192,000 sample pairs. The four cue centers fell at pairs 24,000, 72,000, 120,000 and 168,000.

The paired run used Node 24.22.3 on Linux x64 at [2c3c99d](https://github.com/vaishakh3/riffglass/commit/2c3c99d34ff3fd4b0de98b48a0f3048af5b5d18a) with one freshly recorded take. A separate development recording used a different game engine build. The paired run used that revision’s clean engine for both scripts. Reproduce the whole study at that commit with the [original instructions](../../../benchmarks/second-bell/README.md). A change to a shared graphics module can change the fingerprints even when all pictures match.

To audit the published evidence without a fresh game, run from a checkout that includes this page.

```sh
tools=$(mktemp -d)
npm install --prefix "$tools" --ignore-scripts --no-audit --no-fund js-tiktoken@1.0.21
node benchmarks/second-bell/recount.mjs docs/benchmarks/second-bell --tokens "$tools"
```

The [independent verifier](../../../benchmarks/second-bell/recount.mjs) reconstructs source revisions, checks every call and decodes both sets of review pictures. It checks reported game, recording, model and audio digests. Recreating those raw artifacts requires the paired run.
