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
