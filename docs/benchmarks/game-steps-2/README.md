# Game step costs across six routes

**Keep the original engine.** Dispatch and the combined patch each lowered route CPU time in five games. Both raised the p95 step time in Aphelion. Flat alone lowered CPU time in one game and raised it in Pelagic. All three failed the [decision rule](../../../benchmarks/game-steps-2/PROTOCOL.md), which requires lower CPU time in at least two games and no flagged increase in CPU time or wall p95.

[Dispatch](../../../benchmarks/game-steps-2/dispatch.patch.gz) separates common operations from larger built-in and method handlers and avoids temporary point and list arrays. [Flat](../../../benchmarks/game-steps-2/flat.patch.gz) skips an unnecessary pose map and shares mesh scans between adjacent placements. The columns labeled “Both” measure the two changes together. The control is [b5eb110](https://github.com/vaishakh3/riffglass/commit/b5eb1109a2cd9893e0adf9a335d9014ed6e26f3f).

## Change from the original

CPU covers the whole route on the simulation thread. Wall p95 is the nearest-rank 95th percentile of individual `world.step` times within each route. Each percentage is the geometric mean of eight candidate-to-control ratios expressed as a change. Parentheses count rounds with a lower time out of eight. **Bold** marks a change greater than 5% with at least six rounds in the same direction. The rule uses unrounded values.

| Route | Dispatch CPU | Dispatch p95 | Flat CPU | Flat p95 | Both CPU | Both p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [Tidelands](raw/Tidelands.json.gz) | **−31.2%** (8) | **−23.3%** (6) | −4.2% (5) | −2.2% (6) | **−38.9%** (8) | **−30.8%** (7) |
| [Aphelion](raw/Aphelion.json.gz) | +5.0% (4) | **+9.2%** (2) | +3.1% (3) | +4.2% (2) | +3.0% (2) | **+7.3%** (2) |
| [Rimepost](raw/Rimepost.json.gz) | **−14.6%** (6) | **−21.8%** (6) | −7.6% (5) | +3.1% (2) | **−22.9%** (7) | **−33.0%** (6) |
| [Pelagic](raw/Pelagic.json.gz) | **−13.3%** (7) | **−41.0%** (6) | **+7.8%** (1) | **−37.4%** (7) | **−14.9%** (7) | −34.6% (4) |
| [Carillon](raw/Carillon.json.gz) | **−28.2%** (7) | −14.3% (5) | **−15.1%** (6) | −16.5% (5) | **−25.7%** (7) | **−22.8%** (7) |
| [Tidemark](raw/Tidemark.json.gz) | **−39.5%** (8) | −20.9% (5) | +0.3% (5) | **−9.5%** (6) | **−27.6%** (8) | **−22.1%** (7) |

The [summary](summary.json) gives absolute times, ratios, counts in both directions, elapsed time and positive heap growth per tick. Dispatch reduced positive heap growth in four games and the combined patch in five. Flat raised it by 8.5% in Tidemark. Garbage collection can mask allocations. Lower heap growth alone cannot establish faster execution.

### What happened in Aphelion

Across the eight rounds, the geometric mean of p95 rose from 3.559 ms to 3.885 ms with dispatch and 3.820 ms with both patches. Each was higher in six of eight rounds. Dispatch CPU was mixed at 1.04985 times the original, split four rounds each way.

After scoring, we checked which tick set each p95. In a 252-tick route, rank 240 determines p95. That step fell between ticks 144 and 180, before the final shot, in seven original runs, six dispatch runs and seven combined runs. The [aiming guide](../../examples/aphelion/main.rg) repeatedly simulates spheres and projects their positions onto the HUD. That makes the guide worth profiling, though these observations cannot isolate a cause. Dispatch p95 ratios ranged from 0.87 to 1.67 across rounds.

## Run conditions and checks

The run used Node 24.22.3 and V8 13.6.233.17-node.63 on Linux x64 with an AMD EPYC 7763. We pinned the study to logical CPU 2 with `taskset -c 2`. Each game ran in one fresh process with `--single-threaded --v8-pool-size=1 --expose-gc`. Concurrent work included Blender and numerical jobs on CPU 0, rig processing on CPU 3 and browser work on CPU 1 later in the run. The shared host and repeated rounds in one process limit precision.

Three warm-ups per engine per game preceded eight rounds with balanced order. We retained all 192 measured routes and 80,000 step samples. Every warm-up and measured route agreed on the final state, HUD, events, cues, music and result. Full-detail takes and replays matched including checkpoints, excluding only the top-level build versions. A separate pass matched all 2,506 live snapshots per engine, including tick zero in each game and the mesh detail actually selected. The timings cover simulation and layout. They exclude startup, rendering, audio playback and browser input.

## Verify offline

The game links above open the original compressed records. Run from the repository root with Node 24.6 or newer to verify their checksums, recompute the summary and compare it byte for byte.

```sh
set -eu
data=docs/benchmarks/game-steps-2
copy=$(mktemp)
node benchmarks/game-steps-2/summary.mjs "$data/raw" > "$copy"
cmp "$data/summary.json" "$copy"
```

The [protocol](../../../benchmarks/game-steps-2/PROTOCOL.md#reproduce) gives separate instructions for a new timing run.
