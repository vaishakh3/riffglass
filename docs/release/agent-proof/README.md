# Fresh-agent proof

[`scripts/agent-proof.mjs`](../../../scripts/agent-proof.mjs) gives a language model an empty directory and a Riffglass MCP server, and nothing else about Riffglass. The model is asked to start from the `stage` template, add a 3D model named `Beacon` and a two-second film `BeaconFilm` that shows it turning, keep the template's outputs working, and build the model. The script then checks the project itself, without the model: exports and paths, piece count, height, frame count and rate, that two frames differ, and that the built GLB exists with two or more colors.

Each numbered directory holds the original reports. A report records the task, tool names with truncated error messages, final entry source and checks. Tool arguments, successful responses and most model messages were not retained.

## Results

Runs are grouped by the state of the toolchain. Each later round followed a change made because of the round before.

| Round | Change before it | gpt-5.5 | gpt-5.4-mini | gpt-4.1 |
|---|---|---|---|---|
| `1-original` | none | 1 of 1 | 0 of 1 | not run |
| `2-reference-tool` | `riffglass_reference` tool; argument errors list what the call takes; an empty directory points to `riffglass_initialize` | 3 of 3 | 0 of 3 | 0 of 3 |
| `3-export-note` | exporting a recipe function explains what to write instead | 3 of 3 | 0 of 3 | 0 of 3 |
| `4-export-recipe` | `export Recipe to ...` works for a recipe that needs no arguments; `sphere`, `cylinder`, `cone`, `torus` | 3 of 3 | 1 of 3 | 0 of 3 |
| `5-examples-and-names` | `riffglass_reference` returns whole examples and takes longer queries; the stale-revision note says which revision to pass; a declaration may share a built-in's name | 3 of 3 | 0 of 3 | 0 of 3 |

Round 5 did not help the weaker models. gpt-5.4-mini stopped without an answer in two runs and never exported the model; gpt-4.1 reported done with a film missing, a film that does not change, or nothing applied.

## Where the work went

From the repository root, run `node benchmarks/agent-history.mjs --check` to recompute [the archived totals](baseline.json). Omit `--check` to print JSON. The digest covers sorted report names and bytes. Nulls mean unavailable. All 38 trials asked for the same thing. The changing toolchain and uneven group sizes make a pooled success rate unhelpful.

| Observed across the five rounds | Implication for the next experiment |
| --- | --- |
| 23,435,299 input and 792,976 output tokens over 822 turns. Round 5 gpt-5.5 used 194,915, 313,097 and 361,960 in total. | Measure schemas and retained messages separately. The original host sends both with every turn. We cannot reconstruct their exact historical shares, cache hits or price. |
| 275 of 913 calls requested reference material. 190 calls failed, including 58 of 113 source reads. | Distinguish bundled examples from project files. `examples/lamp-post.rg` alone accounts for eight missing-input errors. Fourteen failures looked for `riffglass.json` in an empty directory. |
| 21 lexical or parser errors. Models tried `import`, `include`, comprehensions, frame suffixes and parentheses on exported names. | Put complete, compilable syntax first. Explain how module names, names of outputs and filenames differ. |
| 12 missing `at` arguments, one unknown `yaw` argument, five type mismatches and eight attempts to export an unsuitable value. | Show signatures at the failing call. Include units, required placement and how to export a mesh. The 11 unknown-name or member errors include names that were added in later releases. |
| 16 stale source revisions, two stale target fingerprints, 16 host failures. There were 101 preview/apply calls following a failed edit in the same run. | Make the next safe operation obvious. Count actual retries in new runs. Some later edits were new work. |
| Every final project compiled, yet only 14 passed. In 15 unsuccessful trials the completion check matched `DONE`. In 19 trials the GLB check failed. | The unchanged starter compiles too. Check the requested target, observed movement and built bytes independently of the answer. |

The old clock started after setup and stopped after verification. A non-tool response ended the run even when empty. The reports cannot reveal time to first valid requested scene, which cameras the models intended, unique reference queries, first-attempt pass rates or how many errors a different diagnostic would have prevented. The brief requested a GLB build and a film declaration. It did not require an encoded film. Keep that distinction when comparing [new trials](../plan.md#how-to-judge-an-improvement).

## What this shows and does not

- One strong model completed the task in every run, in 11 to 28 model turns and about two to four minutes.
- Two weaker models mostly did not. In round 4, gpt-5.4-mini twice stopped without exporting the model. gpt-4.1 left a film whose frames do not change in one run, no film in another, and in the third applied nothing: it kept passing a wrong file revision and reported the server as blocked. The stale-revision error now says which value to pass; in round 5 gpt-4.1 still failed 24 of its calls in one run.
- This is one task, three runs per cell, from one model vendor. It is not a success rate.
- The checks are mechanical. "Two frames differ" does not prove the beacon is what turns; one gpt-5.5 film was looked at by hand and did show the beacon turning.
- The model cannot see pictures in this harness, so it never looked at its own film.

## Run it

```sh
node scripts/agent-proof.mjs --model gpt-5.5 --out report.json
```

The original live harness requires `OPENAI_API_KEY` in the environment and incurs provider charges. It exits 0 when every check passes. `--keep` leaves the project directory in place.
