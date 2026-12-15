# Changing a campaign and a workshop

After [Breeze](../), the editor needs to understand more ways to ask for the same adjustment. The release bar is to improve the number of usable revisions without increasing the number of wrong edits. A refusal is always safer than an incorrect proposal.

[What happened on three new projects](../templates/) · [Later replay on these requests](../templates/transfer.json)

## First transfer

**The revised editor made 16 of 48 requested edits, up from 11.** The gain of five missed the target of twelve. Both versions correctly declined all 16 negative cases. Neither proposed a wrong value or changed the wrong control. Always refusing would score 16/64.

| Project | Edits, original | Edits, revised | Refusals, both | Net correct edits |
| --- | ---: | ---: | ---: | ---: |
| Campaign | 7/27 | 10/27 | 9/9 | +3 |
| Workshop | 4/21 | 6/21 | 7/7 | +2 |
| Total | 11/48 | 16/48 | 16/16 | +5 |

[64 exact requests](requests.json) · [All 128 responses, checks and timings](results.json) · [Scorer](../../../../../benchmarks/authoring/transfer.mjs) · [Editor at first run](https://github.com/vaishakh3/riffglass/tree/897aa4bda738577ba3829f425430015a826ed131)

Both literal and independently checked scores were 27/64 for the original and 32/64 for the revision. All 27 original passes survived. Each accepted change compiled at its original source span. The returned list of affected exports matched the new graph, with no changed unrelated controls, no unrequested exports and no exceptions.

**Where the five gains came from**

- D01, D25 and D34 used “change just”, “the interference preset” and “let's paint”. Each resolved to the requested color or switch.
- D61 asked to keep the cup as it was while changing the lamp. The editor matched the Cup export and proposed only the lamp finish in Lamp and Workshop.
- D62 put a color before its subject in “I'd like #3f5548 for the lamp enamel.”

**What still failed**

D13 asked for “the glaze on the cup”. The control is called Cup glaze. D41 put “keep the same pencil set” first. D58 led with the fragrance name and ended its question with “this time”. All three were declined. The next test should separate word order, named constraints, typed adjustments, optional context and pronouns. Changes inferred from context need independent scrutiny, especially when labels overlap.

Some positives need judgment. D06 requires resolving “that” to plum across sentences. D51 asks to group the pencils by material without explicitly saying “on”. The key treats it as an imperative. D19 and D27 use informal names for the exports. We left the original keys and denominators intact. Neither version proposed these edits. A declined request on a positive row is a missed edit, even when a person might prefer to ask for clarification.

The first resolution took 19.246 ms on the original and 9.841 ms on the revision. The next 63 had medians of 0.343 and 0.493 ms respectively, on a shared Linux CPU with Node 24.22.3. Fixed order, competing work and cold starts limit timing comparisons. No model inference, rendering, opening or checking time is in those figures. The rate of correct edits is the point of this study. It does not establish image quality or how often people would accept a proposal.

### Check the numbers

With the development dependencies installed, replay the saved proposals from the repository root. This checks the sealed prompts and rebuilds the overlays, timings summary and journal digest without calling either editor. The complete attempt journal was compared at publication. Every reservation and observation is represented by the report.

```sh
d=docs/benchmarks/authoring/directions/transfer
node benchmarks/authoring/transfer.mjs "$d/requests.json" "$d/results.json" --verify
node --test test/transfer-directions.test.mjs test/direction-results.test.mjs
```

For a fresh measurement, save the requests outside the checkout and use [897aa4b](https://github.com/vaishakh3/riffglass/tree/897aa4bda738577ba3829f425430015a826ed131) with its development dependencies. The baseline is a temporary copy nested in the checkout so it can load the same dependencies. Both editors independently open the same two snapshots before any calls. The first run used the archived files of both revisions. Use a new output path. The command will not resume an abandoned journal.

```sh
base=$(mktemp -d ./.direction-baseline-XXXXXXXX)
git archive 14d90d316674d7b97ac761bb46b0b1506e829623 src package.json | tar -x -C "$base"
node benchmarks/authoring/transfer.mjs ../requests.json ../fresh.json \
  --baseline "$base" --revision "$(git rev-parse HEAD)"
node benchmarks/authoring/transfer.mjs ../requests.json ../fresh.json --verify --baseline "$base"
```

## Fixed before opening the requests

A new author with a separate conversation received [only this brief](instructions.txt). On 15 December 2026 they reported 64 requests and this SHA-256.

```text
425ce75a27438d8fa22571cb1c89d343e33bb0fbd256c681516f02000840fa72
```

The sample has 48 edits (three per control) and 16 refusals. Campaign has 27 edits and nine refusals. Workshop has 21 and seven. Both author and engineer are coding agents from the same model family. These are synthetic examples. The author knows the vocabulary and conditions. Nobody has measured ordinary users here.

- Freeze both inputs, resolver implementations and evaluator before opening the requests. Use the shipping parser at [14d90d3](https://github.com/vaishakh3/riffglass/tree/14d90d316674d7b97ac761bb46b0b1506e829623) as the baseline. Apply both resolvers to each exact same fresh scene, loaded once per arm with no writes, history, calls to a model or retries.
- [Les Heures](../../../../solstice-campaign.md) gets the aliases, presets and hex formats listed in the brief. [Workshop](../../../../workshop.md) uses its authored labels and original values. No control subset selection or example hints. Give the resolver only the request, project and target. Label the two project scores separately. A difference between projects cannot establish the effect of metadata.
- Use the original literal rule (case-insensitive hex, exact plain strings and booleans, absolute numeric tolerance 10⁻⁹). Independently recompile every proposed replacement at the original value span. Verify exact module, control type, identity, source hash, before text and offset. Require exactly one changed value, the correct value after compilation and a correct report of all reachable exports, including branches and settings. A refusal only earns a point where the key is null. Any exception or missing entry fails.
- Report strict edits out of 48, correct refusals out of 16, total correct out of 64, wrong changes, extra changed controls and paired gains and losses. Publish every attempt and any questionable labels with the original score intact. Validate both directions with synthetic tests first. Project loading, resolving, checking a candidate and rendering are different costs. Record timing for resolving under shared load only.
- Aim for at least 12 more correct edits, no wrong or unsolicited proposals and no changed unrelated controls. Keep the first results even if this misses. Any later pass against these requests is a regression check. The [initial 60 Breeze requests](../requests.json) are now development data.
