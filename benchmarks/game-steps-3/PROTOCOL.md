# Resolved game calls across six routes

This follow-up tests whether selecting common handlers while binding calls improves simulation cost without a wall-time penalty on these fixtures. The [earlier dispatch study](../game-steps-2/PROTOCOL.md) motivated the hypothesis. Its Aphelion wall p95 rose while CPU was mixed. Calls outside the earlier compact handlers take an extra path through those handlers before reaching their own logic. That extra work is one possible explanation. Variation in compilation, collection and scheduling remains possible. A fresh control is essential.

Freeze this document, the [manifest](plan.mjs), the harness and the three patches before measuring. Use independent copies of revision `b5eb1109a2cd9893e0adf9a335d9014ed6e26f3f` for every engine. Only these two files may differ, `src/core.mjs` and `src/compiler.mjs`. Byte counts cover their combined source before packaging.

| Key | Archive | Change relative to the base | Added bytes |
| --- | --- | --- | ---: |
| A | base | Unmodified control | 0 |
| B | dispatch | Earlier split of scalar, layout, Point3 and list operations, with the associated temporary array reductions | 828 |
| C | classified | Keep B's common operations and reductions. Mark resolved calls to those handlers in the compiler and send other calls directly to the general handlers | 2210 |
| D | interaction | Extend C with a separate group for HUD items, collision and body operations, view projection and scene queries | 4330 |

C and D add hints only after binding, using resolved builtins and receiver types. Each marked site adds 13 bytes per occurrence in the full declaration JSON. Report this cost for every game. Old unmarked declarations remain executable. Project functions, enum variants and unrelated methods sharing a name stay on their original paths. No variant tests a game name, route, frame or project location.

## Decision

C versus A is the primary comparison. Remeasure B versus A as a replication. Assess D versus A separately as an exploratory alternative. Also report C versus B and D versus C to describe the incremental changes. A gain over A alone cannot establish that the compiler hint helped. A gain for D cannot replace a failure for C. The routes informed this design, so these are follow-up results on familiar workloads.

- Pair by game and round. Use geometric means of eight readings per engine and eight candidate-to-control ratios. Count lower and higher pairs, excluding ties. Flag lower only below 0.95 with at least six lower pairs. Flag higher only above 1.05 with at least six higher pairs. Otherwise label the outcome mixed. Classify before rounding.
- The screen for each variant against A requires lower thread CPU on at least two games and zero games with higher CPU or higher wall p95. A flagged increase on Aphelion blocks the screen just like one on any other route. Report the two Aphelion ratios explicitly, including mixed observations. Passing this screen does not prove equivalence or a gain on a new workload.
- Keep all routes, checks and observations. Report increases, mixed outcomes and failures alongside any improvements. Use no pooled cross-game statistic or confidence interval. Rounds share a process and can be correlated.

## Procedure

Use the same host and installed dependencies throughout. Record the revision, frozen harness hash, Node and V8 versions, hardware, CPU affinity and competing work. Use Node 24.6 or newer with thread CPU timing, preferably the earlier v24.22.3. Pin the parent and its children to one available logical CPU. Each game gets a fresh child with `--single-threaded --v8-pool-size=1 --expose-gc`. Disallow inherited `NODE_OPTIONS`.

| Game in order | Script | Ticks | Hz |
| --- | --- | ---: | ---: |
| Tidelands | route.json | 360 | 30 |
| Aphelion | route.json | 252 | 24 |
| Rimepost | route.json | 484 | 30 |
| Pelagic | call.json | 486 | 30 |
| Carillon | melody.json | 432 | 24 |
| Tidemark | trial.json | 486 | 30 |

Verify the two source hashes per archive and the other 248 files together before importing engines. The common digest uses compact JSON pairs of sorted relative paths and file SHA-256 digests. All four engines read the same project and command file from A. Input hashes, tick counts, tick rates and schedules are fixed.

Run three complete warm-ups per engine in load order, then eight rounds of one complete route per engine. For Tidelands use `ABDC CDBA BCAD DACB CDBA ABDC DACB BCAD`. Rotate all labels by one for each subsequent game, including load and warm-up order. Each engine occupies each position twice. Each ordered neighbor occurs twice within rounds. Collect garbage, yield once and start a fresh world before every route.

- Keep the [earlier timed loop](../game-steps.mjs). Record per-route thread user plus system CPU milliseconds including sampling overhead. For each route calculate the nearest-rank p95 in milliseconds of the individual `world.step` wall times. Retain every measured sample. Scheduling and garbage collection can affect the wall times.
- Also report elapsed milliseconds per route, positive V8 heap growth per tick and the number of negative deltas in the raw trials. Collections may mask allocations. Treat these as secondary observations.
- Every route including warm-ups must end in the same state, HUD, events, cues, music and result. After timing, compare complete full-detail takes and replays including checkpoints, excluding only top-level build versions. A separate live pass starts at tick zero and checks every player picture key, object ID, turn, actor mirror flag and selected mesh with texture IDs.
- Require the same executable declarations after removing only recognized hints on resolved operations. Record uncompressed declaration bytes and marker counts, including repeated occurrences. Check that A and B have no hints, C and D agree on compact counts, only D can use interaction hints, and the hint bytes explain the complete size difference.
- The study excludes compilation time, rasterization, audio playback, browser input and startup. Source and declaration bytes do not measure a deployed page.

## Reproduce

Use trusted archives. Their JavaScript will execute locally. Install the baseline lockfile dependencies once. The following Bash commands prepare four fresh trees, check synthetic programs, and print the digest without timing any game. Each patch applies independently to A.

```bash
set -euo pipefail
unset NODE_OPTIONS
base=b5eb1109a2cd9893e0adf9a335d9014ed6e26f3f
study="$PWD/benchmarks/game-steps-3"
dir=$(mktemp -d)
for key in base dispatch classified interaction
do
  mkdir "$dir/$key"
  git archive "$base" src package.json package-lock.json \
    docs/examples/tidelands docs/examples/aphelion docs/examples/rimepost \
    docs/examples/pelagic docs/examples/carillon docs/examples/tidemark | tar -x -C "$dir/$key"
  ln -s "$PWD/node_modules" "$dir/$key/node_modules"
done
gzip -dc "$study/../game-steps-2/dispatch.patch.gz" | patch --batch --fuzz=0 -p1 -d "$dir/dispatch"
for key in classified interaction
do
  patch --batch --fuzz=0 -p1 -d "$dir/$key" < "$study/$key.patch"
done
node --test test/game-steps-3.test.mjs
for key in dispatch classified interaction
do
  node "$study/check.mjs" "$dir/base" "$dir/$key" "$key"
done
node "$study/run.mjs" --freeze
```

Record that hash and the harness revision externally before starting. Set `FROZEN_SHA256` to the recorded value. Use the same shell and an available CPU in place of 2 if needed.

```bash
taskset -c 2 node "$study/run.mjs" "$dir" "$dir/out" "$FROZEN_SHA256"
node "$study/summary.mjs" "$dir/out" > "$dir/recomputed.json"
cmp "$dir/out/summary.json" "$dir/recomputed.json"
```

Preserve all six compressed records and the summary. The records include checksums of compact run JSON. The summary includes compressed-file checksums. Keep any child errors and partial records. A failed child leaves a local `.error` and independent games continue. Missing, reordered or malformed records, altered inputs, digest mismatches or errors invalidate the comparison. Keep any later attempt in a new directory with a separate label.
