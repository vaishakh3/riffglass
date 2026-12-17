# Box movement in four games and a 64-body pile

Warren still reached the lantern after 816 steps. The solver tested **3,268** box intersections on that route, down from **93,024**. The two engines returned identical step outputs across all 2,336 steps below, including every game scene, HUD, event and sound cue and all pile bodies.

The mover can slide after contact, but each component of a slide only shortens its original displacement. That gives us a conservative axis-aligned box enclosing the whole path. Keep candidates touching its boundary and extend the bottom by one millimeter for the final ground probe. Only then expand nearby boxes by the mover's half extents and run the existing exact tests in their original order. A pile also keeps one proxy per body per step, updating it immediately when that body moves. The maximum of 64 bodies, 512 level boxes and the evaluator's work charges are unchanged. The solver still scans every selected box per sweep.

## Work per route

[Count data](counts.jsonl) comes from a separate run. A sweep is a requested move or segment. An expansion builds the obstacle bounds for one mover. Casts include solid contacts, sensors and support queries. The number of sweeps stayed the same.

| Route | Steps | Sweeps | Expansions before → after | Casts before → after |
| --- | ---: | ---: | ---: | ---: |
| Warren, seed 7 | 816 | 1,632 | 45,696 → 1,634 | 93,024 → 3,268 |
| Ridge, ramp and jump | 280 | 800 | 19,200 → 1,010 | 47,847 → 2,020 |
| CrateYard, delivery | 320 | 1,280 | 11,520 → 2,277 | 33,551 → 5,621 |
| BurrowRun, 2D control | 320 | 0 | 0 → 0 | 0 → 0 |
| Pile, 64 bodies | 600 | 38,400 | 2,649,600 → 54,928 | 6,267,159 → 111,942 |

## Exploratory timing

The [timing run](timing.jsonl) with the [published harness](../../../benchmarks/box-motion.mjs) measures main-thread CPU time in Node for each whole route. The four games include scene construction, and the pile exercises the solver directly. These measurements exclude project loading, world creation, browser painting and GPU work. They compare two versions of Riffglass. No Three.js measurements were taken.

| Route | Median CPU ms before → after | Median paired change | Lower pairs |
| --- | ---: | ---: | ---: |
| Warren | 215.0 → 185.8 | −11.3% | 5/6 |
| Ridge | 74.9 → 44.2 | −49.0% | 6/6 |
| CrateYard | 183.6 → 99.8 | −30.6% | 4/6 |
| BurrowRun | 55.2 → 66.2 | +18.6% | 2/6 |
| Pile | 4,049.2 → 402.1 | −88.9% | 6/6 |

Each row uses four warm-ups per arm and six timed pairs, alternating which arm goes first. The percentage is the median of each pair’s relative change. The two CPU medians are calculated separately. Both arms share one process, core and compiler. Input preparation and scene checks run separately from the timed loops. The harness checks every output in the verification pass and the final snapshot after each timed pair.

There is substantial noise. The 2D control calls neither solver and still shifted by +18.6%, with single-route spikes to 637 ms before and 383 ms after. A [prior six-pair run](exploratory.jsonl) had the same route digests but its median paired changes were −27.4% for Warren, −33.0% for Ridge, −26.7% for CrateYard, −1.2% for BurrowRun and −87.6% for the pile. That development harness also used the same core, four warm-ups and six alternating pairs, and hashed each final snapshot outside the timer instead of comparing its JSON directly. Treat both runs as exploratory evidence. The repeatable finding is less collision work for the same outputs. This host cannot establish browser frame rates or latency guarantees.

## Reproduce

Use the checked-out dependencies, Bash and Node 24.22.3 on Linux. The original host was an AMD EPYC 7763 with a shared four-CPU quota. The runs used CPU 3 at nice level 5. Choose an available logical CPU on another host. The harness loads game sources and core code from the baseline and swaps only the collision factory. The count mode instruments the pinned functions in memory. Its insertion checks may reject later changes to those functions.

```bash
set -euo pipefail
base=$(mktemp -d)
git archive c2d2e9d83e387ada3ed67fd24f22897506e26648 src templates package.json docs/examples/{warren,ridge,crates,burrow}.rg | tar -xf - -C "$base"
ln -s "$PWD/node_modules" "$base/node_modules"
for mode in count time; do
  taskset -c 3 nice -n 5 node --expose-gc --max-old-space-size=224 --max-semi-space-size=8 \
    benchmarks/box-motion.mjs "$base" "$PWD" "$mode"
done
```

The candidate `src/collision3d.mjs` has SHA-256 `a30e93621ff77e22a934519f19d3f6591bf2aa0680804f89b0d11f3fb8dd9b2d`. Its source grew by 830 bytes, or 272 bytes when compressed separately with `gzip -9 -n`.
