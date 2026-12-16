# Use the names in the failing call

For a mesh named `Petal` and a single visible position named `mooring`, a
`Node3D` mismatch now points to those two names. You still choose a unique
quoted ID. If the position is missing or several positions are visible, the
compiler asks for a `Point3` without choosing one. Entering a bare `at`
when the position is expected can also yield “mooring has type Point3.”

The compiler can show up to four short numeric arguments in their original
order. A typed initializer in a call receives syntax guidance. Only a
separate, compiler-checked edit can appear as a fix. A note about syntax
cannot establish that the given labels, units or values fit the function.
The checker still rejects all invalid inputs in this comparison.

## Measurement

The [before and after receipt](local-guidance.json) compares each complete
formatted error, including the original line and caret. Counts use the
pinned o200k_base encoding. They exclude the surrounding model request.
The JSON column counts a single compact serialization of the diagnostic.

| Group | Cases | Changed notes | Formatted bytes | Formatted tokens | JSON tokens |
| --- | ---: | ---: | ---: | ---: | ---: |
| [Archived direct replies](pilot-1.json) | 9 | 5 | 1,682 → 1,569 | 555 → 543 | 751 → 727 |
| [Frozen call inputs](../../../benchmarks/authoring/call-trials/cases.mjs) | 6 | 6 | 1,273 → 1,151 | 378 → 352 | 665 → 612 |
| [New examples](../../../test/fixtures/local-guidance.mjs) with context | 14 | 14 | 2,953 → 2,827 | 810 → 808 | 1,186 → 1,248 |
| Controls with missing, ambiguous or unsuitable names | 12 | 0 | 1,611 → 1,611 | 425 → 425 | 423 → 423 |

The six call notes alone went from 155 to 129 tokens. The two numeric
examples cost three extra tokens together. Five new examples gained
type hints on unknown names, so structured responses in that group grew.
All 41 invalid scripts retained their original codes, messages and locations.
All six valid reference repairs produced byte-identical serialized programs.

The [separate archive replay](local-guidance-archive.json) kept the
[previous outcomes](guidance-after.json). Five of nine first errors
received a suggestion, zero scripts compiled after one offered edit,
five of five isolated fixes preserved the checked scene, and all five
unsafe edits stayed withheld. The 26 additional controls were written
for this diagnostic change. They exercise visibility and wording. These
are software tests. No new inference or model success rate was measured.

## Reproduce

Use Node 24 in a checkout with the normal development dependencies.
Set `OLD` to a new empty directory and `TOKENS` to a local installation
of js-tiktoken 1.0.21. Omit `--tokens` to measure bytes only.

```sh
git archive b7bbd563e5a3560f1c5c371918dc2bed7cda511d src | tar -x -C "$OLD"
node benchmarks/authoring/local-guidance.mjs "$OLD" --tokens "$TOKENS"
node benchmarks/authoring/argument-guidance.mjs
node --test --test-concurrency=1 test/local-guidance.test.mjs
```

Use trusted local source for the baseline compiler. Existing model
receipts depend on the recorded compiler version. Replay those on the
original revision so regenerated feedback remains identical.
