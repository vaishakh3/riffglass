# Eight assemblies by name

![Eight assemblies, each seen straight on and from a second angle](views.png)

[Inputs](../../../../benchmarks/authoring/layout/cases.json) · [Scoring rules](../../../../benchmarks/authoring/layout/PROTOCOL.md) · [Earlier SDK](baseline.json) · [Three interfaces](comparison.json) · [Views](views.json)

The same eight hand-written designs passed through all three interfaces. Named layouts took **14 numeric values instead of 96**. Their compact JSON was 11.3% smaller. Prose was shortest on these particular descriptions. No model wrote these inputs.

| Input | Bytes | JSON numbers | Tokens¹ | Geometry, contacts, repaint and camera edits |
| --- | ---: | ---: | ---: | ---: |
| Numeric plan | 2,396 | 96 | 907 | 8/8 |
| English brief | 1,110 | — | 321 | 8/8 |
| Named layout | 2,125 | 14 | 687 | 8/8 |

¹ [Token counts](tokens.json) are a supplementary comparison on each message alone with `js-tiktoken` 1.0.21, `o200k_base`. Encode `JSON.stringify(input)` without whitespace for each structured object, the raw text for each brief, then add lengths across the eight. The 24.3% reduction against plans excludes instructions, prompts, examples, replies and any repair. Model tokenizers differ.

### Geometry and edits

Per interface, all 54 pieces had the expected bounds. The surface check found 46 intended touches and 289 gaps, accounting for every pair within each design. One group per model changed color. Changing the second shot's start angle kept both GLB files byte-identical in all eight cases. When comparing interfaces, seven matched the numeric reference byte for byte. The 1 mm finial uses reduced dimensions before fitting and matches the requested bounds within tolerance even though the bytes differ. All eight invalid layouts raised a diagnostic without changing the input.

### Reading the pictures

The upper view hides the tip of the plumb. Its straight view recovers the tip. Each piece appeared in at least one of its two views on a 107 × 61 ray grid. The images use separate orthographic cameras fitted to the unmodified model, so they do not reproduce relative scale or the film camera. Neither a contact check nor a sampled picture proves mechanical stability. On other inputs a sphere can sit over the hole of a ring. Two parts on the same face can overlap.

### Reproduce

Use Node 24.22.3 and the locked dependencies. Use the [earlier SDK instructions](../../../../benchmarks/authoring/layout/PROTOCOL.md) for the separate baseline. Run these commands from the repository root in a directory without existing outputs.

```sh
node benchmarks/authoring/layout/run.mjs > comparison.json
node benchmarks/authoring/layout/views.mjs views.png > views.json
cmp comparison.json docs/release/agent-proof/layout/comparison.json
cmp views.png docs/release/agent-proof/layout/views.png
cmp views.json docs/release/agent-proof/layout/views.json
```

In [32 subsequent model calls](model-trials.md) neither local profile built any of the six new assemblies with either API. All eleven attempted layouts omitted the proportion field. In the [separate offline comparison](readers.md) both readers built the same three of six unseen designs. A [development replay with named rows](recheck.md) shows the three repairs, the remaining missed refusal and both angles of each model.
