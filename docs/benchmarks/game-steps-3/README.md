# Game dispatch across six routes

**Keep the baseline for now.** The primary change, C, reduced thread CPU on three routes but raised Rimepost’s p95 step time by 17.2%. The replication, B, reduced CPU on all six routes and raised the same p95 by 11.0%. Only the exploratory change, D, passed the [frozen screen](../../../benchmarks/game-steps-3/PROTOCOL.md). [Confirmation on nine routes](../game-steps-4/) subsequently cleared both Tidemark checks but left Aphelion and Gallery latency concerns.

| Arm | Change from the control | Lower CPU vs A | Higher CPU vs A | Higher p95 vs A | Decision |
| --- | --- | ---: | ---: | --- | --- |
| A · base | Unmodified engine | — | — | — | Control |
| C · classified | Retain B’s reductions and select compact handlers when the compiler resolves calls | 3 | 0 | Rimepost | Primary failed |
| B · dispatch | Split out scalar, layout, Point3 and list operations and reduce temporary arrays | 6 | 0 | Rimepost | Replication failed |
| D · interaction | Extend C with handlers for HUD, collision, body, projection and scene operations | 5 | 0 | None | Exploratory pass |

**Did selecting handlers in the compiler help?** C’s geometric mean CPU time exceeded B’s on all six routes. Only Pelagic crossed both thresholds, with CPU higher in all eight rounds and p95 higher in six. The other five CPU comparisons were mixed. D improved CPU over C on Tidelands, Aphelion, Rimepost and Pelagic, with lower p95 on Aphelion and Pelagic. These results leave the value of the compact hints alone unproven.

## Paired results

A variant needed lower CPU on at least two games and no higher CPU or p95 on any game. Each cell gives the geometric mean of eight same-round ratios, then the classification and the number of lower/higher pairs. **L** requires a ratio below 0.95 and at least six lower pairs. **H** requires a ratio above 1.05 and at least six higher pairs. **M** covers every other outcome. Ties count neither way. Classification precedes rounding. The last two columns describe incremental changes.

| Game and measure | C/A | B/A | D/A | C/B | D/C |
| --- | ---: | ---: | ---: | ---: | ---: |
| Tidelands CPU | 0.59368 L 8/0 | 0.54305 L 8/0 | 0.55647 L 8/0 | 1.09323 M 3/5 | 0.93733 L 7/1 |
| Tidelands p95 | 0.64007 L 6/2 | 0.54027 L 6/2 | 0.61472 L 7/1 | 1.18472 M 5/3 | 0.96041 M 4/4 |
| Aphelion CPU | 0.99604 M 5/3 | 0.80735 L 6/2 | 0.77686 M 5/3 | 1.23372 M 4/4 | 0.77995 L 7/1 |
| Aphelion p95 | 0.98722 M 4/4 | 0.73754 M 5/3 | 0.68590 L 6/2 | 1.33854 M 5/3 | 0.69478 L 6/2 |
| Rimepost CPU | 1.01435 M 4/4 | 0.92143 L 7/1 | 0.93285 L 6/2 | 1.10084 M 3/5 | 0.91965 L 6/2 |
| Rimepost p95 | 1.17173 H 2/6 | 1.11043 H 2/6 | 1.01599 M 3/5 | 1.05520 M 5/3 | 0.86708 M 5/3 |
| Pelagic CPU | 0.97394 M 4/4 | 0.78787 L 8/0 | 0.85404 L 6/2 | 1.23617 H 0/8 | 0.87690 L 6/2 |
| Pelagic p95 | 1.07777 M 5/3 | 0.78955 L 6/2 | 0.99901 M 4/4 | 1.36505 H 2/6 | 0.92692 L 6/2 |
| Carillon CPU | 0.67251 L 7/1 | 0.64829 L 6/2 | 0.57254 L 8/0 | 1.03735 M 4/4 | 0.85136 M 4/4 |
| Carillon p95 | 0.61588 L 6/2 | 0.65508 L 7/1 | 0.63131 L 6/2 | 0.94016 M 5/3 | 1.02506 M 3/5 |
| Tidemark CPU | 0.84420 L 6/2 | 0.65755 L 7/1 | 0.83279 L 6/2 | 1.28387 M 4/4 | 0.98648 M 5/3 |
| Tidemark p95 | 1.17274 M 5/3 | 0.88445 M 5/3 | 1.23100 M 4/4 | 1.32596 M 4/4 | 1.04967 M 4/4 |

