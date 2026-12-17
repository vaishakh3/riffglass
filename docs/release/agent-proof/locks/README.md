# Protected part sheets · preflight

**Eight paired requests are sealed. No model turns have run.** This records checks of the benchmark inputs. Edit success, refusal quality, model speed and token savings remain unmeasured.

The [frozen study](https://github.com/vaishakh3/riffglass/tree/b2097316b2e2b81914c160cf6ff636bc8d5198af/benchmarks/authoring/lock-trials) holds source, grammar, guard and instructions constant. Only the last column changes, from other affected exports to a boolean showing whether the row would touch a protected export. The guard checked each reference on both sheet revisions. A protected edit had to change the preview and primary GLB while leaving the sibling bytes intact. Each conflicting or plural request had to have valid individual edits when considered separately.

| Prop | Front hits visible / possible per twin | Triangles in primary and sibling | Grammar probes accepted / excluded |
| --- | ---: | ---: | ---: |
| 1 | 621 / 621 | 3,456 and 12 | 35 / 93 |
| 2 | 480 / 480 | 3,576 and 12 | 35 / 93 |

Both props had ten parts and six editable fields. All four original GLBs passed Khronos validation with zero errors or warnings. Three.js readback matched triangle counts, bounds and paint. Both grammars admitted correct values on every offered field, including protected rows. The 256 grammar probes exercised syntax only.

## Collection record

Times are UTC on 17 December 2026. All changes below preceded the corresponding seal.

- **10:20:25** — Froze the SDK, test and protocol before commissioning either author.
- **10:20:40–10:25:46** — A fresh author received the asset brief and syntax notes. Preflight rejected four field names in the first hand binding map. Only those metadata strings changed. Both original source texts stayed byte-identical.
- **10:25:55–10:29:22** — Another isolated author received the two source texts, field names and request contract. Manual review found four single-element arrays where individual objects were required. The author removed those wrappers alone. Two reviewers checked both front views, all quantities, keys, wording and preservation requests.
- **10:30:26–10:35:25** — Sealed the bundle, plan, sampler inputs, schedule and native grammar audit. No generation reservation was made.

At 10:38 a separate check reconciled all eight files, arm order and counts. It rejected a copy with one trailing space added to the requests. One independently written object shares a product category with an earlier study. The two source files and eight briefs were fresh. The isolation record cannot prove author independence or guarantee that a model has never seen similar material.

## Verify without generation

[Preflight hashes and aggregate counts](preflight.json) omit sources, answers, witnesses, prompts and private paths. The hashes commit to the bytes. They cannot recover the withheld material. The synthetic tests are public and need no weights. Use the frozen revision, Node 24.22.3 and its locked dependencies.

```bash
node --test test/lock-trials.test.mjs
```

An authorized holder of all eight sealed files can run the independent [verifier](verify.mjs) with just Node. Set `PROOF` to this directory in the current checkout and `D` to the private data directory. Use the exact original bytes, including newlines.

```bash
node "$PROOF/verify.mjs" "$D"
```

To rebuild the six derived files, use a fresh private directory containing only the accepted `models` and `requests` files. Follow [the frozen commands](https://github.com/vaishakh3/riffglass/blob/b2097316b2e2b81914c160cf6ff636bc8d5198af/benchmarks/authoring/lock-trials/PROTOCOL.md#reproduce) in that pinned checkout through **the audit only**. Take `MODELS` and `REQUESTS` from the corresponding lowercase fields in `preflight.json` under `sha256`. Use the offline node-llama-cpp 3.22.4 binding for the audit. Then run the verifier on that directory. It checks all file seals, the schedule commitment, the correspondence between the original inputs and the sampler deck, front visibility, binary summaries, grammar counts and paired balance. Exact reconstruction requires the private originals.
