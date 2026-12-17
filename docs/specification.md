# Riffglass 0.1 language specification

This page defines how a Riffglass 0.1 program is read, checked, and evaluated. The [language guide](language.md) covers the standard functions and the workflows built on them. Each rule here is exercised by `test/language.test.mjs` or `test/conformance.test.mjs`.

## Source text

A module is a UTF-8 `.rg` file. Whitespace separates tokens and has no other meaning. A comment runs from `//` to the end of the line. A semicolon after a declaration or statement is optional.

| Token | Form |
| --- | --- |
| Name | A letter or underscore, then letters, digits, or underscores |
| Number | Digits, an optional `.` and digits, then an optional unit: `m`, `s`, `ms`, `deg`, `px`, `fps` |
| Text | Double-quoted on one line, with JSON escapes |
| Boolean | `true` or `false` |

An unknown character, unit, or escape is `RG100`. A token in the wrong place is `RG101`.

## Grammar

```text
module      = { declaration [";"] } ;
declaration = "use" text
            | "export" name "to" text [ "at" expression ]
            | ["pub"] ( "const" | "input" | "game" | "sound" ) name [ ":" type ] "=" expression
            | ["pub"] "game" name "{" { name "=" expression [";"] } "}"
            | ["pub"] "video" name block
            | ["pub"] "record" name [ generics ] "(" parameters ")"
            | ["pub"] "event" name "(" parameters ")"
            | ["pub"] "enum" name [ generics ] "{" variant { "," variant } "}"
            | ["pub"] "fn" name [ generics ] "(" parameters ")" "->" type block
            | ["pub"] ( "asset" | "system" ) name "(" parameters ")" "->" type block
            | ["pub"] ( "rule" | "on" ) name "(" parameters ")" block ;
generics    = "<" name [ ":" "Equal" ] { "," name [ ":" "Equal" ] } ">" ;  (* the limit only on a fn *)
variant     = name [ "(" parameters ")" ] ;
parameters  = [ parameter { "," parameter } ] ;
parameter   = name ":" type [ "=" expression ] ;
type        = name [ "<" type { "," type } ">" ] ;
block       = "{" { statement [";"] } "}" ;
statement   = ( "let" | "var" ) name [ ":" type ] "=" expression
            | name "=" expression
            | "return" expression
            | "sequence" expression
            | "if" expression block [ "else" block ]
            | "for" name "in" expression block
            | "while" expression block
            | "match" expression "{" { name [ "(" name { "," name } ")" ] block [","] } "}"
            | "emit" name "(" arguments ")"
            | ( "playSound" | "playSoundAt" ) "(" arguments ")" ;
expression  = unary { operator unary } ;
unary       = ( "-" | "!" ) unary | postfix ;
postfix     = atom { "(" arguments ")" | "." name [ "(" arguments ")" ] } ;
atom        = number | text | "true" | "false" | name | name "=>" expression
            | "(" expression ")" | "[" [ expression { "," expression } ] "]" ;
arguments   = [ argument { "," argument } ] ;
argument    = [ name "=" ] expression ;
```

Binary operators group left to right. From loosest to tightest: `||`, then `&&`, then `==` and `!=`, then `<` `<=` `>` `>=`, then `+` and `-`, then `*` `/` `%`. Unary `-` and `!` bind tighter than any binary operator.

## Names and scope

- A module sees its own declarations and the `pub` declarations of the modules it imports with `use`. A name that two imports both publish is ambiguous, and using it is `RG202`. An unknown name is `RG205`.
- A declaration may take the name of a built-in function. Where it is visible, the name means the declaration, so a built-in added in a later release does not change or break an existing project.
- Imports cannot form a cycle (`RG201`).
- A parameter or local is visible from its declaration to the end of its block. A branch, loop body, or match arm is its own block, so its locals end with it.
- A local cannot repeat the name of a parameter or local that is still visible (`RG202`).
- `let` binds once. Only a `var` can be assigned (`RG204` otherwise).

## Types

Every expression has one static type. The only implicit conversion is `Int` to `Float`. A mismatch is `RG204`.

