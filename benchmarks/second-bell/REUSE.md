# Reusing shots across a recorded edit

A new lamp on the bridge should leave the other three shots alone. Test that behavior on [Second Bell](README.md). This follows the first scripted study at [2c3c99d](https://github.com/vaishakh3/riffglass/commit/2c3c99d34ff3fd4b0de98b48a0f3048af5b5d18a). The original authoring results and early delivery receipts were available when choosing this workload. The first delivery had already started before the new cache was implemented. Freeze this comparison before running the candidate.

[See the measured results, proxy and independent comparison](../../docs/benchmarks/second-bell/#what-changed-in-the-finished-film).

## What counts

Keep the [delivery settings](DELIVERY.md), both flags, fresh directories and order. Use two isolated copies of the original engine with the same delivery runner from [7d71341](https://github.com/vaishakh3/riffglass/commit/7d713414aca786f0e35fbef53438c2b677c0f121). In the second replace only `src/shot-cache.mjs` with the [pinned candidate](https://github.com/vaishakh3/riffglass/blob/f780b6e90c6e035781bfbbb7cd7e57192682dbd2/src/shot-cache.mjs). Use the original take for both. Pin the two engine source trees before launching the candidate. Require identical games, modules, source revisions and take bytes. The software video engine fingerprint intentionally changes. Rerun both MCP scripts on that engine to produce its own receipts. Never copy a fingerprint from one run into the other.

Each one-second edit has 24 changed frame starts and 72 unchanged ones. Predict **216 of 288** cross-revision hits on the candidate and zero on the original. Report actual drawn indices at each revision. Require the same individual PNG, decoded RGBA and audio digests for all 384 first-pass pictures and the same camera and light schedule. No reused frame may disagree with the baseline, and no other shot may change. Check repeated deliveries, a damaged frame 84, an independent 96-frame reconstruction and the original bridge control separately. Compare both encoded proxies against their own sources. Keep differences in compressed files separate from source equivalence. Report misses and failures even when other criteria pass. This measures work avoided, without using elapsed time as a speed comparison.

## Run

From this revision with locked dependencies, Node 24.22.3, FFmpeg and FFprobe. Supply `TOOLS` with `js-tiktoken@1.0.21` as in [the MCP replay](README.md). Use a new directory with space for two sets of recordings and frames.

```sh
root=$PWD
out=$(mktemp -d)
for engine in original candidate
do
  mkdir "$out/$engine"
  git archive 2c3c99d34ff3fd4b0de98b48a0f3048af5b5d18a \
    src kernels templates bin package.json package-lock.json docs/examples/tidelands \
    benchmarks/second-bell benchmarks/campaign.mjs docs/examples/solstice-campaign | tar -xC "$out/$engine"
  ln -s "$root/node_modules" "$out/$engine/node_modules"
  git archive 7d713414aca786f0e35fbef53438c2b677c0f121 benchmarks/second-bell/deliver.mjs \
    benchmarks/second-bell/DELIVERY.md | tar -xC "$out/$engine"
done
git show f780b6e90c6e035781bfbbb7cd7e57192682dbd2:src/shot-cache.mjs > "$out/candidate/src/shot-cache.mjs"
(cd "$out/original" &&
  node benchmarks/second-bell/run.mjs ../before --tokens "$TOOLS" &&
  node benchmarks/second-bell/deliver.mjs ../before ../before-delivery --clean --movie)
(cd "$out/candidate" &&
  node benchmarks/second-bell/run.mjs ../after --tokens "$TOOLS" --take ../before/base/takes/evening.take &&
  node benchmarks/second-bell/deliver.mjs ../after ../after-delivery --clean --movie)
```

The first candidate command stopped during module import, before opening a project, because the archive omitted the Solstice module used by `benchmarks/campaign.mjs`. Include the same module as in the original archive, as shown above. No measurement or engine setting changed.

Use the pair of `report.json` files in each authoring and delivery directory. Keep each full first result, including any errors, and verify the paired comparison against those reports.
