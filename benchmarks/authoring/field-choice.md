# Constrain a single field edit to a live sheet

[The grammar helper](field-choice.mjs) takes one trusted SDK sheet. It has no request or answer argument. Build the grammar once before collecting requests for that sheet. Pass the returned GBNF separately to a llama.cpp decoder. The prompt, system message and displayed sheet stay unchanged.

```js
import { partGrammar } from './benchmarks/authoring/field-choice.mjs';

const sheet = sdk.partSheet(target);
const grammar = partGrammar(sheet);
const parser = await llama.createGrammar({ grammar });
// After a normal, complete generation, parse exactly one JSON value.
const part = JSON.parse(reply);
const proposal = sdk.proposeControl(target, { sheetRevision: sheet.sheetRevision, part });
```

Use the host's strict parser, completion checks and preservation policy when scoring or applying a change. Keep the original sheet revision. Rebuild after a sheet change. Always check the proposed value, affected exports and preview before applying an edit.

- `partGrammar` pairs each part with the fields offered on that row. A radius also accepts diameter. Lengths require quoted metres, centimetres or millimetres with an optional single separating space. A relative edit requires `"by"` and an explicit sign. Colors are absolute six-digit hex strings starting with `#`.
- `controlGrammar(sdk.controlSheet(target))` pairs editable metre lengths with JSON numbers and hex colors with strings. Pass the parsed tuple as `selection` to `proposeControl`. The field trial's optional annotation column has no effect.
- Both grammars allow `null`. A sheet with no rows permits only `null`. Duplicate bindings, unsupported sheet shapes or control types, read-only controls and excessive sizes throw before sampling.

## Limits

Use up to 48 rows and 8 KiB of generated ASCII grammar. Part names follow the SDK's 128-character limit with slash-separated identifiers. Control IDs use a portable subset of paths ending in `.rg`, a hash and an identifier, up to 160 characters total. The grammar allows up to four JSON whitespace characters at each inner separator, 20 digits before a decimal point and 39 after it. Control numbers can also use a one- or two-digit exponent. Longer spellings that the SDK could accept are outside this subset.

The grammar cannot decide which offered field the user meant or when to decline. It does not enforce precision, arithmetic, positive dimensions, range, changes from the current value, preservation or project freshness. A syntactically valid response can still propose a wrong edit.

## Check without inference

```sh
node test/field-choice.test.mjs
RIFFGLASS_GRAMMAR_TOOLS="$TOOLS" node test/field-choice.test.mjs
```

The second command also checks accepted and rejected strings with the pinned node-llama-cpp 3.22.4 parser in an existing trusted tools directory. It requires no weights or generation.

For the public [field trial](field-trials/PROTOCOL.md) bindings, the previous grammar is 241 UTF-8 bytes. The grammar for Freight is 617 bytes for parts and 654 for IDs. For Wayfinder it is 649 and 643 respectively. Replacing only the decoder grammar adds zero prompt bytes and zero input tokens. Parser setup and decoding overhead still need measurement.

For a new comparison, freeze both grammars for each target and keep the prompt and scoring identical within each pair. Alternate arm order within supported edits and refusals. Use fresh requests, record every attempt, and count accepted wrong edits separately from strict successes and explicit refusals.