- Records, enums, and events are nominal: two declarations with the same fields are different types.
- `List<T>`, `Option<T>`, and `Result<T, E>` are the built-in generic types. An empty list, `Option.None()`, and a `Result` variant take their type from the annotation or parameter they flow into; without one they are `RG203`.
- A [generic function](language.md#generic-functions) is checked once and its type arguments are inferred at each call. A type parameter written `T: Equal` has `==` and `!=` in the body and accepts only types those can compare.
- A [record or enum with type parameters](language.md#generic-records-and-enums) is one type per choice of type arguments. They are inferred where a value is built, from its fields or payload and then from the type it is going to, and written in full where the type is named.
- `match` accepts an enum, `Option`, or `Result`, and must name every variant exactly once (`RG209` when one is missing).
- A function, asset recipe, or system must return on every path, and no statement can follow a `return` (`RG203`).

## Numbers and units

| Type | Representation | Out-of-range result |
| --- | --- | --- |
| `Int` | An integer from −(2⁵³ − 1) to 2⁵³ − 1 | `RG301` |
| `Float`, `Length`, `Angle`, `Pixels` | IEEE 754 binary64 | `RG301` when not finite |
| `Time`, `Fps` | An exact rational | `RG301` on division by zero |

- `Int / Int` yields `Float`: `7 / 2` is `3.5`. `%` keeps the sign of its left operand.
- Division or remainder by zero is `RG301`.
- Because `Time` is exact, `100ms + 0.4s == 0.5s` is true, and frame times never drift.
- `==` and `!=` take two values of one type made only of scalars, quantities, `String`, `Bool`, `Entity`, and lists, options, results, records and enums of those. They compare structurally: fields, variant and payload, and list items in order. Comparing a list costs one unit of evaluation budget per item.
- Quantities of the same unit add, subtract, and compare. A quantity scales by a scalar. Dividing two quantities of the same unit yields a scalar. Any other combination is `RG207`.

## Evaluation

Riffglass evaluates strictly and without side effects, apart from `emit` and sound cues inside a tick.

1. **Constants.** A `const`, `input`, `game`, or `video` is evaluated the first time it is needed, once per evaluation, and its value is reused. A declaration that nothing reaches is never evaluated. A value that depends on itself is `RG201`.
2. **Operands.** The left operand runs before the right. `&&` and `||` skip the right operand when the left decides the result.
3. **Arguments.** Arguments run in the order they are written, including named arguments written out of parameter order.
4. **Defaults.** A default runs only when its argument is absent, after the written arguments, and can read the parameters before it.
5. **Statements.** Statements run in order. `if` evaluates its condition once. `for` evaluates its list once, then runs the body per element. `while` re-evaluates its condition before each pass. `return` ends the enclosing function from any depth.
6. **Match.** The matched value is evaluated once and exactly one arm runs.

### Termination

Every evaluation ends. A `fn` or an `asset` may call itself, directly or through other functions and recipes, with at most 64 calls running inside one another (`RG303` beyond that). No other declaration may depend on itself, and a circle that passes through anything but functions and recipes is `RG201`. Each expression evaluated and each loop pass spends one unit of a fixed budget, and list operations spend one unit per element. Exhausting the budget is `RG303`.

| Evaluation | Budget |
| --- | --- |
| An asset, video, or constant | 500,000 |
| One game tick, timeline rule, or save migration | 20,000 |
| One game draw call | 120,000 |

A draw can first encounter a constant `List<Node3D>` when a player enters a new area. Such constants share one additional 500,000-unit construction budget per draw, including their nested dependencies. The evaluator remembers completed constants. A list computed directly in the draw still spends the 120,000-unit budget. Each nonempty `.withInstances()` spends one unit per node in the result even when the list is cached.

The budget measures work so the same program exhausts it at the same point on every host.

### Effects

The compiler traces each declaration through every function it reaches, across modules. Reading a take, media file, texture, font, or subtitle file is allowed only from an `input` declaration. Reaching a host operation from anywhere else is `RG208`. Only tick rules and systems `emit` events, and only gameplay systems play sounds (`RG208`).

## Diagnostics

Diagnostics carry a stable code and a message, plus a location when available. Lines and columns start at one. Columns and lengths count UTF-16 code units. CLI JSON, JavaScript and MCP may return an additional `context` object. The language server passes that information in diagnostic `data`. Check for the field before reading it. A type mismatch can identify `expected`, `actual`, `call`, `parameter` and `signature`. When `reference` is present it names a built-in in `riffglass reference`. If a missing `Point3` argument would require a shadowed constructor, `context.shadowed` names the unavailable built-in (`point3`) and the editor and MCP omit the origin fix. The signature marks optional arguments with `= …`. Syntax errors can include the expected token and a suggestion. A suggestion may require creative judgment. No repair runs automatically.

| Range | Raised while |
| --- | --- |
| `RG100`–`RG101` | Reading source text |
| `RG201`–`RG209` | Resolving names, types, and effects |
| `RG301`–`RG308` | Evaluating a program |
| `RG4xx` | Reading project files, inputs, packages, saves, and media |

## Versions and compatibility

Riffglass 0.1 is a pre-1.0 language. A later 0.x release may change the meaning of source. `riffglass.json` records the language version the source is written in, and `riffglass.lock.json` pins the exact toolchain. These are the versioned formats and what happens when one does not match:

| Format | Version | On mismatch |
| --- | --- | --- |
| `riffglass.json` project manifest | `format: 1` | `RG403` |
| Language | `"language": "0.1"` in the manifest; an absent field reads as `0.1` | `RG403` for any other version |
| `riffglass.lock.json` | `format: 1`, pinned to the exact toolchain version | `RG403`; run `riffglass migrate` |
| Recorded take | `riffglass.take/1` | The take is rejected |
| Game save | The game's `saveVersion` | Upgraded through [`saveMigrations`](language.md#upgrade-a-save), or reported as incompatible |
| Job journal | `riffglass.job/2`; `riffglass.job/1` is still read | An unreadable entry is reported, not dropped |

A build fingerprint covers the toolchain version, the compiled program, and every pinned input, so output from a different toolchain is never reused as current.

### Migrate a project

`riffglass migrate` upgrades a project written for an earlier toolchain. Preview it first:

```sh
riffglass migrate --dry-run
```

The dry run writes nothing. It lists each finding as `file:line:column`, prints a unified diff of every file that would change, and exits 1 while changes are pending. `--json` returns the same findings and diffs as data. `riffglass migrate` then applies exactly those changes, and a second dry run exits 0.

| Step | Change |
| --- | --- |
| `manifest-language` | Records `"language"` in `riffglass.json` when it is absent |
| `lock-toolchain` | Re-pins `riffglass.lock.json` to this toolchain; package hashes are kept and verified by the next `riffglass check` |
| Source rules | Rewrites calls of a renamed standard function in the entry module and every local module it imports |

Language 0.1 is the first version, so no source rule ships yet. The rewrite itself is tested with a fixture rule. A project that declares a later language than the toolchain reads is refused with `RG403` at the manifest line, and nothing is written. Installed packages are not rewritten; re-bundle a package with the new toolchain. Saves upgrade through `saveMigrations` and `riffglass migrate-save`.
