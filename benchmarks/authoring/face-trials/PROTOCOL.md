# Blind comparison of face placement

Can the revised English reader mount more requested groups correctly while preserving every previously correct refusal? Compare `6553f112424cfbe1bce8af73eae4fb2c30859420` with `8229d84e022a43dbd808f2d752dd50a379709811`. Use the latter engine throughout. The [development comparison](../face-rows.mjs) informed this change and stays separate.

## Freeze and schedule

Record the [manifest](freeze.json) and its SHA-256 before opening the independently authored suite. Record the suite SHA-256 before either reader runs. Use the entire file, in order, exactly once per reader. Alternate which reader runs first, starting with the earlier one. Readers receive only the public text. There is no model, retry, editing, project write, rendering, media or external service. The scorer developer and the reader developer may be the same person. They must not see the withheld requests or answers before the freeze.

The goal is **at least six more successful positive requests in total**, after subtracting any losses, and **zero losses of previously correct refusals**. A newly correct refusal cannot offset a lost one. Both tracks must be nonempty with every scheduled decision complete. Publish the full paired table, including regressions, diagnostics and incomplete work. Never replace a case or tune the scoring rules after seeing it. If a run fails outright, retain the failure and its inputs. Label later investigations separately.

## Contract

Use a UTF-8 JSON array. Each record has a unique `id`, a nonempty English `text` up to 8,192 UTF-8 bytes and `expected`. Use JSON null for a request that requires clarification. Otherwise give the reference support's name in `anchor` and one or two attached groups in `parts`. For example, a **synthetic** key might contain the following object.

```json
{"anchor":"spine","parts":[{"name":"stops","shape":"cylinder","count":3,"side":"back","axis":"y","bias":null}]}
```

Each record describes one support and at most 23 additional primitives in total. Shapes are box, cylinder, sphere, cone and torus. Sides are left, right, below, above, back or front. Specify a row axis x, y or z for multiple copies when required, and a left or right shift when required. Include both fields with null for each unconstrained value. The support shape, colors, exact dimensions, spacing and visual appeal are outside this key.

## Judge

1. Count a negative as correct only if `draftModel` deliberately refuses it with a reader `Diagnostic` of code `RG448`, context `model-brief` and nonempty message. Preserve the reason for review. Returning a plan fails the negative. The score does not establish that a refusal named the right cause.
2. Compose ordinary source, compile it and evaluate `Model`. Require exactly one support and all requested groups, counts, attached primitive shapes and evaluated copy keys. Match roles before looking at placement. Among at most six assignments prefer exact token names, contained role words, the corresponding inventory span, then a unique swatch in the role's sentence or clause. Use lowercase alphanumeric words with regular singular/plural matches. Each level outweighs three weaker matches. Resolve remaining ties by shape and count alone. A remaining tie fails.
3. Require each plan attachment to name that support and face. The plan row axis defaults to X. For a required axis, also verify separated centres along it and equal centres along both other axes. For a required left/right shift, the group's evaluated X midpoint must be on the specified side of the support midpoint. Use a centre margin of 10⁻⁷ times the largest model extent, at least 10⁻¹² m. This avoids credit for roundoff.
4. Use a focused [triangle inspection](../../../docs/part-contacts.md) per support and copy. Require `touch`, exactly the requested normal axis in `touchAxes`, and the child's near bound at the signed support face within the pair tolerance. A row's aggregate bounds cannot prove contact. Check every pair of children, including members of the same row. Bounds separated by more than the centre margin prove a gap. For every other pair require a measured gap or touch with a separating bounds axis. A crossing, shared patch, containment or uncertain separation fails. This conservative rule can reject a tangency between curved siblings.
5. Report stage counts separately from successes. A deliberate refusal of a positive or a measurable mismatch counts as a completed failure. Runtime errors and exhausted inspection budgets are incomplete failures. Keep them in all denominators. Error frequencies can overlap within a case. An early return such as an identity mismatch leaves later stages unmeasured.

This is a mechanical test of the drafted asset. It does not measure open-ended design skill, model inference success, export quality, appearance, or independence of related phrasings.

## Run

Use Node 24 in a trusted checkout with the locked dependencies installed. Store the case file, independently supplied digest and report outside the repository. Use new archive directories. The CLI verifies the scorer, tests, protocol, both readers, reader diagnostics and sorted shared-engine file digests before reading the requested suite. A digest mismatch stops the comparison.

```sh
d=benchmarks/authoring/face-trials
sha256sum "$d/freeze.json"
node --test test/face-trials.test.mjs
r=$(mktemp -d)
mkdir "$r/before" "$r/after"
git archive 6553f112424cfbe1bce8af73eae4fb2c30859420 -- src/brief.mjs src/diagnostic.mjs package.json | tar -x -C "$r/before"
git archive 8229d84e022a43dbd808f2d752dd50a379709811 -- src kernels package.json package-lock.json | tar -x -C "$r/after"
ln -s "$PWD/node_modules" "$r/node_modules"
node "$d/run.mjs" "$r/before" "$r/after" "$CASES" "$CASES_SHA256" > "$r/report.json"
sha256sum "$r/report.json"
```
