# CPU cost of a scripted game step

The evaluator keeps ordinary expression reads free of closures for list literals, lambdas and equality checks. Calls allocate an argument array sized to their bound arguments, then evaluate them in source order. A scene whose parents precede their children keeps the same order without another graph traversal. A rigid placement with no special channels can use its mesh directly. A distant level of detail still points back to the full mesh for capture.

## What changed in four routes

The [raw results](benchmarks/game-steps.json) compare [d3bd329](https://github.com/vaishakh3/riffglass/commit/d3bd329ad3567723ce1896094533ab3919747448) (A) and the updated evaluator (B). Values run from A to B. All times are milliseconds. The heap column is the average positive change in V8 used heap across one tick, in decimal kB.

| Game | Ticks | Heap kB/tick | Decrease | CPU/route | Elapsed/route | Elapsed p95/tick |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Tidelands | 360 | 814 → 496 | 39.1% | 1410 → 1136 | 1785 → 1658 | 14.83 → 11.33 |
| Aphelion | 252 | 570 → 489 | 14.1% | 493 → 490 | 753 → 942 | 8.81 → 12.81 |
| Rimepost | 484 | 1505 → 1231 | 18.2% | 3598 → 3314 | 6541 → 8766 | 41.20 → 43.98 |
| Pelagic | 486 | 1425 → 940 | 34.0% | 3068 → 3167 | 5733 → 5171 | 37.15 → 32.20 |

Positive heap growth fell in every route, with the largest changes in Tidelands and Pelagic. Tidelands used 19.4% less thread CPU in this run. Pelagic used 3.2% more. Elapsed p95 fell in Tidelands and Pelagic and rose in Aphelion and Rimepost. Four trials on a shared host leave considerable timing uncertainty, particularly for tail latencies. These data support a reduction in allocation pressure across the four routes. They cannot establish a general frame-rate improvement.

For each game we checked three hashes. Every run finished in the same state with matching HUD, cues, events, music and result. A fresh recording from each engine produced identical take and replay SHA-256 hashes after omitting only the top-level `version` fields. The checkpoint sequence covers intermediate ticks, including poses, camera and lighting. The reported versions remain distinct because the game fingerprint includes `core.mjs`. Keep old input recordings with their original build. Baked takes still work as film input.

## Method

The benchmark ran on a shared Linux x64 host with an AMD EPYC 7763, Node 24.22.3, a single-threaded V8 configuration and affinity to logical CPU 2. Both variants used identical source projects and commands from the baseline archive. Each game ran in a new process. After three complete warm-up routes per engine, the benchmark measured four complete runs per engine. Tidelands and Rimepost used ABBA ABBA, Aphelion and Pelagic used BAAB BAAB. The script forces a collection between runs and starts a new game on each run. The measurement starts after creating the initial scene.

- CPU uses `process.threadCpuUsage()` over the entire route. The portable fallback on older Node versions is `process.cpuUsage()`. The JSON records the timer.
- Elapsed time uses `performance.now()`. The p95 is the nearest-rank percentile across all measured calls to `world.step` for that game and engine. It includes pauses and CPU scheduling delays on the shared host.
- Positive heap change sums only nonnegative per-step differences in `getHeapStatistics().used_heap_size`. Collection can hide allocations. This estimate includes sampling overhead. It says nothing about retained memory or GPU usage.
- The route covers state, input, authored scene and object sampling, HUD, audio cues and music selection. It excludes rasterization, browser input delivery, playback of audio, initialization, recording and file I/O. A 30 Hz simulation still needs the rest of the frame to fit in 33.33 ms.

## Reproduce

From a checkout with its dependencies installed, compare against a trusted baseline. These commands use a POSIX shell. The script imports JavaScript from both directories. Use Node 24.6 or newer for the thread CPU timer.

```sh
base=$(mktemp -d)
git archive d3bd329ad3567723ce1896094533ab3919747448 src package.json | tar -x -C "$base"
ln -s "$PWD/node_modules" "$base/node_modules"
node --single-threaded --v8-pool-size=1 --expose-gc benchmarks/game-steps.mjs --baseline "$base" --game Tidelands
node --single-threaded --v8-pool-size=1 --expose-gc benchmarks/game-steps.mjs --baseline "$base" --game Aphelion --reverse
node --single-threaded --v8-pool-size=1 --expose-gc benchmarks/game-steps.mjs --baseline "$base" --game Rimepost
node --single-threaded --v8-pool-size=1 --expose-gc benchmarks/game-steps.mjs --baseline "$base" --game Pelagic --reverse
```

On Linux, prefix each Node command with `taskset -c 2` if that CPU is available. The script reads demo sources and inputs from the checkout for both engines. To replicate these particular inputs after a demo changes, run with that demo at the baseline revision. Omit `--baseline` for a current-only measurement. Use `--warmup` and `--pairs` for additional trials.

Run `node --test test/evaluator-step.test.mjs test/language.test.mjs` to check the exact operation budget, source locations, scoped list snapshots, defaults, short circuits, parent ordering, transform channels and detail thresholds.
