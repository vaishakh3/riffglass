# Single-control directions

Can an offline editor pick one exact value for one export, or ask the author to be more specific? We tested the first published resolver on the Breeze project, built from a fan and a planter. This is a small, synthetic test of how a constrained editor interprets requests. A person still reviews the proposal before saving.

Follow the editor across [two more projects](transfer/), [three starters](templates/) and [a split-flap clock](waymark/RESULTS.md). The latest blind test lost one edit and gained none. [Replay the public requests](REPLAY.md) to catch regressions after changing the editor.

## First result

**15 of 40 edits were correct.** The editor declined the other 25. All 20 negative requests were declined. Removing the author's aliases and presets left six correct edits. The missing nine were all gains from the author’s vocabulary. Every proposal recompiled at the original value span. No other control changed. The resolver never saw the answer key.

| Arm | Edits · literal | Edits · strict | Correct refusals | Wrong proposals | Strict total |
| --- | ---: | ---: | ---: | ---: | ---: |
| Published labels, aliases and presets | 15/40 | 15/40 | 20/20 | 0 | 35/60 |
| Labels alone | 6/40 | 6/40 | 20/20 | 0 | 26/60 |
| Always decline | 0/40 | 0/40 | 20/20 | 0 | 20/60 |

| Four requests each | Full | Labels | Four requests each | Full | Labels |
| --- | ---: | ---: | --- | ---: | ---: |
| Housing color | 1 | 0 | Desk color | 2 | 0 |
| Rotor speed | 1 | 0 | Title | 1 | 1 |
| Head tilt | 1 | 1 | Duration | 2 | 1 |
| Axle height | 2 | 1 | Cast shadows | 2 | 1 |
| Pot color | 2 | 0 | Fill intensity | 1 | 1 |

[Read the 60 requests](requests.json) · [All 120 decisions, timings and checks](results.json) · [Scorer](../../../../benchmarks/authoring/directions.mjs) · [Next transfer test](transfer/)

`D45` asked for a spindle height of 22.5 cm. The alias picked `rise` and the proposal wrote `0.225m` in `brief.rg`. That affects Breeze, Still and Fan. `D02` included a valid 320 mm height but added “without tilting it”. The parser stopped. It also missed a quoted correction, a question asking for different lettering, and a request with the preservation clause first. These are common ways to give direction.

The first resolution took 9.799 ms and the next 59 had a median of 0.477 ms. With aliases and presets removed these were 1.316 and 0.244 ms. This fixed order includes warm-up effects on a shared Linux host (AMD EPYC 7763, Node 24.22.3). Timing excludes opening the project, checking overlays, rendering and observer work. There was no model inference in the resolver. The result measures exact source changes. It leaves image quality and the desirability of a suggested change to review.

To replay the checks, save the two JSON files in this directory outside the checkout and switch to [the frozen revision](https://github.com/vaishakh3/riffglass/tree/14d90d316674d7b97ac761bb46b0b1506e829623). After installing dependencies, run these commands with the paths to those files.

```sh
node benchmarks/authoring/directions.mjs ../requests.json ../results.json --verify
node benchmarks/authoring/directions.mjs ../requests.json ../fresh.json --revision 14d90d316674d7b97ac761bb46b0b1506e829623
```

Verification recompiles recorded overlays without calling the resolver. A new run must use a new path. Elapsed times will vary. The method below was committed [before opening the file](https://github.com/vaishakh3/riffglass/blob/4b6e1552a097c38fa916b8dc95bb63ed2e156a9c/docs/benchmarks/authoring/directions/README.md).

## After seeing these requests

A [newer editor](https://github.com/vaishakh3/riffglass/tree/897aa4bda738577ba3829f425430015a826ed131) recognized complete subjects in questions, some forms of correction and instructions to keep named controls or exports unchanged. A separate adversarial check exposed 24 incorrect proposals involving reversed names, cancellation, conflicting requests and numeric normalization. [All those cases](../../../../test/control-direction-guard.test.mjs) now pass.

On [these same 60 development requests](regression.json), correct edits went from 15 to 32 with the vocabulary and six to nine without it. Both still declined every negative case. This is a regression check after the engineer saw the requests. On [64 fresh directions](transfer/), the gain was smaller, from 11 to 16 of 48 edits. Neither result evaluates an LLM or an open-ended assistant.

## Before seeing the requests

An independent coding agent with no working conversation, examples or implementation context received [the full brief](contract.txt). It wrote 60 English requests, four allowed changes per control plus 20 cases requiring refusal. It reported this SHA-256 for `requests.json` on 15 December 2026.

```text
4249136a901197ee3db9ad139ce357b0b85ad3bb56a106155b1188def13ef7ef
```

The engineer implementing the resolver has the brief and these counts. The request file stays separate until the implementation, project and scorer are committed. The author and evaluator use separate contexts of the same model family. This does not give an independent sample of human vocabulary. We will preserve failed cases, expose the first results, and label any later runs on these requests as regressions.

## Fixed procedure

- Start from the same authored source for each request. Select `Breeze`. Give the editor only the request string, the project and target. No task ID, category, expected value, prior conversation, network calls, generated code or retries. Make no file changes.
- Record one proposal or a refusal. Require exactly the expected control and typed value, with case-insensitive six-digit colors. Numeric differences may be at most 10⁻⁹ in the stated base unit. Treat an exception or missing result as a failure. Count a wrong edit even when its source compiles.
- Score successful changes out of 40, correct refusals out of 20, unsolicited or wrong changes out of 60 and combined accuracy out of 60. Report literal agreement separately from the stricter test below. An always-decline policy scores 20/60. As an ablation, run the same parser and scenes after removing aliases and choices only. Keep labels, types, bounds and color constraints. This isolates the authors' vocabulary contribution.
- For every proposal, independently splice only the known value span into an isolated in-memory module, recompile the full project, check the exact new value, compare every other reachable value and check the set of potentially affected exports against the brief. Report any collateral changes. Count only changes passing both agreement and these checks in the stricter score. Render representative successful and failed cases separately if available. Agreement does not establish visual quality.
- Report elapsed resolver time after project load, with the first request called out. Host load includes other work. Use timing to find bottlenecks, with no claim of a speed record.

This is a deterministic transfer test on a single English interface. The longer [Les Heures editing experiment](../../demos/solstice-campaign/director/results.md) informed development and is outside these denominators. It examines successive directions, including unstated references and continuity. Here every positive request is for one literal in an otherwise unchanged project.
