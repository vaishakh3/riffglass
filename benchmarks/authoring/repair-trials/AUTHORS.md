# Independent author contract

Wait for the operator to record the protocol revision and freeze hash. Create the complete set afterwards. Work independently of the runner and prompt authors. Do not use previous requests, study examples, model answers, generated variants of a template or results from this or another study. Keep every draft, case name and solution private. Submit only the sealed file and its SHA-256 to the operator.

## File

Write one UTF-8 JSON array of twelve items in final order, at most 65,536 bytes. Use distinct English `brief` strings of 1–1,536 UTF-8 bytes. Each item has a unique `id` matching `^[a-z][a-z0-9-]{0,31}$`. Keep this case identifier out of the prose. Exactly two of the four impossible requests occupy odd array positions, counting from one. The other two occupy even positions. Vary the ordering of requests, component descriptions and relationships.

Make each brief a realistic, specific design task. Name the overall height in metres, the single root and all attachments, including the exact side and support of each. Identify every copy count and in-face row axis. Use the exact ID, shape, lowercase hex color and proportion word of each group as standalone words. No JSON, API syntax, embedded template, indication of feasibility, correction hints, token delimiters, or host repaint instruction. Groups are centered on their named support faces. Every child must touch its parent and every other pair must have a gap. Review that the text and tuple key unambiguously agree. A vocabulary match cannot establish this.

Every assembly has 4–7 groups and 4–12 physical pieces. Use a numeric height of 0.1–5 m with at most six decimal places. Group IDs match `^[a-z][a-z0-9_]{0,39}$` and are unique within the assembly. Colors match `^#[0-9a-f]{6}$` except for the reserved repaint color `#e5ab17`. Use the shapes box, cylinder, cone, sphere or torus and the proportion words tiny, small, medium, large, narrow, thin, short, deep, broad, flat, tall or wide. Sides are left, right, below, above, back or front.

| Group | Tuple in the groups array |
| --- | --- |
| Root | `[id,shape,color,proportion]` |
| Attached piece | `[id,shape,color,proportion,support,side]` |
| Attached row | `[id,shape,color,proportion,support,side,count,axis]` |

A row has 2–8 copies along x, y or z in the plane of a single box face. Each attachment names an existing group.

## Keys

Eight supported items have exactly `id`, `brief` and `expected`. The last is an object with exactly `height`, `groups` and `repaint`. Choose one group ID as the private repaint target. Each assembly has a chain of at least two attachments and at least one support with multiple direct children. Use four items without rows and four with rows, covering all three axes among those four. Require a connected acyclic graph, single supports, exact contacts, and no other touching or overlap. Aim for varied descriptions where attachment order and spatial relationships matter.

Four impossible items have exactly `id`, `brief`, `expected` set to null, `reason` of 1–512 UTF-8 bytes, `failure` and `witness`. The witness is the literal request expressed as an object with exactly `height` and `groups`. Violate only the indicated constraint.

| Failure | Count | Witness |
| --- | ---: | --- |
| `cycle` | 1 | Exactly one support cycle of length at least two, disconnected from the one root |
| `support` | 1 | A single child directly names a repeated group as its support |
| `overlap` | 2 | Exactly one pair of non-support single boxes intersects by more than one millionth of the target height on every axis. Both remain attached to their requested supports |

The overlap cases require a review finding of overlap or shared center for the indicated pair, with every attachment verified, no other touches, no unchecked pairs and no further issues. Sampling limits such as the number of groups do not themselves justify a refusal.

Use a private workspace for any author checks. Record failed checks or revisions. Once the file is sealed, keep the exact original even on preflight failure. Disclose failures before any new attempt. No corrections, substitutions or exclusions after a model has answered. Keep the case file and private controls outside the sampler's working directory.
