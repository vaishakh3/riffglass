# Single-control directions

Can an offline editor pick one exact value for one export, or ask the author to be more specific? We will test the first published resolver on the Breeze project, built from a fan and a planter. This is a small, synthetic test of how a constrained editor interprets requests. A person still reviews the proposal before saving.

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
