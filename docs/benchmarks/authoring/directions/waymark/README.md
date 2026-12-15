# Waymark direction transfer

Can the candidate SDK interpret more one-control requests on a new split-flap clock without losing a previously correct response or making a wrong proposal? This is an offline comparison of two deterministic `proposeControl` implementations. Neither SDK writes an edit, receives an answer key, renders a frame or calls a model.

## Freeze and decision rule

Freeze the [evaluator](../../../../../benchmarks/authoring/waymark.mjs), [tests](../../../../../test/waymark-direction.test.mjs), candidate SDK, this protocol and the [four project files](../../../../examples/waymark/) together before opening the independent AI-written requests. Record the full revision and independently committed request SHA-256 before scoring. Keep the original results even on failure. Any change after exposure needs a separately labelled evaluation.

The candidate passes only if all four conditions hold on the first attempt.

- At least six more strict edits than the baseline across the 42 supported requests.
- All 18 required refusals are correct.
- No request that passed under the baseline fails under the candidate.
- Zero wrong or unsafe proposals, including proposals on blocked requests.

This tests SDK interpretation on one authored project and one fixed wording set. It cannot estimate general agent productivity, human satisfaction, visual quality or improvement over another language.

## Inputs and scoring

The UTF-8 JSON array contains W01 through W60 in order. Each row has exactly `id`, `target`, `request`, `style` and `expect`. Requests are nonblank single lines of up to 300 UTF-16 code units. Styles are `direct`, `casual` and `context`. Each target has 14 edits with an expected `{name, value}` pair and six refusals with `null`. Both SDKs load only `main.rg`, `flip.rg` and the two manifests. Each call sees the target and original request against that unchanged project. Alternate the first SDK by row, starting with baseline. There are 120 calls, with no repair, retry or fallback.

| Reachable exports | Editable controls in `main.rg` |
| --- | --- |
| Waymark, Daybreak and LastTrain | finish, paper, caseWidth, lean, minute, showFeet |
| Daybreak and LastTrain | duration, backdrop |
| Daybreak only | tagline, arc |
| LastTrain only | station, lastLine |

A strict edit must name the expected control and supply its exact typed value. Numeric answers allow absolute error up to 10⁻⁹ in the declared unit. Only finish, paper and backdrop allow case-insensitive six-digit hex. Captions compare literally. The [transfer scorer](../../../../../benchmarks/authoring/transfer.mjs) checks target, file, key, type, source hash, original span and every affected export. It locates the old literal independently, splices only the proposed replacement and recompiles the whole project. Exactly that literal and control value must change. Every other control and the full reachability graph must survive. A refusal requires an explicit decline for the right target, a nonempty reason, a string candidate list and no replacement. Errors and malformed replies fail. A legal edit on a blocked request fails even if it compiles.

## Reproduction

Use a clean archive of the frozen candidate revision and its locked dependencies. The trusted baseline is `0ad626bbf547fcdb494f896a56546b530f9d00b6`. Extract its `src` and `package.json` in a separate directory with dependencies available. The [SDK digest](../../../../../benchmarks/authoring/transfer.mjs) of those bytes must equal `f91fa126aacada5b53070474b9eb3b2fe21b8853a3ca6fd51d3f9fdb7265cd7b` before the module loads.

Use Node 24. Supply the baseline directory, candidate revision, independently pinned request file and digest, and a fresh report filename in an existing directory.

```sh
node --test test/waymark-direction.test.mjs
STUDY=benchmarks/authoring/waymark.mjs
node "$STUDY" --baseline "$BASE" --revision "$REVISION" \
  --requests "$REQUESTS" --request-sha256 "$REQUEST_SHA256" --out "$OUT"
node "$STUDY" --verify --revision "$REVISION" \
  --requests "$REQUESTS" --request-sha256 "$REQUEST_SHA256" --out "$OUT"
```

Keep `$OUT` and `$OUT.attempts.jsonl` together. The journal reserves each turn before calling the SDK and saves the response or error immediately. A stopped run leaves its journal and cannot resume or overwrite it. Timings cover the proposal calls only, excluding project loading, scoring and rendering. Compare strict edit and refusal outcomes on the same IDs. The report also lists differences in complete responses, which can include wording changes alone.

Verification requires the original frozen candidate checkout. It checks request and source hashes, rebuilds each overlay from the stored response, and compares the report, paired outcomes and journal. It never asks either SDK for another proposal. Supplying `--baseline` on replay additionally checks the old SDK bytes. The revision is supplied by the operator. Hashes establish consistency with retained evidence and do not attest to the origin of a run.
