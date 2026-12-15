# Post hoc replay of known direction requests

**The original starter study missed its target.** It moved from 8 to 9 strict edits out of 48 against a goal of 12 additional edits. After those requests were available during development, the later SDK handled **22/48**. This replay measures progress on familiar wording. The [first result](README.md#first-result), [decisions](results.json) and [attempt log](results.json.attempts.jsonl) stand.

## What changed

The paired comparison starts at [c4c329a](https://github.com/vaishakh3/riffglass/tree/c4c329a2b553da3393a2e0b83eaa14cda16f33ad), which supplied the original starter candidate and the development checks on the two earlier corpora. The [later SDK](https://github.com/vaishakh3/riffglass/tree/6553f112424cfbe1bce8af73eae4fb2c30859420) kept every previous success. Every proposal passed the strict checks. All remaining supported requests received a decline.

| Project and earlier evidence | Earlier edits | Later edits | Gains | Correct refusals in each |
| --- | ---: | ---: | ---: | ---: |
| [Breeze with aliases and presets](breeze.json) | 36/40 | 36/40 | 0 | 20/20 |
| [Breeze without them](breeze.json) | 10/40 | 10/40 | 0 | 20/20 |
| [Campaign](transfer.json) | 19/27 | 20/27 | 1 | 9/9 |
| [Workshop](transfer.json) | 13/21 | 13/21 | 0 | 7/7 |
| [CreekCrossing](results.json) | 1/12 | 5/12 | 4 | 4/4 |
| [OrbitStudy](results.json) | 4/18 | 8/18 | 4 | 6/6 |
| [SignalScope](results.json) | 4/18 | 9/18 | 5 | 6/6 |

The 13 starter gains include two lengths, five other numbers, three colors and three pieces of quoted text. The only additional success on [Campaign and Workshop](../transfer/requests.json) was Campaign D23, which set the duration to 6.25 seconds from “6250 ms”. Look up IDs within their own request file. The two [Breeze](../requests.json) conditions reuse the same prompts.

## Where caution helped or cost an edit

- In the [starter requests](requests.json), D22 permits a change to all three exports. The proposal converts 700 cm to 7 m and lists KineticSignal, SignalBroadcast and SignalScope. D40 requires keeping KineticSignal's framing unchanged. The SDK declines it. Its message asks for a typed value, so this outcome alone cannot show that it understood the scope conflict.
- D29 names the scope title width and protects SignalBroadcast. Only SignalScope changes. D31 asks for “the width” when both scope and title have widths. Declining D31 is correct.
- D03 explicitly names creek width and gives 235 cm after a sentence about cart clearance. D30 names the orthographic height and permits all three exports. In both cases the SDK asks for a control name. D14 uses “its caption” after mentioning the station. The key selects the station caption, but the SDK declines when two captions are available.
- On Breeze D02 the SDK asks for a typed value despite “320 mm”. Workshop D55 asks for a cabinet color while keeping the top drawer still. The reply cites an unclear or conflicting preservation request. Both cost a supported edit.

Of the **26 missed starter edits**, 17 replies ask for a control name, five for a single direct change and four for a typed value. These are the editor’s stated reasons. They do not independently diagnose the cause. The [machine-readable report](recheck.json) lists every gain, loss, miss, wrong proposal and failed refusal.

## Reproduce the audit

The [replay](../../../../../benchmarks/authoring/recheck-directions.mjs) calls the offline SDK once per case and condition. It uses the frozen fixtures, request digests and independent overlay scorers. A strict edit must match the typed answer, replace one literal at the original span, preserve the other controls and report all affected exports after recompilation. Only a valid explicit decline earns refusal credit. There is no model inference, rendering, repair or timing comparison.

Use Bash and Node 24 from a checkout with the pinned commit in Git history. The replay script was added later. Copy it into a separate export of the pinned code. Install dependencies there with `npm ci` or link a trusted installation from the same lockfile.

```sh
pin=6553f112424cfbe1bce8af73eae4fb2c30859420
study=benchmarks/authoring
docs=docs/benchmarks/authoring/directions
engine=$(mktemp -d)
git archive "$pin" src package.json package-lock.json templates/{asset,motion,stage} \
  "$study"/{directions,transfer}.mjs "$docs"/{requests,transfer/requests}.json \
  "$docs"/templates/{breeze,transfer,results,requests}.json \
  docs/examples/solstice.rg docs/examples/breeze/{main.rg,brief.rg,create.mjs} \
  docs/examples/solstice-campaign/{create.mjs,bottle.rg,brief.rg,directions.rg,main.rg,studio.rg,variants.json} \
  docs/examples/workshop/{lib,botanical.rg,gallery.rg,main.rg,night.rg,rotor.rg,riffglass.json,riffglass.lock.json} \
  | tar -xf - -C "$engine"
cp "$study/recheck-directions.mjs" "$engine/$study/"
(cd "$engine" && npm ci)
node --expose-gc "$engine/$study/recheck-directions.mjs" \
  --verify "$docs/templates/recheck.json" --rows "$engine/decisions.json"
```

The command checks the complete report byte for byte and writes 248 untimed decision records for inspection. Each `rowsSha256` hashes the UTF-8 bytes of `JSON.stringify(rows)` for the corresponding array, including the response and independent checks. To regenerate a summary, replace `--verify` and its path with `--out` and a new path. Omit `--rows` or choose a new file on subsequent runs.
