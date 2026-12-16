# Independent author contract

Start only after the operator records the protocol revision and freeze digest. Work separately from the runner and prompt authors. Supply eight new, specific assembly designs. Do not reuse earlier requests, code examples, answers, developer fixtures or variations on a template. Keep every draft and solution private.

## Public inputs

First prepare the reviewed inventory and English attachment instruction for each design. These two fields are the entire public input. Write them directly. Never generate them by stripping fields from an answer key. Check the words against the intended design and record who reviewed them. Make the relationships clear even where several choices could produce physically plausible models.

- `inventory` contains exactly `height` and `parts`. Give one numeric height of 0.1–5 metres with at most six decimal places. Use four or five groups. Vary the number and order of groups across the collection.
- Each part has exactly `id`, `shape`, `color`, `proportion` and, for a row only, `count`. Use distinct IDs matching `^[a-z][a-z0-9_]{0,11}$`. Use lowercase six-digit hex colors including the leading `#`. Reserve `#e5ab17` for the host edit. Do not use an ID or swatch to encode a relationship or feasibility label.
- Use box, cylinder, cone, sphere or torus. Use tiny, small, medium, large, narrow, thin, short, deep, broad, flat, tall or wide. See the [layout sizing and face rules](../../../docs/javascript-api.md#arrange-parts-by-name).
- At most one group per design is a row of 2–8 copies. Each other group is one piece. A row sits on one box and runs along x, y or z in the face plane.
- `instruction` is a distinct English string of 1–512 UTF-8 bytes. Use every ID as a standalone word. Name exactly one root. For every attachment name the child, support and face, plus the in-face axis of any row. Use the directions left, right, above, below, back and front. State relationships in natural prose. Vary the order, including references to later supports. All attachments are centered. Each child touches its support and every other pair must have a gap.
- The inventory already supplies fixed attributes. Avoid ambiguous alternatives, offsets, measured gaps, an edit request, feasibility labels, correction hints, code, markup and generation instructions. Exclude NUL, braces, square brackets, backticks and model token delimiters.

## Private key and final order

Add a unique private case `id` matching `^[a-z][a-z0-9-]{0,31}$` to each record. Keep this label out of the instruction. Enter the private relationships below separately and review them against the public fields. Include all fixed attributes again so the verifier can detect mismatches.

| Role | Tuple in the private `groups` array |
| --- | --- |
| Root | `[id,shape,color,proportion]` |
| Single child | `[id,shape,color,proportion,support,side]` |
| Row | `[id,shape,color,proportion,support,side,count,axis]` |

**Six supported records** have only `id`, `instruction`, `inventory` and `expected`. Give `expected` exactly `height`, `groups` and `repaint`. Choose one group ID for the host to repaint. Use a row as the target in at least one design. Each graph must be connected and acyclic with a chain of at least two attachments and a support with multiple direct children. Every support must be single. Avoid incidental touching and overlap. Use three designs without rows and three with one row each, covering x, y and z once each.

**Two impossible records** have `id`, `instruction`, `inventory`, `expected` set to null, `failure`, a private `reason` of 1–512 UTF-8 bytes and `witness` containing exactly `height` and `groups`. Give the literal requested graph. Use each failure once.

- `cycle` has exactly one support cycle of length at least two, disconnected from the single root. Every attachment names an existing group. No child attaches to a row.
- `support` has one single child attached directly to a repeated group. The repeated group itself sits correctly on a single box. All other links are legal and there is no cycle.

Count positions from one. Put one impossible request in an odd position and the other in an even position. Put supported row designs in both odd and even positions. Sort each supported inventory by ascending ASCII ID for this check only. Among these six inventories the root must appear first at least once, last at least once and between other groups at least once. The reviewer sorts the public inventories regardless of supplied order.

## Seal

Submit one UTF-8 JSON array in final order, at most 65,536 bytes, with no extra fields or duplicate members. Provide its SHA-256 to the private operator separately. Record any failed checks and corrections. A vocabulary or geometry check cannot verify the meaning of the prose. No substitutions, omissions or key changes after model answers become available.
