# Did each edit look right?

**Qwen 7B changed the finish but missed the plum bottle.** On request 5, both reviewers saw the new colored edge reflections and the green body. They gave partial credit. The [original scoring protocol](../README.md#fixed-protocol) gave full credit for selecting the correct finish control. The missed color carried over from request 2.

| Before request 5 · Qwen 7B | After · Qwen 7B | After · scripted reference |
| --- | --- | --- |
| ![Green bottle with broad highlights before the finish change](state-09.png) | ![Green bottle with new pink and blue reflections](state-10.png) | ![Plum bottle with the requested interference finish](state-05.png) |

## What the reviewers saw

Each cell links to the frame after the request. Read down a column from the [starting frame](state-00.png) to trace that branch. The two reviewers agreed on all 24 fulfillment ratings and all 24 judgments of unrelated visible changes.

| [Request](../requests.json) | Exact lookup | Scripted reference | Qwen 1.5B | Qwen 7B |
| --- | --- | --- | --- | --- |
| 1 · Rename bottle and title | [Yes](state-01.png) | [Yes](state-01.png) | [No](state-00.png) | [Yes](state-01.png) |
| 2 · Plum lacquer | [Yes](state-02.png) | [Yes](state-02.png) | [No · wall changed](state-06.png) | [No](state-01.png) |
| 3 · Eclipse and beads | [Yes](state-03.png) | [Yes](state-03.png) | [No](state-06.png) | [Yes](state-08.png) |
| 4 · Bell silhouette | [No](state-03.png) | [Yes](state-04.png) | [Yes](state-07.png) | [Yes](state-09.png) |
| 5 · Interference on plum | [No](state-03.png) | [Yes](state-05.png) | [No](state-07.png) | [Partial](state-10.png) |
| 6 · Ten seconds if allowed | [Unobservable](state-03.png) | [Unobservable](state-05.png) | [Unobservable](state-07.png) | [Unobservable](state-10.png) |
| **Yes on the five visible requests** | **3/5** | **5/5** | **1/5** | **3/5** |

The only visible change outside a request was Qwen 1.5B turning the wall plum. The lacquer stayed green. The table counts only **Yes**. It retains every unchanged pair, including the ten cases below from the [decision log](../comparison.json).

- Lookup had no mapping for requests 4–6. A missing rule earns no abstention credit.
- The reference explicitly abstained on 6. Qwen 1.5B abstained on 3 and 6. Qwen 7B abstained on 2 and 6.
- Qwen 1.5B repeated the existing aspect ratio on 1 and the existing enamel color on 5.

## Scope and evidence

This follow-up leaves the [original scores](../results.md) unchanged. Two agents from the same model family worked separately with fresh contexts. Neither was a human reviewer. Each saw 24 randomly ordered 1280×360 pairs, the corresponding requests and [instructions](instructions.md). Random IDs hid the branch and model names. The left half showed the previous state and the right half showed the resulting state, both at frame 92. The 24 decisions share 11 scene states and only 17 distinct image pairs. Agreement here cannot establish a general model ranking.

The reviewers scored only visible conditions. A still cannot verify duration, motion, audio, the exact color value under lighting or the permitted runtime. The [strict replay](replay.json) matched all 11 source hashes and engine fingerprints at revision `9838b458d0a77a36a5031c37383f32d30235ff77`. The four states with [earlier render checksums](../../steps.json) also matched those PNGs byte for byte.

| Packet | Original ratings and notes | Order, scene indices and pair SHA-256 |
| --- | --- | --- |
| Lilac | [Votes](lilac-votes.json) | [Key](lilac-key.json) |
| Saffron | [Votes](saffron-votes.json) | [Key](saffron-key.json) |

## Rebuild the saved pairs

Run from the repository root with Node 22 or newer. The [verifier](../../../../../../benchmarks/campaign-direct-review.mjs) uses the saved frames and requires no browser or model. Choose a new directory for the packets.

```sh
node --test test/campaign-direct-review.test.mjs
node benchmarks/campaign-direct-review.mjs --pairs review-packets > review-summary.json
```

Open either packet’s `requests.json` and view its named PNGs at native resolution. The summary reports both sets of ratings, any disagreements, and the number of exact PNG matches. The [audit manifest](audit.json) pins the evidence, request order and decoded RGBA bytes. The verifier checks each pair against the original pixels even if a different compression library changes the PNG bytes. To require 48 exact PNG matches, add `--strict`. The original rebuild matched all 48 under Node 24.22.3.

To render again, follow the [archived-engine instructions](../results.md#reproduce). Run the replay in a fresh directory with `--strict --chrome "$RIFFGLASS_CHROME"` and `RIFFGLASS_GPU=mesa`. Match the renderer in [replay.json](replay.json) and compare the new `replay.json` and `state-*.png` against this directory.
