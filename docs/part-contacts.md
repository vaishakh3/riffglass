# Measure a joint

A drawer that clears its runners and a handle floating above its mounts can both look convincing from the front. Use a [contact sheet](inspection.md) to decide which part to inspect, then measure that pair on the evaluated mesh. These checks are optional. They leave the picture and the camera flags unchanged.

```sh
node bin/riffglass.mjs inspect Cabinet --project docs/examples/workshop --contacts
node bin/riffglass.mjs inspect Cabinet --project docs/examples/workshop --pair case,drawer3/tray --json
node bin/riffglass.mjs inspect Cup --project docs/examples/workshop --pair cup,pencil1/tail --views low
```

With the [Workshop](workshop.md) defaults, the drawer has **1.5 mm clearance**. The first pencil rests on the inside floor 7 mm up. Try `cup,pencil1/body` for the second point of contact on the lip. An inset label intentionally intersects a frame. Whether to edit a joint depends on its function.

## Read a measurement

```js
import { openProject } from 'riffglass'

const project = openProject('docs/examples/workshop')
const { png, report } = project.inspect('Cabinet', {
  views: ['quarter', 'right'],
  contacts: ['case', 'drawer3/tray']
})
const { checked, shown } = report.contacts
if (checked) console.log(shown[0].kind, shown[0].distance * 1000, 'mm')
```

Use the same options with `riffglass_inspect` over MCP, adding `target`. A `draft` on that request measures the unsaved mesh. Select two **distinct** keys from `report.parts`. Repeated names collect all their pieces. An unnamed piece gets its one-based position, such as `#3`. Quote the CLI argument if it starts with `#`. A focused request accepts names beyond the summary’s first 128.

Each row gives the ordered `parts`, `distance`, `tolerance` and a `point` on the first part. Add `delta` when present to reach the second. All values use model coordinates in metres. A witness is one example among potentially many equally close locations.

| Kind | Evidence |
| --- | --- |
| `crossing` | A line segment where surfaces continue through each other. |
| `coincident` | A shared coplanar patch with matching winding. Duplicated faces are one cause. |
| `inside` | Separation above tolerance. The point on part `witness` (0 or 1) has nonzero integer winding in the other group. A buried insert is one example. |
| `clearance` | Separation above tolerance with inconclusive winding, possible on an open surface. |
| `gap` | Separation above tolerance and zero winding at the witnesses. |
| `touch` | Separation at or below tolerance without a crossing or shared patch. Optional `touchAxes` lists opposite world bounds meeting within tolerance. |

For axis-aligned boxes, one, two or three touching axes distinguish a shared face, edge or corner. For curved or rotated parts, examine the nearby surfaces. The axes describe the bounds only.

## Know what was checked

With `contacts: true` or `--contacts`, read `total = checked + separatedByBounds + unchecked`.

- `checked` counts completed triangle measurements. `counts` classifies these pairs. `shown` lists at most twelve in table order. Within each class, nearer distances come first. A reported gap can coexist with a different, closer gap outside the list.
- `separatedByBounds` counts additional pairs whose world boxes alone prove separation above tolerance. Their exact distances are unknown.
- `unchecked` counts remaining pairs. Only summaries with zero unchecked pairs give `surfaceGroups`. These sets of zero-based `parts` indices join surfaces linked by touch, intersection or shared patches, possibly through other parts. A single index can still represent several pieces or an interior component.
- `limited` records which budgets prevented more measurements. `parts` restricts broad-phase work to the first 128 labels. `pairs` restricts triangle queries to 128 pairs, starting with potentially touching bounds and then the nearest boxes. A focused query bypasses both limits. It can still return no row when `triangles` or `work` is exhausted.

The report is capped at 4,800 compact JSON bytes. One inspection indexes up to 65,536 triangles, visits at most 100,000 pairs of bounding volume hierarchy nodes, makes at most 120,000 triangle pair tests (`tests`) and sums at most 120,000 solid angles. Each summary pair gets up to 12,000 tests. A focused query can use the full budget. An interrupted search contributes no measured distance.

