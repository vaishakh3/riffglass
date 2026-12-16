# Keep the pieces at their original sizes

“Move the cherry to the right side of the cake.” The stem needs to follow. An unchanged `fitSize` would make the cake wider to compensate for the lost height. With [`keepPartSizes: true`](../../../javascript-api.md#keep-part-sizes), the new height is 146 mm, down from 210 mm. The plate, cake, icing, tier, foot and plaque stay fixed.

| Before | After |
| --- | --- |
| ![Cherry and stem on top of a pink tier](gateau-before.png) | ![The same cherry and stem on the cake’s right](gateau-after.png) |

## How many moves survived a save?

All sets used the [same criteria](../../../../benchmarks/authoring/placement/rigid.md) for a save. The two familiar sets informed development, including the English wording. For the fresh set the implementation and checks were committed before the implementer read the [models and instructions](../../../../benchmarks/authoring/placement/fresh/).

| Input | Default eligible | Verified with size option | Exact English relations | Required refusals |
| --- | ---: | ---: | ---: | ---: |
| [Train and dispenser](rigid-development.json) | 7/14 | 13/14 | 14/14 | 10/10 |
| [Lamp, camera and panel](rigid-development.json) | 7/21 | 17/21 | 21/21 | 15/15 |
| [Finch, width](rigid-checked.json) | 2/7 | 7/7 | 7/7 | 5/5 |
| [Gateau, height](rigid-checked.json) | 2/7 | 7/7 | 7/7 | 5/5 |
| [Skate, depth](rigid-checked.json) | 2/7 | 7/7 | 6/7 | 5/5 |

**The first fresh run failed.** The SDK returned all 21 expected typed proposals, including six already eligible by default. [The original checker](rigid-first.json) assumed that all seven or eight touches appeared in the inspection summary. The summary shows at most twelve pairs, with gaps sorted first. The check stopped all 21 saves. The [correction](https://github.com/vaishakh3/riffglass/commit/69ada11f806077c595daa371aff328e7c5d594eb) compares the complete measurement to the summary, then checks every pair separately in each mesh. No product code, prompts or thresholds changed for this rerun.

[The corrected run](rigid-checked.json) saved **21/21** typed moves, gained 15, lost none and rejected all 21 attempts to save twice. Every manual geometry prediction matched. English reproduced 20 proposals exactly. “Bring the rim down to the front of the toe” was unresolved, with no proposed edit. All 15 negative cases were refused. No English input caused a write. These are scripted checks, with one writer on three new models and no model inference.

## What the checks established

- On the fresh set the checker examined 644 pairs before and after the moves. Five moves carried at least one follower. All 36 previews left the project files unchanged. The SDK and MCP service agreed on every proposed edit and refusal. A save used only the typed action regenerated from the current input.
- The saved editable GLBs passed the Khronos validator without errors or warnings. Three.js reloaded 65,520 indexed triangle corners across the 21 comparisons. Maximum position error against the requested translations was below 0.015 µm. All 84 model views and 84 movie frames were checked. 82 views and 77 frames changed. Occlusion can hide a move in a particular view.
- Of the 35 familiar moves, the 30 verified saves preserved all 14 existing successes and added 16. Of the five refusals, three lacked a verified external touch, one added another contact and one had overlap or inconclusive clearance. All 25 negative cases remained refusals. Three.js checked 52,452 corners with error below 0.094 µm. 119 of 120 model views and all 120 film frames changed.
- The experiments measure attachment, size and preservation, without deciding whether a requested arrangement looks natural. The four frames per edit are software PNGs at 256 × 144. They test dependent rendering at selected times. They do not cover an entire movie or an encoded delivery.

## Reproduce

Use Node 24.22.3 and the locked dependencies. Use a fresh folder per run. At [69ada11](https://github.com/vaishakh3/riffglass/tree/69ada11f806077c595daa371aff328e7c5d594eb) the fresh run took 142.77 s including saves, inspection, rendering and validation. A clean replay of the familiar data took 181.43 s and reproduced the original report byte for byte. After [fixing scale boundary rounding](https://github.com/vaishakh3/riffglass/commit/9af7f5a34cca6666d829176dd35d641b20626c9a), both the 36-case and the 60-case replay still matched their reports byte for byte. These were shared Linux CPU runs, unsuitable for estimating interactive latency.

```sh
node benchmarks/authoring/placement/rigid.mjs familiar
node benchmarks/authoring/placement/rigid.mjs new-models --fresh
```

Use the [original development runner](https://github.com/vaishakh3/riffglass/tree/60459967f581bf85af5d34b70a946d2a17e5b264) for the first familiar result. For the first fresh failure, run the second command at [1525b31](https://github.com/vaishakh3/riffglass/tree/1525b31d062f5f72030d7fe5f0f7fcbac0cdf0c7), which includes the frozen inputs and the uncorrected checker. The output directory retains the full report, per-request project, paired PNGs and editable GLBs for successful saves.