- **Rimepost** blocked both B and C. In round two C’s p95 of 9.34625 ms just exceeded A’s 9.34553 ms. That pair counts toward the six higher observations. In round four the corresponding times were 25.941 and 10.896 ms. D/A p95 was mixed at 1.01599.
- **Aphelion** had mixed C/A CPU and p95 ratios of 0.99604 and 0.98722. B/A measured 0.80735 for CPU and 0.73754 for p95, with only five lower p95 pairs. D/A measured 0.77686 for CPU and 0.68590 for p95, with only five lower CPU pairs. A’s p95 reached 33.280 ms in round seven and C’s reached 45.436 ms in round eight.
- **Tidemark** illustrates why a pass leaves risk. D/A p95 reached 1.23100 with four higher and four lower pairs. In round five D took 8.273 ms at p95 against A’s 1.492 ms. C/A p95 also rose by geometric mean, with three higher pairs.

## What each route cost

All times are in milliseconds. CPU is user plus system time on the simulation thread for a whole route, including sampling. Elapsed is wall time for that loop. Step timings cover individual `world.step` calls. GM denotes the geometric mean over eight runs. For each run we sorted the step times, averaged the middle two for the median and used rank ⌈0.95 × ticks⌉ for p95. The step median and p95 median below are medians of those eight per-run values. Max step is the single longest step across the eight runs. The medians and maxima describe variation and do not enter the screen.

For each route we summed positive changes in V8 heap usage and divided by the tick count. Bytes/tick reports the geometric mean of those values. Drops counts all negative deltas across the eight runs. Collection can hide allocation, so these values cannot measure total allocated bytes. The [summary](summary.json) includes ratios and pair counts for elapsed time and positive heap growth as well.

| Game and arm | CPU GM / median | Step median | Step p95 GM / median | Max step | Elapsed GM | Bytes/tick | Drops |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Tidelands A | 1,407.7 / 1,333.0 | 2.177 | 6.361 / 6.666 | 338.03 | 1,623.6 | 494,880 | 16 |
| Tidelands B | 764.4 / 758.2 | 1.893 | 3.437 / 3.378 | 158.96 | 890.2 | 368,177 | 8 |
| Tidelands C | 835.7 / 743.9 | 1.939 | 4.072 / 3.605 | 134.46 | 960.6 | 368,166 | 8 |
| Tidelands D | 783.3 / 710.0 | 1.879 | 3.910 / 3.990 | 130.46 | 905.9 | 364,993 | 8 |
| Aphelion A | 528.1 / 419.2 | 0.354 | 5.722 / 4.365 | 186.89 | 531.5 | 492,663 | 8 |
| Aphelion B | 426.3 / 399.0 | 0.346 | 4.220 / 4.134 | 170.86 | 431.9 | 469,102 | 8 |
| Aphelion C | 526.0 / 409.1 | 0.360 | 5.648 / 4.145 | 266.52 | 528.8 | 472,601 | 8 |
| Aphelion D | 410.2 / 392.5 | 0.353 | 3.924 / 3.805 | 73.81 | 412.6 | 467,787 | 8 |
| Rimepost A | 2,752.1 / 2,830.3 | 3.986 | 9.252 / 9.656 | 424.41 | 2,760.8 | 1,223,728 | 72 |
| Rimepost B | 2,535.9 / 2,600.2 | 3.739 | 10.274 / 11.288 | 169.59 | 2,546.7 | 1,070,424 | 64 |
| Rimepost C | 2,791.6 / 2,558.9 | 3.802 | 10.841 / 10.989 | 942.32 | 2,806.9 | 1,068,933 | 64 |
| Rimepost D | 2,567.3 / 2,519.2 | 3.775 | 9.400 / 10.401 | 224.55 | 2,574.9 | 1,059,313 | 64 |
| Pelagic A | 2,965.3 / 2,887.8 | 4.063 | 10.502 / 9.911 | 288.01 | 3,026.1 | 955,779 | 56 |
| Pelagic B | 2,336.3 / 2,295.5 | 3.522 | 8.292 / 6.840 | 258.88 | 2,427.7 | 910,839 | 56 |
| Pelagic C | 2,888.0 / 2,676.2 | 3.657 | 11.318 / 8.846 | 592.44 | 3,054.9 | 817,737 | 48 |
| Pelagic D | 2,532.5 / 2,497.2 | 3.807 | 10.491 / 9.736 | 311.23 | 2,711.2 | 882,866 | 54 |
| Carillon A | 1,994.7 / 1,813.7 | 2.165 | 8.590 / 6.180 | 2,761.85 | 2,264.9 | 538,123 | 24 |
| Carillon B | 1,293.2 / 1,109.2 | 1.833 | 5.627 / 3.912 | 472.55 | 1,504.6 | 348,903 | 16 |
| Carillon C | 1,341.5 / 1,129.3 | 1.895 | 5.290 / 3.517 | 1,247.59 | 1,513.2 | 350,987 | 16 |
| Carillon D | 1,142.1 / 1,017.8 | 1.867 | 5.423 / 4.891 | 312.81 | 1,329.7 | 353,180 | 16 |
| Tidemark A | 857.6 / 760.0 | 0.961 | 1.761 / 1.697 | 962.62 | 860.4 | 186,289 | 8 |
| Tidemark B | 563.9 / 581.3 | 0.907 | 1.557 / 1.675 | 79.00 | 565.1 | 137,238 | 0 |
| Tidemark C | 724.0 / 525.1 | 0.875 | 2.065 / 1.321 | 1,545.91 | 730.0 | 137,263 | 0 |
| Tidemark D | 714.2 / 530.8 | 0.898 | 2.168 / 1.586 | 301.24 | 717.4 | 128,690 | 0 |