Measurements use the same triangle fans as the preview. Tolerance is the largest of 10⁻¹⁴ m, 10⁻⁷ times the smaller group’s bounding-box diagonal and 64 machine epsilons times the largest absolute coordinate of either group. Strict crossings and shared patches use the smaller numerical guard without the diagonal term. Very thin or distant geometry can lose precision. Coincident boundaries, inconsistent winding, open meshes and non-manifold seams can make classifications ambiguous. Winding is tested only at a closest pair. Grouped pieces may hide separate interior parts. Only the exported model pose is measured. For motion, inspect additional poses or [video frames](inspection.md#find-a-moment).

## Check a mounted row

Try a read-only draft with `riffglass draft - --json` in a checkout. Supply the two sentences on stdin.

> A tall #225599 box mast. Three small #ffba12 boxes rungs in a vertical row on the right face of the mast. Overall height 50 cm.

In the plan, `row.axis` is `y` and `place.side` is `right`. At 50 cm, each rung touches the mast along X. Adjacent rungs have 95 mm of clearance. An X row on the same wall leaves the second and third copies about 167 mm and 333 mm away from the mast. When inspecting the model, check all three pairs, starting with `mast,copy1/rungs`. A single contact for the whole group would miss both gaps.

The [offline comparison](../benchmarks/authoring/face-rows.mjs) checks meshes against hand-specified plans, including names, colors, sizes and spacing. [Before](release/agent-proof/face-rows-before.json), none of eight row descriptions matched exactly. Seven had just one touching copy. Each of four pairs shifted left and right had coincident patches. [After](release/agent-proof/face-rows-after.json), all eight rows matched, with three touches per row. All four pairs matched, with a gap between the two pieces. Five control sources and four ambiguity diagnostics stayed identical. These are development cases with repeated wording and no model calls.

The reader only proposes a layout. It uses bounding boxes and does not run contact tests. A free row to the right of a support can extend away from it. Two parts on one face with no explicit ordering can still coincide. Inspect before saving, especially with curved surfaces, additional neighbors or a resized support. Existing plans and saved source retain their authored placement.

To repeat the comparison, run `node benchmarks/authoring/face-rows.mjs`. For the earlier reader, append the path of a checkout at `0ad626bbf547fcdb494f896a56546b530f9d00b6`. Both runs use the same compiler and evaluator.

## Repair a floating bench

The [first pilot](release/agent-proof/pilot-1.json) asked for a low yellow bench with two blue supports. All three keys appeared in the six views of the final seed 17 plan. Both supports were 75 mm away from the yellow block. The side view also reveals how thin the entire assembly is.

![Bench before repair, three unconnected vertical planks](release/agent-proof/contact-before.png)

The [MCP replay](../benchmarks/authoring/contact-repair.mjs) reads the three affected declarations, measures both joints and tries one patch. It gives the seat a width of 1.08 m, depth of 0.36 m and thickness of 65 mm. The supports are placed relative to the seat. For the left side, use `box(0.075m, 0.4m, 0.31m).place(part_seat, "below", alignX = -0.76)`. The other side uses `0.76`.

![Bench after repair, a wide yellow seat resting on two blue supports](release/agent-proof/contact-after.png)

Both supports now touch the seat along Y with 688.8 mm of room between them. The preview fingerprint and file SHA protect the saved edit. The [repair report](release/agent-proof/contact-repair.json) records eight tool calls, the patch and independent checks. Both editable GLBs ([before](release/agent-proof/contact-before.glb), [after](release/agent-proof/contact-after.glb)) have 36 triangles, 5,168 bytes and zero validator errors or warnings. Three.js confirms the six before/after box clearances within 10⁻⁷ m after import. The delivery check verified a [48-frame turntable](release/agent-proof/contact-turntable.mp4) at 320×180, 24 fps and 96,000 audio samples. This manual correction stays outside the pilot scores.

## Evidence and limits

The [audit](release/agent-proof/contact-audit.json) replayed the 24 final evaluated JSON plans from the first pilot and the placement trial. Three unevaluated placement answers had no model sheet. All 24 source hashes and six-view PNG hashes matched. Of 1,995 pairs, 877 received triangle measurements and the bounds proved another 871 separate. Two dense 24-part models reached limits with 247 unchecked pairs between them. Surface groups were available for the other 22 models.

Three additional cases are worth checking against the pictures.

- Pilot bench seed 43 has two shared patches. Its supports are buried in the seat with coplanar front faces. Seed 83 instead has two crossings through the seat.
- Placement bench seed 17, relative mode, has both supports at exactly the same position. A shared patch identifies the pair. The front view alone could suggest one support is missing.
- Placement bench seed 83, relative mode, has one connected group. The supports meet the sides along X. The brief calls for them underneath. Connectivity by itself cannot check intent.

These are retrospective checks on stored answers. The audit does not measure whether a model given this evidence will make better edits.

| Warm six-view call on this shared host | Median CPU | p95 CPU | Median wall | p95 wall |
| --- | ---: | ---: | ---: | ---: |
| Ordinary inspection | 366 ms | 934 ms | 696 ms | 2,127 ms |
| With contacts | 448 ms | 1,021 ms | 795 ms | 2,452 ms |
| Contact calculation alone | 8 ms | 485 ms | 6 ms | 536 ms |

The [script](../benchmarks/authoring/contact-audit.mjs) times one warmed pair of calls per plan, alternating order, plus one geometry query on a separately loaded mesh. Process CPU includes concurrent runtime activity. Host load, JIT and collection vary. Avoid subtracting medians to estimate per-call cost. Extra compact JSON was 631 bytes at the median and 2,077 at most. MCP sends a text copy as well as structured data.

An independent distance check compares 5,000 seeded triangle pairs and 5,000 rotated box pairs with Three.js r187 and `three-mesh-bvh`, using 64-bit coordinates. Maximum absolute distance error was below 5 × 10⁻¹² m. The returned points were within 10⁻¹¹ m of their surfaces. These comparisons check distances on these fixtures, with separate tests for classification, seams, thin rails, a hollow shell, scale, containment and work limits.

Reproduce in a checkout after `npm ci`. The repair command needs FFmpeg and a fresh output directory.

```sh
node --test --test-concurrency=1 test/part-contact*.test.mjs test/inspection.test.mjs
node benchmarks/authoring/contact-audit.mjs > /tmp/contact-audit.json
RIFFGLASS_RENDER_WORKERS=1 node benchmarks/authoring/contact-repair.mjs /tmp/bench-review
```
