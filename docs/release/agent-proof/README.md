# Fresh-agent proof

[`scripts/agent-proof.mjs`](../../../scripts/agent-proof.mjs) gives a language model an empty directory and a Riffglass MCP server, and nothing else about Riffglass. The model is asked to start from the `stage` template, add a 3D model named `Beacon` and a two-second film `BeaconFilm` that shows it turning, keep the template's outputs working, and build the model. The script then checks the project itself, without the model: exports and paths, piece count, height, frame count and rate, that two frames differ, and that the built GLB exists with two or more colors.

Each JSON file here is one run: the task, every tool call with any failure, the source the model left, and each check.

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

## What this shows and does not

- One strong model completed the task in every run, in 11 to 28 model turns and about two to four minutes.
- Two weaker models mostly did not. In round 4, gpt-5.4-mini twice stopped without exporting the model. gpt-4.1 left a film whose frames do not change in one run, no film in another, and in the third applied nothing: it kept passing a wrong file revision and reported the server as blocked. The stale-revision error now says which value to pass; in round 5 gpt-4.1 still failed 24 of its calls in one run.
- This is one task, three runs per cell, from one model vendor. It is not a success rate.
- The checks are mechanical. "Two frames differ" does not prove the beacon is what turns; one gpt-5.5 film was looked at by hand and did show the beacon turning.
- The model cannot see pictures in this harness, so it never looked at its own film.

## Run it

```sh
OPENAI_API_KEY=... node scripts/agent-proof.mjs --model gpt-5.5 --out report.json
```

It exits 0 when every check passes. `--keep` leaves the project directory in place.
