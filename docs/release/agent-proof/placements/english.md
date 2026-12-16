# Can an English instruction move a named part?

The first reader resolved **9/14** requested relations. It made **zero wrong selections** and declined **10/10** instructions requiring a refusal. It missed the [target](../../../../benchmarks/authoring/placement/english.md) of 12 exact matches. [All 24 inputs](../../../../benchmarks/authoring/placement/english.json) came from an independent author working with a train and a dispenser. The input digest was fixed before implementation. The reader and development tests were committed at [185a973](https://github.com/vaishakh3/riffglass/tree/185a973a8d373e085cce895e38c9bd046ce0c592) before the implementing agent read them.

| First attempt | Train | Dispenser | Total |
| --- | ---: | ---: | ---: |
| Correct child, support and face | 5/7 | 4/7 | 9/14 |
| Required refusals | 5/5 | 5/5 | 10/10 |
| Geometrically eligible when entered directly | 4/7 | 3/7 | 7/14 |
| English previews matching an eligible typed move | 3/4 | 2/3 | 5/7 |

The existing literal control reader proposed zero edits. In the [first report](english-first.json), the placement reader missed “over to”, “I’d like”, a question with the part as its subject, “around to” and “directly”. Two were eligible moves. No preview changed a file. The runner confirmed identical patches, measurements, fingerprints and four-view pictures for all five matching proposals, and matching refusals on the four other correct interpretations.

**Reading a request and safely applying it are different tasks.** Entering the intended request directly left seven moves ineligible. Six would cause `fitSize` to rescale pieces and one would make a new contact. The reader never applied a change. These are scripted checks of an offline grammar. They provide no model or human success rate.

To reproduce the first scores, use the reader revision above with the original [runner](../../../../benchmarks/authoring/placement/english.mjs) and input file. Run `node benchmarks/authoring/placement/english.mjs RUN_FOLDER` with a fresh output path. The first result exits 1 because it missed the target. Compare `RUN_FOLDER/english.json` against the first report and inspect the paired sheets.
