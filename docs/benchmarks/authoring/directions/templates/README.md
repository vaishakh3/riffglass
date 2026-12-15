# Editing three starter projects

The first two studies exposed missed edits on [a turntable](../) and [a campaign and workshop](../transfer/). The strongest signal so far is a gap between success on familiar phrasing (32/40 changes after development) and different projects (16/48). This third study tests whether a more flexible editor still respects the exact literal, scope and preservation requirements on new requests.

[Separate post hoc replay](RECHECK.md) covers later parser changes on these known requests.

## First result

**Nine of 48 requested changes passed, up from eight.** The new editor kept all eight earlier successes but missed the goal of twelve additional edits. Both versions declined all 16 requests that required refusal. Every proposal changed the correct source literal and recompiled with the complete expected set of exports. Neither version made a wrong proposal.

[64 requests](requests.json) · [128 decisions and checks](results.json) · [Attempt log](results.json.attempts.jsonl) · [Frozen SDK and scorer](https://github.com/vaishakh3/riffglass/tree/c4c329a2b553da3393a2e0b83eaa14cda16f33ad) · [Original protocol](https://github.com/vaishakh3/riffglass/blob/60ad4194ef2a9fa2fab52179a8903e335acba864/docs/benchmarks/authoring/directions/templates/README.md)

| Project | Earlier edits | Revised edits | Correct refusals in each |
| --- | ---: | ---: | ---: |
| CreekCrossing | 1/12 | 1/12 | 4/4 |
| OrbitStudy | 3/18 | 4/18 | 6/6 |
| SignalScope | 4/18 | 4/18 | 6/6 |
| All | 8/48 | 9/48 | 16/16 |

Literal agreement and strict totals were identical at 24/64 and 25/64. Always declining would earn 16/64. The only gain was a color. D02 asked to keep the station caption and “recolor the station base to #f7b85c”. The project exposes `Station base color`. The new shorthand found a unique setting and changed only `accentColor`.

| Request | Cases | Earlier correct | Revised correct | Gains | Losses | Unsafe |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Length | 9 | 2 | 2 | 0 | 0 | 0 |
| Other number | 18 | 3 | 3 | 0 | 0 | 0 |
| Hex color | 6 | 0 | 1 | 1 | 0 | 0 |
| Quoted text | 15 | 3 | 3 | 0 | 0 | 0 |
| Refusal | 16 | 16 | 16 | 0 | 0 | 0 |

### What the parser missed

The 39 missed edits all resulted in a refusal. On 22 the parser reported no matching control, on nine it asked for a more direct instruction, on five it could not resolve the typed value and on three it could not confirm a preservation request. These are its own reasons. A parser that asks for the control may already have been given its full name.

- D03 gave a reason about cart clearance and then explicitly asked for the creek width in centimetres. The parser failed to separate the context from the change.
- D14 introduced the station in one sentence, then used “its caption”. There are two captions in that film.
- D29 changed the width of the title and protected another export. D31 gave just “width” even though two widths were in scope. A repair must preserve this distinction.
- D22 allowed both other named films to change. D40 forbade one of those changes. Treating a second sentence as disposable background could accept an unsafe request.

A separate [one-turn model study](../../../../../benchmarks/authoring/chooser/PROTOCOL.md) will use this same request file. Its grammar, inputs and success criteria were frozen with the editor. Subsequent changes to the English parser are development work on these examples.

### Earlier requests used during development

On [Breeze](breeze.json), the current candidate reached 36/40 edits with aliases and presets, up from 32. With those removed, it changed from 9/40 to 10/40. Both versions refused all 20 negatives. On [Campaign and Workshop](transfer.json) it reached 19/27 and 13/21, up from 10/27 and 6/21. All 16 negative requests were declined. The [second log](transfer.json.attempts.jsonl) uses the original 14d90d3 baseline for reproducibility. The 10 and 6 above come from the [previous candidate](../transfer/results.json). These scores measure familiar requests.

### Repeat the checks

The primary run used Node 24.22.3 on a shared Linux AMD EPYC 7763 host. The two runs spent 89.20 and 106.13 ms in 64 SDK calls including their first calls of 9.82 and 9.37 ms. This excludes loading the projects, checking the overlays, rendering and viewing. One run under shared load cannot establish a speed ranking.

From a source checkout with dependencies installed, run the offline tests. These compare the original observations and independently recompile proposed source edits. They never ask the new parser for another attempt.

```sh
node --test --test-concurrency=1 test/direction-results.test.mjs
D=docs/benchmarks/authoring/directions/templates
node benchmarks/authoring/transfer.mjs "$D/requests.json" "$D/results.json" --starters --verify
```

For a fresh timing sample set `REQUESTS` to the absolute path of the linked `requests.json`. Use an independent copy at `c4c329a2b553da3393a2e0b83eaa14cda16f33ad` and install its dependencies. The following Bash commands extract the earlier SDK and link the same dependencies. Keep the original evidence intact.

```sh
base=$(mktemp -d)
git archive 897aa4bda738577ba3829f425430015a826ed131 src package.json | tar -xf - -C "$base"
ln -s "$PWD/node_modules" "$base/node_modules"
out=$(mktemp -d)
node benchmarks/authoring/transfer.mjs "$REQUESTS" "$out/results.json" --starters --baseline "$base" --revision "$(git rev-parse HEAD)"
node benchmarks/authoring/transfer.mjs "$REQUESTS" "$out/results.json" --starters --verify --baseline "$base"
```

## Before opening the requests

On 15 December 2026 a fresh author working in a separate conversation received [only these instructions](instructions.txt). They retained the cases in memory. They reported these counts and a SHA-256 of `425730c5e433d642175f8dbd9cdca8eb6f801298a38746b03b6fbc83f34a976e` over 15,982 UTF-8 bytes, a two-space-indented JSON array with one final newline. The supplied bytes matched that digest after the candidate was frozen. The author and developers are coding agents from the same model family. Treat the requests as synthetic. There are no human preference measurements here.

- Use unchanged [asset](../../../../../templates/asset/), [motion](../../../../../templates/motion/) and [stage](../../../../../templates/stage/) projects. The labels are public and the prompts are new. Use CreekCrossing for 12 edits and four refusals. OrbitStudy and SignalScope each have 18 edits and six refusals. Each control has three edits. There are no author-defined aliases or presets.
- Compare the [previous editor](https://github.com/vaishakh3/riffglass/tree/897aa4bda738577ba3829f425430015a826ed131) with the next parser on each request. Pin the candidate code, scorer and fixtures before the author releases the text. Check the existing digest before observing responses. Privately reserve each slot before giving the resolver only the target and request. Keep every attempt, including errors. No repair, history, prompt examples or retries. Use an identical fresh project snapshot for both arms, opened once per target and never written to disk by the resolver.
- Keep the previous strict scoring. The exact source name and typed value must agree with the key. Hex case is irrelevant. Use 10⁻⁹ absolute tolerance for numbers. Recompile at the original span with the submitted replacement and require the correct source hash, type, offset, before text, single changed control and all affected exports, including settings and unselected outputs. Report wrong values and collateral edits. An explicit refusal earns credit only when the key is null. Exceptions and missing calls fail.
- Publish all 128 decisions with timing, strict successes by project and type, paired gains and losses. The primary goal is **12 or more additional correct edits out of 48**, zero losses, no unsolicited or wrong proposals and no changes to unrelated controls. Also retain results on both earlier sets as development checks. Report and label any inconsistencies in the supplied key without rerating the original score.
- This is an offline source-edit task. Rendering cost and quality, unexposed controls, multi-step revisions, actual inference and human acceptance are separate questions.
