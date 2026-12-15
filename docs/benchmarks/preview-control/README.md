# Previewing a control change

Can a tool show exactly what a proposed edit would change without writing a draft? In five examples, `previewControl` with `compare: true` matched the proposal, both inspection reports and both complete PNGs from editing a temporary copy. Of 17 tiles, 13 changed and four stayed identical. A separate [read-only run](readonly.json) repeated the two templates and Workshop with Node filesystem writes disabled.

| Edit | Frames or views in returned order | Changed pixels per tile |
| --- | --- | --- |
| OrbitStudy · station base color | 321, 0, 60, 449 | 211, 0, 340, 0 |
| CreekCrossing · 6 to 12 posts per side | high, front, right, back | 24, 70, 214, 70 |
| Slide · reach from 0 to 3 m | 0, 12, 20, 23 | 0, 400, 800, 200 |
| Badge · color behind the model | back, front, rear | 676, 0, 435 |
| Cup · ceramic glaze | front, quarter | 863, 757 |

Slide shows why frame selection matters. Independently inspecting the saved film picks frames 0, 6, 12 and 23. The SDK chose the draft's frames first and used them for both sheets. It excluded 140 changed label pixels when the moving subject triggered a warning. A separate front-only view of Badge showed no visible difference even though the source fingerprint changed.

