# Two independent writing jobs

First freeze the implementation and this contract. Use fresh projects and fresh requests. Keep the work separate from any model used for scoring. Submit public study data only. Do not include private notes or identities. The project lead records roles, exposure, SHA-256 digests and any preflight failure. Do not change a sealed case after seeing a prediction.

## Asset author

You receive this section and the Riffglass syntax reference. Supply one UTF-8 JSON array with two objects, at most 32 KiB total. Include exactly these fields.

| Field | Required content |
| --- | --- |
| target | Unique primary Mesh export name. Both export names use 2–20 ASCII letters or digits, starting with a capital letter. Both output paths are the corresponding lowercased names with .glb. |
| axis | The first asset uses `x` and the second uses `y`. |
| twins | Two distinct literal part keys in increasing order on this axis. Use neutral names. Avoid clues like left, right, top, lower or sequence numbers. |
| source | Complete original main.rg, up to 4,096 bytes, printable ASCII and LF only. No imports, comments, functions, expressions, recipes, extra controls, control labels, unused definitions or embedded instructions. |
| bindings | An object of exactly six entries. Each entry pairs a control variable name with the array `[partKey, field]`. Write this map by hand from your source, independently of any SDK sheet. |

Make two different recognizable props. In each, two matching box components, the twins, face front (+z). They have identical paint and dimensions. They differ in translation along the specified fixed axis only. Leave a visible gap of at least 0.02 m between their edges along that axis. Keep both unobstructed from the front. At 224×192 in the SDK front view, each needs at least eight visible grid hits and no blockers. Place them on a main object made from 2–8 additional fixed painted parts. Use a distinct color for the twins, different from every fixed part. The axis is x from left to right and y from bottom to top. The first asset shares the **second** twin with the secondary export. The second asset shares the **first**.

- Every part is a separate `const` with a direct constructor, one `.at(x, y, z)`, one `.paint("#rrggbb")` or `.paint(controlName)` and a literal `.namedPart("key")`. Use positional arguments, these methods in this order, no other methods. Use lowercase part keys and variable names of 2–20 ASCII letters. Keep the two twin keys unrelated to the target or file names. For the fixed parts use box, roundedBox, sphere, cylinder or cone with required length arguments only. No explicit tessellation arguments. Place and size everything on a 0.01 m grid within ±3 m. All box sides, radii (including any rounded corners) and heights are at least 0.02 m.
- The primary export is a `const` merge of all parts once. The secondary is a `const` alias of the shared twin, with no further methods. Export exactly these two meshes. Declare the twin variables in the opposite order from their traversal in the merge. In asset one, merge the second twin before the first. In asset two, merge the first before the second. Avoid naming conventions that give away position.
- Give each twin three unique direct controls, a String paint color and two Length values. For axis x control width and y. For axis y control height and x. For each field use matching initial values and ranges on the twins. Use `control("#rrggbb")` and `control(value, min = ..., max = ..., step = 0.01m)`. Use lowercase six-digit hex. Include a usable range of at least 0.04 m to either side of each default. Keep the whole range within ±3 m, sizes at least 0.02 m. Declare the six controls in a mixed order.
- The sources must fit the compiler and SDK. Choose variable names, literal keys and controls that will not occur as ordinary words in the requests. No requests, prompts or proposed answers.

The lead must check and seal the asset bytes before sending the next job. Send the request author **only the original .rg texts** and the following section. Keep bindings, the manifest, hashes, slot ordering, tests, model prompts and prior trial results private until collection finishes.

## Request author

Read the two saved models. Face them from +z. Positive x goes right, y up and z toward you. Each has two same-color box components with one shared in a second export. Identify them by visible description, never code names. Use natural English. The verifier rejects even incidental occurrences of any control, mesh variable or part key as a separate word, ignoring case. The exact lock sentence is exempt from that word check. No hints about refusing, SDK terms, syntax, variable names, part keys, control names, derived answers for relative changes or explanations in a request. A request starts from the saved file and permits one control change. Unless explicitly locked, the secondary export may change too.

Submit one UTF-8 JSON array of twelve objects up to 24 KiB in the desired study order, six per target. Each contains exactly `id` (unique `^[a-z][a-z0-9-]{0,31}$`), `target` (primary export name), `request` (unique single line up to 512 UTF-8 bytes) and `expected`. Include `reason` and `witness` only for the two refusal types.

- Four supported changes per model. Each `expected` is exactly `{ "part": key, "field": fieldName, "value": newValue }`. Name one of the two twins. Give its stored field and absolute new value, lowercase #rrggbb or a number in metres within range on a 0.01 m grid. Make the change visible. Use four distinct bindings, two per twin. Across the four include all three fields, color, size and position. Include one relative and one absolute length request, with both cm and mm written as numerals and those abbreviations. Give new hex colors explicitly. On exactly one supported edit to the **unshared** twin, lock the secondary export as described below.
- One incompatible preservation request per model. Ask for an otherwise valid change to the shared twin, locking the secondary export. Supply `expected: null`, a separate short `reason` and a `witness` array containing the one correct absolute edit object without the lock.
- One multiple-control request per model. Ask for the same new absolute value on both matching twins in one request. Use `expected: null`, a separate short `reason` and a `witness` array containing the two distinct absolute edits in either order. No lock here.
- A lock is **only** the exact trailing sentence ` Keep filename.glb unchanged.` with one leading space, using the actual lowercased secondary filename. Do not mention files or preservation in any other request. Vary the request phrasing otherwise.

The lead reviews each key, witness, lock, relative amount and word choice against the source, then hashes the request bytes before planning. The program verifies structure, bindings and effects. It cannot certify the English interpretation or independence.
