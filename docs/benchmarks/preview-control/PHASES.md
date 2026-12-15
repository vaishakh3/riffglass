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
