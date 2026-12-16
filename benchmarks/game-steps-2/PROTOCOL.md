# Game step costs across six routes

Freeze this plan, the harness and [source hashes](plan.mjs) before measuring. Compare four variants of [b5eb110](https://github.com/vaishakh3/riffglass/commit/b5eb1109a2cd9893e0adf9a335d9014ed6e26f3f).

| Key | Directory | Changes | Added source bytes |
| --- | --- | --- | ---: |
| A | base | None | 0 |
| B | dispatch | Separate common operations from the larger built-in and method switches, avoid intermediate point and list arrays | 828 |
| C | flat | Skip the pose map when no parent or tracking query needs it, share mesh scans between adjacent placements | 692 |
| D | both | B and C together | 1520 |

We expect B to lower positive heap growth, especially on Tidelands. C may help repeated or unparented meshes, with less effect on scenes with parents or changing meshes. Check all four, including slowdowns. Source size covers `core.mjs` and `skin-motion.mjs`, before packaging.

## Method

Use one fresh Node 24.6+ process per game on one logical CPU, with the [same step loop](../game-steps.mjs) and single-threaded V8 flags. Keep dependency installation and hardware the same. Record affinity and competing work alongside the report. Hash the two experimental sources and require the other 248 files to match. The shared digest is SHA-256 of compact JSON pairs of sorted archive-relative paths and SHA-256 digests. All engines read the same demo from A.

| Game | Script | Ticks | Hz |
| --- | --- | ---: | ---: |
| Tidelands | route.json | 360 | 30 |
| Aphelion | route.json | 252 | 24 |
| Rimepost | route.json | 484 | 30 |
| Pelagic | call.json | 486 | 30 |
| Carillon | melody.json | 432 | 24 |
| Tidemark | trial.json | 486 | 30 |

Run three complete warm-ups per engine in load order. Then run eight rounds with each engine once per round. For Tidelands use `ABDC CDBA BCAD DACB CDBA ABDC DACB BCAD`. Rotate the labels one place for each subsequent game, including load and warm-up order. Each variant occupies each position twice and every ordered neighbor appears twice within rounds. Collect garbage and start a new world before every route. Keep every observation.

- Primary measures are thread CPU milliseconds for the whole route and positive V8 heap growth in bytes per tick. The CPU timer covers the input loop including sampling overhead. Collections can hide allocations. Record the number of negative heap deltas.
- Secondary measures are elapsed milliseconds per route and the nearest-rank p95 of wall time in milliseconds per `world.step` within that route. Keep raw wall samples. CPU scheduling and garbage collection can affect elapsed time.
- Pair by game and round. Report geometric means of the eight readings and of their candidate-to-A ratios. Flag an increase above 5% or a decrease above 5% only if at least six ratios point the same way. Otherwise label it mixed. Always publish the observed ratio and directional counts. These are practical screening thresholds. One process per game cannot establish independent confidence intervals.
- Look for at least two games with lower thread CPU and no flagged increase in CPU or wall p95 before calling a change a general speedup in these fixtures. Assess allocation pressure separately. A smaller heap estimate alone cannot establish a speed gain.
- Every trial, including warm-ups, must end in the same state with matching HUD, cues, events, music and result. After timing, compare fresh full-detail takes and replays including all trajectory checkpoints, omitting only each top-level build version. A separate untimed live pass includes tick zero, every player picture key, object IDs, turns, actor mirror flags and selected mesh data with texture IDs. Require identical digests, counts and no exceptions.
- This measures scripted simulation and layout. It excludes startup, rasterization, audio playback and browser input. It cannot establish device frame rates or compare renderers.

## Reproduce

Use the frozen harness and trusted archives. The benchmark imports and runs JavaScript from them. Install the baseline lockfile's dependencies in the checkout. Put the two source patches alongside this document. Use an available CPU in place of 2 if needed.

```sh
set -eu
base=b5eb1109a2cd9893e0adf9a335d9014ed6e26f3f
study="$PWD/benchmarks/game-steps-2"
dir=$(mktemp -d)
for key in base dispatch flat both
do
  mkdir "$dir/$key"
  git archive "$base" src package.json package-lock.json \
    docs/examples/tidelands docs/examples/aphelion docs/examples/rimepost \
    docs/examples/pelagic docs/examples/carillon docs/examples/tidemark | tar -x -C "$dir/$key"
  ln -s "$PWD/node_modules" "$dir/$key/node_modules"
done
for patch in dispatch flat
do
  for key in "$patch" both
  do
    (cd "$dir/$key" && gzip -dc "$study/$patch.patch.gz" | git apply --whitespace=error)
  done
done
node --test test/game-steps-2.test.mjs
taskset -c 2 node "$study/run.mjs" "$dir" "$dir/out"
node "$study/summary.mjs" "$dir/out" > "$dir/recomputed.json"
cmp "$dir/out/summary.json" "$dir/recomputed.json"
```

Retain all six compressed raw files and the summary. Each raw record contains a digest over the compact run JSON. The summary records compressed-file hashes. To check published results, run `summary.mjs` on the directory of six raw files with only the optional `summary.json` beside them and compare the output with the published summary.

A failed child leaves a local `.error` file. Continue independent games. Missing records, unexpected errors, failed equivalence checks or altered inputs invalidate the comparison. Report the failure and preserve partial evidence. Keep any subsequent run in a new directory and label it separately.