## Playback and declaration checks

The harness checked the final state, HUD, events, cues, music and result against a common reference for every run including warm-ups. The records preserve final-state digests for all 192 measured routes. All four engines matched within each game. After timing, the complete full-detail take and replay digests matched, including checkpoints, with only each top-level build version removed. The builds had distinct version hashes.

A separate live pass included tick zero. It compared player picture keys, object IDs, turns, actor mirror flags and the selected meshes with texture IDs. Each engine covered 2,506 frames and 345,722 object observations. Each row shows the common SHA-256 prefixes for that game. The compressed records contain the full digests and step samples.

| Raw run | Ticks / Hz | Frames / objects | Trajectory | Take | Replay | Last checkpoint | Live |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [Tidelands](raw/Tidelands.json.gz) | 360 / 30 | 361 / 81,371 | trajectory/1 | `44f38e2b38ae` | `ff9d24ffa8a7` | `65ab3259d665` | `d5d1c40bdf27` |
| [Aphelion](raw/Aphelion.json.gz) | 252 / 24 | 253 / 7,084 | trajectory/3 | `01319fd03876` | `12a3037bb769` | `955e1cd50ce2` | `f4e4f68113a7` |
| [Rimepost](raw/Rimepost.json.gz) | 484 / 30 | 485 / 75,213 | trajectory/1 | `5276d8a16b2f` | `ebf53fc5bdae` | `805289868b2a` | `499e2dbcf8c2` |
| [Pelagic](raw/Pelagic.json.gz) | 486 / 30 | 487 / 118,300 | trajectory/2 | `abf14e848017` | `a20d11d1287e` | `e6bd7a1a5950` | `a18107cf0771` |
| [Carillon](raw/Carillon.json.gz) | 432 / 24 | 433 / 39,983 | trajectory/1 | `b925672f059c` | `bd723119a67d` | `a891c4af957a` | `7ff3e8d20ac6` |
| [Tidemark](raw/Tidemark.json.gz) | 486 / 30 | 487 / 23,771 | trajectory/1 | `503ef0848d55` | `110612592743` | `d6e710557c52` | `815da3559a4e` |

The executable declaration digests matched after removing only recognized hints from resolved calls and methods. A and B had zero hints. C and D had the same count of compact hints, and D alone added interaction hints. Each occurrence added 13 bytes to uncompressed declaration JSON, including repeated occurrences. Added bytes are relative to A.

| Game | A and B bytes | C and D compact | D interaction | C bytes (added) | D bytes (added) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Tidelands | 1,176,126 | 673 | 16 | 1,184,875 (+8,749) | 1,185,083 (+8,957) |
| Aphelion | 385,960 | 148 | 42 | 387,884 (+1,924) | 388,430 (+2,470) |
| Rimepost | 912,929 | 443 | 24 | 918,688 (+5,759) | 919,000 (+6,071) |
| Pelagic | 1,139,998 | 768 | 13 | 1,149,982 (+9,984) | 1,150,151 (+10,153) |
| Carillon | 870,066 | 478 | 10 | 876,280 (+6,214) | 876,410 (+6,344) |
| Tidemark | 858,291 | 409 | 18 | 863,608 (+5,317) | 863,842 (+5,551) |

Combined `src/core.mjs` and `src/compiler.mjs` sizes were 345,872 bytes for A, 346,700 for B (+828), 348,082 for C (+2,210) and 350,202 for D (+4,330). The combined digest of the other 248 files matched across all four archives. The byte counts describe source and declarations before packaging.

## Conditions and limits

The run lasted from 12:11 to 12:25 UTC on 16 December 2026. The Linux x64 host ran Node v24.22.3 with V8 13.6.233.17-node.63 on an AMD EPYC 7763. The parent and children were pinned to logical CPU 2. The cgroup quota was four CPUs. Blender ran on CPUs 1, 3 and 4, with SDK and browser work on CPUs 0 and 4. The host was shared. Scheduling, garbage collection and runtime compilation could affect the observed delays. The records do not identify their causes.

