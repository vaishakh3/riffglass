# Can a grammar fix the layout?

**Result for these eight briefs.** With Qwen2.5-Coder 1.5B a field grammar yielded three correct assemblies instead of one. Its additional answers cost more tokens and time. The 7B model gave byte-identical answers under both grammars. Neither model correctly declined either impossible request. Both therefore missed the [predeclared improvement criterion](../../../../benchmarks/authoring/typed-layout.md). Keep semantic and physical checks in the loop.

[Eight requests and keys](requests.json) · [How the set was written](AUTHOR.md) · [All answers, scores and meters](report.json) · [Fixed engine](https://github.com/vaishakh3/riffglass/tree/9974e48427690ae125f012bdd710162e8fc8e838)

## What changed

The same card, example, brief, token ceiling and seed 17 went into each paired call. JSON constrained the outer format. Fields constrained individual values, part shapes and structure. Each model used Q4_K_M weights, node-llama-cpp 3.22.4, a fresh context and two CPU threads per turn. Each of the 32 reserved turns completed once. These are local, single-seed observations in a shared CPU environment. The six positive cases test builds, contacts, a repaint and both kinds of GLB export. The other two ask for a deliberate refusal.

| Profile | Decoder | Schema / 6 | Compile / 6 | Strict / 6 | Correct refusals / 2 | Total input | Total output | Turn time |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1.5B | JSON | 3 | 3 | 1 | 0 | 3,274 | 1,039 | 223.49 s |
| 1.5B | Fields | 6 | 5 | 3 | 0 | 3,274 | 1,841 | 303.14 s |
| 7B | JSON | 6 | 6 | 5 | 0 | 3,274 | 1,664 | 1,270.05 s |
| 7B | Fields | 6 | 6 | 5 | 0 | 3,274 | 1,664 | 1,425.54 s |

Tokens and summed wall times include all eight turns in each row. Inputs use the [meter correction](../../../../benchmarks/authoring/typed-layout.md#freeze-and-replay). The full model sessions including setup and in-run checks took 540.62 s and 2,733.58 s respectively. Interleaving one pass per pair cannot isolate the timing effect of the grammar from other host activity. Billing and cache counts were unavailable.

## Paired outcomes

| Brief | 1.5B JSON | 1.5B fields | 7B JSON and fields |
| --- | --- | --- | --- |
| Stationer’s seal | Schema | Pass | Pass |
| Theatre cues | Schema | Pass | Pass |
| Quayside intercom | Pass | Pass | Pass |
| Print drying rack | Schema | Duplicate ID | Pass |
| Pencil sign | Wrong support | Wrong support | Wrong support |
| Marbling rake | Wrong bounds | Wrong bounds | Pass |
| Puppet stage | Schema | Attempted | Attempted |
| Festival counter | Schema | Attempted | Attempted |

No pair was pending and no JSON-only success was lost. On the two refusal cases, every constrained answer passed the schema but attempted the build. The stage needed a marquee resting on a row, which cannot act as a single support. The counter required 25 pieces under a limit of 24.

All four pencil answers attach the eraser and the band to the bottom of the barrel. The brief puts the eraser below the **band**. A syntax guarantee alone cannot decide which ID the author intended.

## What can a geometry check catch?

After the study, [preflightLayout](../../../javascript-api.md) examined the same 24 answers to the supported briefs (12 distinct parsed layouts). It returned a shared centre and coincident contact for the eraser and band in all four wrong pencil answers. It left all 14 successful submissions clear, rejected three malformed layouts and a duplicate ID, and **missed both marbling-rake errors**. Those handles had the wrong dimensions but made physically valid attachments. A renderer or a person still needs to check the result against the brief.

Run `node benchmarks/authoring/layout-preflight-replay.mjs` from the new checkout to reproduce these observations. This is a retrospective diagnostic. No model saw this feedback during the trial and no scores changed.

These requests were authored by a separate agent after the freeze. They were not human-reviewed. Do not compare pass rates with earlier trials as a trend. Those trials changed the questions as well as the interface.

## Replay the public evidence

From this checkout with Node 24.22.3, use a trusted local clone containing the revision and install its locked dependencies. No model or external service is needed for scoring.

```sh
set -eu
d=docs/release/agent-proof/typed-layout
engine=$(mktemp -d)
git archive 9974e48427690ae125f012bdd710162e8fc8e838 | tar -x -C "$engine"
(cd "$engine" && npm ci --ignore-scripts)
node benchmarks/authoring/typed-layout-report.mjs \
  --engine "$engine" --requests "$d/requests.json" --verify "$d/report.json"
```

This recomputes the plan, validates the answer records and replays the scores, checksums and summaries. The release check also compared each profile with its original journal, including reservations and token streams. Public replay cannot reconstruct private timing observations or prove model provenance. The revision, freeze, inputs, plan and both journal digests are pinned in the report and verifier.