A [later comparison of visibility trees and smooth normals](PHASES.md#testing-two-lower-level-changes) preserved all 224 previews. No candidate passed its CPU target.

## Time for both sheets

The SDK took less elapsed time in **10 of 30 pairs** and had a lower median only for Badge. Use it for write-free review. This run gives no evidence of a general speed improvement.

| Target | Copy elapsed ms | SDK elapsed ms | Copy CPU ms | SDK CPU ms | Faster SDK pairs |
| --- | ---: | ---: | ---: | ---: | ---: |
| OrbitStudy | 24.25 | 33.25 | 24.15 | 33.27 | 0 |
| CreekCrossing | 89.37 | 141.63 | 89.15 | 138.05 | 3 |
| Slide | 20.90 | 31.74 | 20.77 | 31.76 | 0 |
| Badge | 132.74 | 123.32 | 132.52 | 122.82 | 5 |
| Cup | 2330.72 | 4157.89 | 2294.87 | 4116.63 | 2 |

The [raw measurements](results.json) give six pairs per example after warmup, alternating order in one process. The table shows medians. Both paths start with an open project. The copy path proposes an edit, copies the source files, verifies the hash and token, changes the literal, opens the copy, renders both sheets and removes the copy. The SDK rechecks inputs and computes changed pixels during preview. The copy timings exclude pixel counting. Outside both timers the [runner](../../../benchmarks/preview-control.mjs) checks source digests and metadata, sheet bytes and reports. It independently inflates the PNG data and counts pixels where any RGBA channel changed inside a tile.

Both timings used Riffglass [`361460a`](https://github.com/vaishakh3/riffglass/tree/361460a9b6c95c8824faf869c9d09c4fcc09a458). The [earlier copy check](reference.json) at `84a5c15` matched all five proposals, tile orders, hashes and pixel counts. Node 24.22.3 ran on logical CPU 4 of a shared Linux AMD EPYC 7763 host. A Zephyr render shared the four-CPU quota on CPUs 0 and 1. Sources and copies were on a RAM-backed filesystem. The 55 MiB old-space limit and concurrent load may affect the timings. All outliers are included. The SDK took 45–1,914 ms on CreekCrossing alone.

## Reproduce

From the repository root with dependencies installed, choose an available CPU and a fresh output directory. Use `--check` in place of `--compare` to skip timing.

```sh
set -e
cpu=4
out=$(mktemp -d)
export OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 MKL_NUM_THREADS=1 LP_NUM_THREADS=1
taskset -c "$cpu" node --max-old-space-size=55 --max-semi-space-size=2 \
  --permission --allow-fs-read='*' --allow-fs-write="$out" \
  benchmarks/preview-control.mjs --compare "$out" > "$out/results.json"
taskset -c "$cpu" node --max-old-space-size=55 --max-semi-space-size=2 \
  --permission --allow-fs-read='*' benchmarks/preview-control.mjs --readonly "$out/results.json"
node --test test/preview-control-benchmark.test.mjs
```

The runner's SHA-256 before measurement was `1663add0df37beef859a76c3feed47e61032784bbafd5bfed6e5d83fd386e669`.

## Reusing the saved program

The next comparison isolates a change to `previewControl`. Compiling only the draft removes one compilation per comparison. Both versions evaluated the saved project and the draft afresh. The candidate had a lower elapsed median on four of five examples. OrbitStudy was slower. **Every interval includes a tie**, so these samples do not establish a speed gain.

| Target | Elapsed ms, base / reuse | Reuse / base [95%] | CPU ms, base / reuse | Reuse / base [95%] |
| --- | ---: | ---: | ---: | ---: |
| OrbitStudy | 73.30 / 81.39 | 1.255 (0.880–1.896) | 79.04 / 83.55 | 1.148 (0.856–1.596) |
| CreekCrossing | 407.37 / 300.19 | 0.904 (0.717–1.246) | 330.24 / 300.30 | 0.904 (0.755–1.087) |
| Slide | 128.28 / 76.34 | 0.582 (0.266–1.183) | 127.33 / 78.43 | 0.614 (0.304–1.046) |
| Badge | 395.28 / 321.84 | 0.981 (0.764–1.228) | 317.99 / 316.33 | 1.015 (0.809–1.293) |
| Cup | 2436.91 / 2170.90 | 0.905 (0.628–1.402) | 2340.29 / 2173.53 | 0.899 (0.687–1.164) |
| All five | 3433.62 / 3089.11 | 0.914 (0.663–1.309) | 3116.44 / 2990.00 | 0.901 (0.707–1.111) |

The [native measurements](plan.json) use eight pairs of fresh Node processes, alternating order. Each process runs the five examples in order. Before timing one call per example the [runner](../../../benchmarks/preview-plan.mjs) opens the project, warms up once, checks the result and requests a garbage collection. The table shows medians over processes. The last row sums each process's five measurements before taking the median. Ratios are geometric means of paired time ratios. The [offline check](../../../test/preview-plan-benchmark.test.mjs) computes exploratory percentile intervals by resampling eight whole pairs with replacement, weighting all possible outcomes exactly.

All 80 measured calls and their warmups matched the recorded proposals, tile order, image hashes and pixel counts. Report fields also matched across processes after excluding the engine fingerprint, which changes when the loader changes. Each child ran with filesystem writes disabled. The checks exclude process startup, opening the project, the requested collection and result verification. Use this table only for the two native implementations. The earlier comparison used a different process and collection schedule.

This test used Node 24.22.3 on logical CPU 4 of the same Linux host. The four-CPU quota was shared with other work. The one-minute system load average went from 3.01 to 5.43. V8 old space was limited to 55 MiB and semi-space to 2 MiB. Peak process RSS across children was 133,664 KiB for the base and 134,312 KiB for reuse.

Use the same base SDK at `361460a` in both directories and replace only `src/project.mjs` and `src/control-preview.mjs` in the second copy. The measured candidate preceded its commit. The raw report records the module and runner hashes. From the checkout with the runner and dependencies installed, choose a CPU and ensure the two build subdirectories are new.

```sh
set -e
cpu=4
mkdir -p build
work=$(mktemp -d build/preview-plan.XXXXXX)
mkdir "$work/base"
git archive 361460a9b6c95c8824faf869c9d09c4fcc09a458 src package.json templates docs/examples/workshop | tar -x -C "$work/base"
cp -R "$work/base" "$work/reuse"
cp src/project.mjs src/control-preview.mjs "$work/reuse/src/"
taskset -c "$cpu" node benchmarks/preview-plan.mjs "$work/base" "$work/reuse" > "$work/plan.json"
node --test test/preview-plan-benchmark.test.mjs
```
