# Isolating two changes to native control previews

How much CPU time and elapsed time does a warm `previewControl` comparison take for Cup and CreekCrossing? Use the [same edits and views](README.md) in four separate, trusted SDK directories. Keep all four versions available until the run finishes.

| Argument | Label | Files replaced relative to `a58475ae79a7b26e72fed00e16c3053b5a4c5e29` |
| --- | --- | --- |
| A | base | None |
| B | bvh | `src/ray-index.mjs` |
| C | normals | `src/graphics.mjs` |
| D | both | B's ray index and C's graphics file, byte for byte |

Start each directory from the same clean Git archive. Include `src`, `kernels`, `package.json`, `package-lock.json`, `templates/asset`, `templates/motion` and `docs/examples/workshop`. Use the same installed dependencies for every directory. The runner pins SHA-256 for these inputs, apart from the two substitutions, and checks them before and after measurement. The shared digest hashes the JSON object mapping sorted relative paths to file hashes. The installation under `node_modules` is outside that digest.

## Run

On Linux with Node 24, choose a single available logical CPU. Set A through D to the paths above. Run from the repository containing this benchmark and [reference](results.json). The parent needs a writable temporary directory for Slide and Badge. The children have read-only filesystem access.

```sh
set -e
cpu=4
run_preview_phases() {
  taskset -c "$cpu" node --max-old-space-size=100 --max-semi-space-size=4 \
    --v8-pool-size=1 benchmarks/preview-phases.mjs "$@"
}
run_preview_phases --check-inputs "$A" "$B" "$C" "$D"
run_preview_phases "$A" "$B" "$C" "$D" > phases.json
```

`--check-inputs` verifies files and CPU affinity without loading the SDK. Run `node --test test/preview-phases.test.mjs` for synthetic checks.

## Read the evidence

Eight blocks each use four fresh Node processes in sequence. Repeat the Williams square ABDC, BCAD, CDBA, DACB twice. In blocks 1–4 start with Cup, CreekCrossing, Cup, CreekCrossing respectively. Reverse each block's target order in blocks 5–8. Each version occupies each position once per target order. Each directed transition occurs twice within blocks.

For each target, open the project, prepare the request and verify one warm-up. Collect garbage, then time one native call with `compare: true`. CPU includes user and system time. Elapsed time uses the monotonic clock. Verify the output after timing. Each process then checks OrbitStudy, Slide and Badge once each. In total there are 64 measured calls, 64 warm-ups and 96 further checks. `timedPeakKiB` is the process high-water mark through the second timed verification, including startup and warm-ups. `maxRssKiB` also covers the three remaining checks.

Every call must match the published proposal, tile order, changed pixels and both PNG hashes. Require identical complete report hashes for each version. Across versions exclude only the top-level engine fingerprint from each report because changing the source can change that field. A mismatch aborts the run.

For `glaze` (Cup) and `posts` (CreekCrossing), keep all eight within-block ratios for each comparison in the analysis. Compute each ratio from the two raw observations in that block. A value below one favors the numerator. Report the median, observed range, wins, ties and the range of medians after omitting one block at a time. This last range measures sensitivity to individual blocks. It has no confidence level. Keep every block and disclose any aborted runs. Shared host load, JIT compilation, garbage collection and the small sample limit conclusions to these warm previews on this host.

## Decision before measurement

Use CPU as the main signal because other jobs can share the host. Consider either single change or the pair when the median within-block CPU ratio is at most 0.95 on at least one target and no higher than 1.05 on the other. Require every correctness check. Report elapsed time and memory separately. Check the extra change against the stronger single change before deciding to keep both. A lower CPU time does not establish a faster interaction or the one-second preview goal.

## Testing two lower-level changes

**Neither change met the CPU goal.** The shipped renderer keeps its original algorithms. Both [candidate diffs](candidates.json) remain available to test separately. [Raw timings, hashes and ratios](phases.json) · [Frozen protocol](https://github.com/vaishakh3/riffglass/blob/613f6df38028c656db0d0f96326b60bb6034b278/docs/benchmarks/preview-control/PHASES.md)

Profiling the two full 80 × 80 sheets for Cup found about 231 ms of CPU building visibility trees and 223 ms preparing smooth normals in a 1,656 ms call. These were rough means from two instrumented previews. Reusing the bin arrays avoids thousands of small allocations in the tree builder. Remembering each corner's adjacency list avoids a second lookup and computing a triangle's area three times, at the cost of one extra temporary reference per corner.

The separate timed run completed all eight blocks with **224 verified previews** across 32 processes, including 64 measured calls. Every comparison matched the proposal, view order, changed pixels and both PNGs. Reports matched apart from their implementation fingerprints. No run was discarded.

| Target | Version | CPU ms | CPU ratio | CPU wins | Elapsed ms | Elapsed ratio |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Cup | Base | 1,735 | 1 | — | 1,815 | 1 |
| Cup | Tree bins | 2,032 | 1.135 | 2/8 | 2,145 | 1.121 |
| Cup | Normals | 1,953 | 1.124 | 2/8 | 2,404 | 1.289 |
| Cup | Both | 1,714 | 1.013 | 4/8 | 1,740 | 1.003 |
| CreekCrossing | Base | 217 | 1 | — | 228 | 1 |
| CreekCrossing | Tree bins | 277 | 1.185 | 2/8 | 263 | 1.096 |
| CreekCrossing | Normals | 256 | 1.278 | 3/8 | 249 | 1.290 |
| CreekCrossing | Both | 234 | 1.064 | 3/8 | 241 | 1.057 |

Times are medians. Ratios are medians of eight within-block comparisons with the base. The distinction matters for Cup, where the combined version had a lower raw median and a higher paired ratio. Leaving out one block moved that CPU ratio between 0.941 and 1.085. The full combined CPU ratio range was 0.599–1.308 for Cup and 0.338–3.561 for CreekCrossing. Maximum process RSS through both measured calls was 121,260 KiB for base, 115,288 for tree bins, 118,304 for normals and 118,148 for both.

The host ran other workloads including local inference on separate logical CPUs and a shared CPU quota. The test used Node 24.22.3 on Linux x64 and logical CPU 4 with a 100 MiB old space and 4 MiB semi-space. The variation precludes a general slowdown claim. Reusing one unchanged sheet across edits is a separate experiment.

## Restore the four SDKs

From the source checkout with the dependencies from the base lockfile installed, run the following on Linux. Keep the benchmark runner and reference file at the registered versions. The stored diffs change only the two source modules.

```sh
set -e
mkdir -p build
d=$(mktemp -d build/phases.XXXXXX)
A=$d/base B=$d/bvh C=$d/normals D=$d/both
mkdir "$A"
git archive a58475ae79a7b26e72fed00e16c3053b5a4c5e29 \
  src kernels package.json package-lock.json templates/asset templates/motion \
  docs/examples/workshop | tar -x -C "$A"
for arm in bvh normals both
do
  cp -R "$A" "$d/$arm"
done
for arm in bvh normals
do
  node -e 'process.stdout.write(require("./docs/benchmarks/preview-control/candidates.json")[process.argv[1]])' "$arm" > "$d/$arm.diff"
  for target in "$d/$arm" "$D"
  do
    patch -d "$target" -s -p1 < "$d/$arm.diff"
  done
done
```

Continue with [Run](#run) above. The [evidence test](../../../test/preview-phase-results.test.mjs) checks the recorded digests, schedule and statistics without timing a fresh preview.
