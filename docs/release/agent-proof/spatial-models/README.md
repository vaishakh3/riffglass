# What helped the two local models place parts?

Both models accepted the same four usable drafts without moving a part. Each gained four deliveries when it could see the draft. **No repair turned a failure into a pass.** In the other four descriptions the parser fell back to the same prompt and grammar in both modes. The larger model completed one of those, a dispenser, on both sides.

[Study design](../README.md#spatial-draft-protocol) · [Briefs and independent checks](../transfer/) · [Offline comparison](../spatial/) · [Machine-readable results](summary.json)

| Qwen2.5 Coder Instruct | What the model saw | Primary | Reworded | Repaints |
| --- | --- | ---: | ---: | ---: |
| [1.5B](1.5b/results.json) | Inventory | 0/4 | 0/4 | Both blocked |
| 1.5B | Draft to review | 2/4 | 2/4 | 0/2, one interrupted |
| [7B](7b/results.json) | Inventory | 1/4 | 0/4 | Both blocked |
| 7B | Draft to review | 3/4 | 2/4 | 2/2 |

The planner prepared the same named inventory for both modes. In review the model could return `[]` to use the proposed arrangement. Both did so for each wording of the lantern and pocket robot. Neither inventory run delivered those parents, so no inventory repaint was attempted. A successful repaint had to alter the right group on its own accepted parent. On the robot the smaller model twice chose the body. The larger one chose the feet.

![Repaint comparison at five points in the turn. The wrong edit colors the robot body coral. The passing edit keeps the purple body and colors both feet.](frames/edits.png)

## Look at every outcome

The images show frames 0, 12, 24, 36 and 46 saved before encoding. Each row gives the last attempt, including failures. The tests check placement and delivery. A pass still leaves room to improve proportions. The accepted lantern looks like a long rod with a small light. The dispenser has a tiny nozzle under a wide block.

| Compare all attempts at the last turn | Example passing files |
| --- | --- |
| [Lantern](frames/t1.png) | [Source](assets/1.5b-t1a-review.rg) · [Geometry](assets/1.5b-t1a-review.glb) · [Film](assets/1.5b-t1a-review.mp4) |
| [Pocket robot](frames/t2.png) | [Source](assets/7b-t2e-review.rg) · [Geometry](assets/7b-t2e-review.glb) · [Repaint](assets/7b-t2e-review.mp4) |
| [Dispenser](frames/t3.png) | [Source](assets/7b-t3a-inventory.rg) · [Geometry](assets/7b-t3a-inventory.glb) · [Film](assets/7b-t3a-inventory.mp4) |
| [Train](frames/t4.png) | Neither model passed either wording. |

Across the twelve passing slots there are seven distinct source and GLB sets and five distinct movies. `deliveries` in [the summary](summary.json) maps each slot to its files. The dispenser results share a fallback prompt, as do both train descriptions. The paired gains concern only two designs in two phrasings each. This is an exploratory comparison at seed 17, with local Q4_K_M weights, two CPU threads and a shared host. The planner, prompts and execution limits come from [the frozen revision](https://github.com/vaishakh3/riffglass/tree/9329e1bd2757d654f8b732af315bb2030584558f). Later changes to the parser have no part in these scores.

## Cost and interruption

| Model | Observed calls | Input tokens | Output tokens | Inference seconds | Recorded session seconds |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1.5B, lower bounds | 30 | 20,764 | 1,316 | 796.552 | 900.139 |
| 7B | 28 | 18,955 | 992 | 3,724.239 | 3,893.633 |

A host restart interrupted the first 1.5B review edit. The journal retained the reservation and context setup (206 ms, estimated prompt length 407) but no response chunks or usage meter. The runner resumed without repeating it. It counts as an attempted failure. The two recorded session counters omit downtime and any time since the last checkpoint. The unknown call and token values stay null. Other failures and repairs contribute to the totals. Session time includes inference.

## Verify without a model

Run from the repository root with Node 24 and development dependencies. The [journal archive](journals.json.gz) retains 464 distinct text records, 120 distinct PNG samples and ordered source frame hashes. Verification checks parent links, prompts, usage, original files and paired scores. The test also validates the GLBs. Supply the frozen engine to reconstruct the plans and source. Supply FFmpeg and `--media` to decode every movie and check 48 frames and 96,000 silent stereo sample pairs per film.

```sh
D=docs/release/agent-proof/spatial-models
sha256sum -c "$D/SHA256SUMS"
node --test test/spatial-models.test.mjs
node "$D/verify.mjs"

ENGINE=$(mktemp -d)
git archive 9329e1bd2757d654f8b732af315bb2030584558f benchmarks/authoring src docs/examples/workshop package-lock.json package.json | tar -x -C "$ENGINE"
ln -s "$PWD/node_modules" "$ENGINE/node_modules"
node "$D/verify.mjs" --engine "$ENGINE" --media
```

Only use a trusted checkout for the engine. The recorded evidence supports replay of the decisions and checks. It cannot authenticate a model provider or reproduce timing on another machine.