Each game ran in a fresh child with `--single-threaded --v8-pool-size=1 --expose-gc`. All engines read the same project and command file from A. Three warm-ups per engine preceded eight rounds. Each engine occupied each position twice, and every ordered pair of immediate neighbors occurred twice within rounds. A garbage collection, a yield and a fresh world preceded each route. All six records passed checksum, order, input, schedule and equality checks. The analysis retains 80,000 measured steps and all outliers.

Rounds for a game share a process and can be correlated. The six familiar routes informed the design. The results cover simulation and exclude project compilation, startup, rendering, audio playback and browser input. They cannot establish equivalent latency or predict gains on a new game.

## Next experiment

Freeze D versus A as the primary comparison before running again. Keep the six routes for replication, add previously unseen interaction-heavy and interaction-light routes, and predeclare separate decisions for the two sets. Repeat balanced pairs across fresh processes on a quiet host. Keep the CPU and p95 rules and add a prespecified tail check for large but inconsistent slowdowns such as Tidemark’s. In a separate diagnostic run, record scheduling, garbage collection and runtime compilation alongside slow ticks. Compare D with C and a variant that keeps D’s handler split but resolves it at runtime to isolate the contribution of compiler hints.

## Verify the published run

Use Bash at the repository root with Node 24.6 or newer, Git history for both revisions, tar, gzip, patch and Linux coreutils. The frozen harness revision is `74f3e4a0b94923ac56c05cf791cf84fbd1b64092`. Its [manifest](../../../benchmarks/game-steps-3/plan.mjs) defines the SHA-256 below. The first block verifies the saved evidence without timing a game.

```bash
set -euo pipefail
unset NODE_OPTIONS
base=b5eb1109a2cd9893e0adf9a335d9014ed6e26f3f
freeze=74f3e4a0b94923ac56c05cf791cf84fbd1b64092
digest=70dc1ded07d2d2c353d8e3615e149e1331dd22a5ede87891e835e551352d4d55
summary=385d14496d68f3464f2fe006cde922215476bd7dfd52963e7a5f95aee3f3a27e
published="$PWD/docs/benchmarks/game-steps-3"
work=$(mktemp -d)
mkdir "$work/harness"
git archive "$freeze" src package.json test/game-steps-3.test.mjs \
  benchmarks/game-steps-3 benchmarks/game-steps-2/dispatch.patch.gz |
  tar -x -C "$work/harness"
study="$work/harness/benchmarks/game-steps-3"
test "$(node "$study/run.mjs" --freeze)" = "$digest"
printf '%s  %s\n' "$summary" "$published/summary.json" | sha256sum --check
node "$study/summary.mjs" "$published/raw" > "$work/published.json"
cmp "$published/summary.json" "$work/published.json"
```

## Run a fresh comparison

Continue in the same shell with npm, `taskset` and trusted source archives. Set `cpu` to an available logical CPU. Apply each patch independently to the baseline. Share one installation of the baseline lockfile dependencies. The harness verifies source hashes before running any routes.

```bash
for key in base dispatch classified interaction
do
  mkdir "$work/$key"
  git archive "$base" src package.json package-lock.json \
    docs/examples/tidelands docs/examples/aphelion docs/examples/rimepost \
    docs/examples/pelagic docs/examples/carillon docs/examples/tidemark |
    tar -x -C "$work/$key"
done
npm ci --prefix "$work/base"
for key in harness dispatch classified interaction
do
  ln -s "$work/base/node_modules" "$work/$key/node_modules"
done
gzip -dc "$study/../game-steps-2/dispatch.patch.gz" |
  patch --batch --fuzz=0 -p1 -d "$work/dispatch"
for key in classified interaction
do
  patch --batch --fuzz=0 -p1 -d "$work/$key" < "$study/$key.patch"
done
node --test "$work/harness/test/game-steps-3.test.mjs"
for key in dispatch classified interaction
do
  node "$study/check.mjs" "$work/base" "$work/$key" "$key"
done
cpu=2
printf 'Saving fresh records under %s/out\n' "$work"
taskset -c "$cpu" node "$study/run.mjs" "$work" "$work/out" "$digest"
node "$study/summary.mjs" "$work/out" > "$work/fresh.json"
cmp "$work/out/summary.json" "$work/fresh.json"
```

Preserve partial records and any `.error` files on failure. Use a fresh directory for every attempt. The final comparison checks the new summary against its own raw data. Timing values can vary between runs.
