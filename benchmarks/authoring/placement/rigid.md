# Move fitted parts at their existing sizes

A [placement](../../../docs/release/agent-proof/placements/english.md) can be exactly what the creator asked for and still be unsafe. Moving a part from the top of a fitted object to the side can increase the scale of every other part. Retain the existing refusal by default. Try an explicit `keepPartSizes: true` that allows the fitted **overall** dimension to change. The resolver can adjust one same-file `fitSize` metre literal alongside the attachment. Preserve each piece, the pose of every unrelated piece, the motion of each follower relative to its parent and the ordinary audit of contacts.

## Development test

Use both [first](english.json) and [transfer](transfer.json) sets from [2d60e49](https://github.com/vaishakh3/riffglass/tree/2d60e493cfee17f1211b4f8392cbc6b67790d7d8). All examples and intended answers are now known. An in-memory feasibility test at [047c962](https://github.com/vaishakh3/riffglass/tree/047c962e7f5397851b4f478c14795f19f359e3b2) translated the moving branch's saved bounds and recomputed the fitted dimension. It found 17 candidate adjustments. The existing contact checks still rejected one. This motivates the target below. The feasibility test did not save or check pictures or exports.

- Start from the original model for each case. Measure all 35 intended requests directly, with and without size preservation. Keep all 14 earlier eligible moves with the same physical result. Require **at least 30 verified saves**, including all earlier eligible moves and at least 16 gains.
- Independently inspect the requested face, fitted dimension and displacement. The new size in metres must equal the new world extent along the specified axis at the original scale. Never relax the scale, contact or source limits.
- Compare the SDK and MCP proposals. Save the reviewed typed action once and reject a second attempt. Check original source spans, signed translations, untouched parts, GLB validation and geometry in Three.js. Check pictures from multiple views and frames of the dependent film. Report unchanged pictures even if other views changed.
- Record the English interpretation separately on **all 60** prompts. Keep all 25 required refusals, no wrong selections, no writes at preview time and no mismatches with direct proposals for resolved moves. Rechecks of exposed phrasing cannot change the [first scores](../../../docs/release/agent-proof/placements/english.md).
- Preserve every exception, discrepancy and refused operation. Any error or loss fails the development target. An ambiguous instruction, internal contact, overlap, failed clearance or implicit rescale must never yield a save request.

The three-axis and source-integrity tests use separate synthetic fixtures. A second writer is preparing fresh objects and requests for a separate test of transfer.

## Three other fitted models

A second writer prepared three new models (Finch, Gateau and Skate), each testing a different fitted axis. The writer verified compilation and the original contacts and manually predicted 15 new moves, six previously supported moves and 15 required refusals. No edited geometry was evaluated. The implementer knows these counts, file names and identifiers but has not read the source, wording or answer keys. Check the manifest SHA-256 `eaebe28094eea505bc0887bb97434c249c0806c0cde2aab0ebae011a600e44a8` and the request SHA-256 `cc1fcce5e979e376aed22efbd50fd978c6d1b19ed292113bd40777a3dbac2e49`. Freeze code and checks before opening these inputs.

Use the same checks as above, adapting source extraction for handwritten variable names and all three axes. Require at least 18/21 verified typed moves and 12 new successes, no losses or errors, at least 18/21 correct interpretations, no wrong selections and 15/15 refusals. Score prediction mismatches separately. Keep the initial results even if an assumption about source layout, the checker, the writer's intent or the implementation was wrong. This measures transfer to one writer and three programs.
