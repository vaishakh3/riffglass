# Keeping the name in a parts list

![The tide marker, seed counter, clockwork bird, call station, incense stand and footlights, with the orchard gate shown separately](reader-views.png)

Place a group name beside its shape, as in `four tiny #edd592 boxes (teeth)`. You can then refer to `teeth` during assembly and repaint that group after checking the model. The [SDK and CLI](../../../javascript-api.md#revise-a-row-without-measuring-the-gaps) can return either numeric dimensions or an editable layout with proportions and attachments.

## Development replay

Both sets were public before this change. **These are familiar inputs.** The [unseen comparison](readers.md) remains a 3/6 tie on the second set. No inference, retries or manual plan edits took place here.

[First set](requests.json) · [Second set](reader-requests.json) · [Results](recheck.json) · [Visibility](reader-views.json) · [Tokens](recheck-tokens.json)

| Input to the original judge | Builds on first set | Builds on second set | Required refusals |
| --- | ---: | ---: | ---: |
| [Previous numeric draft](readers.json) | 6/6 | 3/6 | 4/4 |
| `draftModel(brief).plan` | 6/6 | 6/6 | 3/4 |
| `draftLayout(brief)` | 6/6 | 6/6 | 4/4 |

The three recovered models were the seed counter, call station and footlights. Their bindings survived, including both rows of the counter. The view from the left shows its four teeth and hides the three counters. The second view reveals the counters. A model can pass a single-view review with an entire row missing. In this gallery every piece has at least 30 visible samples in one of two fitted views on a 107 × 61 grid. Each tile has its own scale. The silhouettes say little about material realism, mechanical stability or the quality of a film shot.

The original contract allowed one support per attachment. The **orchard gate is a missed refusal** for the numeric reader. Recognizing the posts by name now lets a lintel sit across the repeated group. An extra surface check found both contacts, but the original score stands. The layout correctly rejected that support. Both forms rejected the cyclic lantern, the oversized relay bank and the musical cube. The word “cube” triggered the last refusal before the piece limit could be explained.

## What matched

On all 12 supported designs both readers generated identical Riffglass source, with 68 pieces, 56 expected contacts and 139 required gaps. The judge checked each physical key, color and bounds, then repainted one named group without changing the geometry or other colors. It read the standard and editable GLBs before and after the edit with the Khronos validator and Three.js. All 48 checks per interface passed with zero errors or warnings. The [report](recheck.json) keeps one copy of matching results. The gate is excluded from those counts.

| Representation across 12 builds | UTF-8 bytes | JSON numbers | Tokens |
| --- | ---: | ---: | ---: |
| Numeric draft | 4,601 | 167 | 1,678 |
| Named layout | 4,180 | 20 | 1,335 |

Named layouts used 20.4% fewer tokens than numeric drafts on these examples. The twelve English descriptions used 903. To repeat the counts, use `js-tiktoken` 1.0.21 with `o200k_base`. Encode each raw brief and each compact `JSON.stringify` result separately, then sum the lengths. This measures only the representations. It excludes instructions, context, responses, tool calls and inference.

## Reproduce

Use Node 24.22.3 with locked dependencies at the revision adding this report. The [replay](../../../../benchmarks/authoring/layout-trials/recheck.mjs) uses the [original judge](../../../../benchmarks/authoring/layout-trials/judge.mjs) and input digests. Only a recognized diagnostic is eligible as a refusal. The gallery reads the actual numeric plans for the second set, including the gate.

```sh
proof=docs/release/agent-proof/layout
work=$(mktemp -d)
node benchmarks/authoring/layout-trials/recheck.mjs "$work/plans.json" > "$work/recheck.json"
node benchmarks/authoring/layout/reader-views.mjs "$work/plans.json" "$work/reader-views.png" > "$work/reader-views.json"
for file in recheck.json reader-views.png reader-views.json
do
  cmp "$work/$file" "$proof/$file"
done
```
