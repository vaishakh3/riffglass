# The fixed inventory reference

**The literal planner delivered 3 of 3 familiar models and 0 of 8 held-out simple prompts.** It stopped before scene construction on every new prompt. It made **zero model calls**. This is a deterministic baseline for evaluating future model assistance.

| Run | Scheduled | Attempted | First pass | Final pass |
| --- | ---: | ---: | ---: | ---: |
| [Development](pilot.json) | 3 | 3 | 3 | 3 |
| [Held-out simple](holdout.json) · primary | 4 | 4 | 0 | 0 |
| Held-out simple · alternate wording | 4 | 4 | 0 | 0 |
| Held-out paint revisions | 2 | 0 | — | — |
| Held-out open briefs · technical delivery | 2 | 2 | 0 | 0 |

The [registered protocol](https://github.com/vaishakh3/riffglass/blob/96eb152ee1257913542ef200b6f427f44bb42815/docs/release/agent-proof/README.md#fixed-inventory-protocol) gives this reference one attempt at seed 17. The [reader](https://github.com/vaishakh3/riffglass/blob/96eb152ee1257913542ef200b6f427f44bb42815/src/brief.mjs) looks for shapes, counts, swatches and layout clues in English. The [reference](https://github.com/vaishakh3/riffglass/blob/96eb152ee1257913542ef200b6f427f44bb42815/benchmarks/authoring/grounded.mjs) takes the suggested layout unchanged. If the reader cannot produce a plan, the attempt ends. The separate model arms have their own fallback.

## Why the new briefs stopped

Each design appeared twice. All four failed in **both** phrasings. The table shows the first diagnostic for each prompt.

| Design | Primary | Alternate |
| --- | --- | --- |
| Candy pickup | h1a · count | h1b · count |
| Scanner | h2a · count | h2b · swatch |
| Rhythm pad | h3a · swatch | h3b · swatch |
| Satellite | h4a · swatch | h4b · count |

The planner stopped while reading the inventory. A post-run replay of the frozen reader located the four count and four color errors on later mentions of existing shapes. For example, “Both spheres” describes pieces already introduced. The reader asks for a new count. “The middle cylinder” triggers a request for another swatch. The next step is to distinguish declarations from references, then test the change on independently prepared new briefs. Keep this set for regression checks.

Both edits were blocked because their parents h2a and h3a failed. No edit ran, so paint accuracy, geometry, finish and shot drift are unmeasured. The two open prompts supplied no inventory the reader could extract. They produced no scenes for visual review. No held-out attempt reached the geometry checker or renderer.

## The three development deliveries

![Five views each of a teal float with a red cap, a yellow bench and an orange sign on a dark blue background](views.png)

Columns show the original checker images at frames 0, 12, 24, 36 and 46. All 15 PNGs matched the recorded SHA-256 values before assembly. These are source frames, before video compression.

| Task and source | Parts | Triangles | Files | First scene | Total elapsed | Checker CPU |
| --- | ---: | ---: | --- | ---: | ---: | ---: |
| [Harbor float](buoy.rg) | 4 | 732 | [GLB](buoy.glb) · [MP4](buoy.mp4) | 1,391 ms | 7,537 ms | 5,294 ms |
| [Workshop bench](stool.rg) | 3 | 36 | [GLB](stool.glb) · [MP4](stool.mp4) | 822 ms | 7,644 ms | 4,838 ms |
| [Wayfinding sign](signal.rg) | 3 | 36 | [GLB](signal.glb) · [MP4](signal.mp4) | 686 ms | 5,400 ms | 3,309 ms |

In an unblinded inspection, the float’s ivory tab disappears behind the body at frame 12. The bench legs separate clearly in front view and overlap end-on. The offset signboard makes the turn visible, though the dark base has little contrast against the backdrop.

The [development checker](https://github.com/vaishakh3/riffglass/blob/96eb152ee1257913542ef200b6f427f44bb42815/benchmarks/authoring/judge.mjs) sampled the turn at five points, validated and reloaded each GLB, then encoded and compared each film with its render. All three GLBs had zero validator errors and warnings. FFprobe confirmed 48 frames of H.264 at 320 × 180 and 24 fps per film, with two seconds of stereo AAC at 48 kHz. All 96,000 audio samples per channel were compared per film. The checks measure technical delivery. There is no artistic score.

## Scope and provenance

The development examples informed the planner. The test author and planner developer discussed coverage in a shared checkout and kept the held-out data separate until the Git freeze. There was no external blinding or independent replication. Both runs recorded zero input tokens, output tokens, model calls and repairs. They used no live vision or human edits. Model pricing and cache counts do not apply. This test has no Three.js arm.

| Snapshot | Git revision | Git tree |
| --- | --- | --- |
| [Holdout contract](../holdout/) | [`4c2d2653c45eec927f6ee147ae2144515f470c6c`](https://github.com/vaishakh3/riffglass/commit/4c2d2653c45eec927f6ee147ae2144515f470c6c) | `0062543c1761475597380bcc253f500aa85c447e` |
| Planner and runner | [`96eb152ee1257913542ef200b6f427f44bb42815`](https://github.com/vaishakh3/riffglass/commit/96eb152ee1257913542ef200b6f427f44bb42815) | `639dfa450071670340ecf0bfef657bd4d6c1a1ef` |

All nine [manifest](../holdout/SHA256SUMS) entries matched both frozen trees. The runner used a Git archive of the planner revision with a symlink to the existing pinned `node_modules` because the workspace was read-only. The reports retain the lockfile digest, versions, file hashes, timing breakdown and all attempts.

These runs used Node 24.22.3, FFmpeg and FFprobe 7.1.5, one software render worker and one CPU affinity slot on a shared Linux host. Other jobs shared the CPU quota. First scene includes checker startup. Total elapsed includes delivery and verification. Checker CPU covers the Node worker only. The development run took 20.594 s and the held-out run took 23 ms. The latter did no rendering.

## Verify or reproduce

From a checkout containing this report, inspect the public results and verify the saved examples with FFprobe.

```sh
d=docs/release/agent-proof/fixed
node benchmarks/authoring/study-summary.mjs "$d/pilot.json" "$d/holdout.json"
RIFFGLASS_MEDIA_TEST=1 node --test test/fixed-reference.test.mjs
```

The original run directories passed the [summary checker](https://github.com/vaishakh3/riffglass/blob/96eb152ee1257913542ef200b6f427f44bb42815/benchmarks/authoring/study-summary.mjs) with `--verify`. Public files omit the intermediate journals and frame cache. To regenerate those, use a fresh checkout of the planner revision with Node 24, FFmpeg 7 with libx264, and FFprobe. No model files are needed.

```sh
npm ci --ignore-scripts
sha256sum -c docs/release/agent-proof/holdout/SHA256SUMS
export OUT="$(mktemp -d)"
node --input-type=module - <<'JS'
import { runStudy } from './benchmarks/authoring/run-study.mjs';
import { grounded } from './benchmarks/authoring/grounded.mjs';
for (const suite of ['pilot', 'holdout']) {
  await runStudy(grounded, { suite, reference: true, seeds: [17], out: process.env.OUT + '/' + suite });
}
JS
node benchmarks/authoring/study-summary.mjs --verify "$OUT/pilot/results.json" "$OUT/holdout/results.json"
```
