# Can a named layout produce a reusable model?

This is a public deterministic development benchmark. Freeze this directory before testing the new layout function. The author reviewed the existing SDK before writing these cases. No live model, held-out prompt, retry, human repair or film encoder is involved.

## Inputs and comparisons

[cases.json](cases.json) has SHA-256 `651f1c02dfddc7ab64978f48907b4885e1bd95903fea5c9933ddd7740e10ab1b`. Each of eight assemblies has three independently written inputs for the same goal.

- **Plan** supplies numeric dimensions, axes, gaps and ordered references directly to `composeModel`. This hand-specified positive control defines the intended per-key bounds. It represents what an author can already express with a complete plan.
- **Brief** calls `draftModel` on one fixed description using primitive names, proportions and hex colors. Missing names and unexpected defaults count against it. This is a descriptive baseline on these exact words.
- **Layout** calls `layoutModel` with named, possibly forward references and explicit proportions. A missing export on the earlier SDK is unavailable. It earns neither a failure nor a correct refusal.

Use Node 24 with the project's locked dependencies. From the repository root, run

```sh
node benchmarks/authoring/layout/run.mjs --baseline
node benchmarks/authoring/layout/run.mjs
```

The first command runs the two existing interfaces alone. The second requires the layout export. The earlier engine used to prepare the baseline is `b3bc0952e2e31e6a1e00d80df2ef6ee16863d0a5`. To replay on that engine, copy this benchmark directory into a clean checkout of that revision with its dependencies installed. The runner only reads files and prints JSON. A failed reference or required layout case makes the command exit unsuccessfully. Keep all failures in the output.

## Score before seeing the result

Every valid input counts once, including failures before source generation. A pass requires every stage, in order.

1. Generate the same plan twice with no change to the input. Check IDs, shapes, counts, swatches, parent IDs, direction, row axis, origin and height. A layout must retain sibling order. Compose ordinary editable source. Compile and evaluate the model.
2. Require the expected key for every physical copy, exact colors, a height error at most 10⁻⁸ of target height and matching per-key bounds within 10⁻⁶ of that height (floor 10⁻¹⁰ m). Check the specified side, centering on the two transverse axes and ordered, evenly spaced rows with positive gaps. A row spans 88% of the supporting dimension, allowing 10⁻⁵ of that dimension for six-place rounding. The tiny assembly's numeric plan uses smaller units before fitting.
3. Run a focused triangle contact query for every unordered pair. Require one checked measurement, zero unchecked, a touch along exactly the requested axis for every support and a gap for all other pairs. These particular layouts are designed to have no extra contacts. Touch does not establish mechanical stability or appearance.
4. Repaint the named group to `#e5ab17` through `repaintModel`. Require one literal change in its control, no change to the parent plan and exact equality of evaluated geometry and finishes after accounting for the intended colors on every copy.
5. Add two one-second shots. The second targets a copy of the edited group or the group itself. Change its start angle alone. Check both shot boundaries and the camera at the start of each cut. Compare standard and editable GLB bytes to the original model before and after changing the angle.

Eight invalid layouts are defined by exact edits to valid fixtures. The goal is eight first-pass valid layouts and eight correct refusals. Refusal requires a Riffglass diagnostic from the layout call itself with no input mutation. Returning a plan that fails later, a generic exception or an absent export earns no credit. No invalid prose translations or malformed numeric controls are scored.

Report compact UTF-8 bytes and the number of numeric JSON values for each structured input and numeric plan, plus UTF-8 bytes for the briefs. Include every input even on failure. Each byte count excludes wrappers, examples and tool prompts. These are input sizes and arithmetic requirements, not tokenizer counts or evidence of model success. Geometry, edit and export checks do not establish frame reuse, film quality, delivery, interchange conformance or generalization.
