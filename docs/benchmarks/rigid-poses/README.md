# Packing animated shapes on the CPU

For 72 moon moths, median packing time fell by **32–33%** with unchanged palette bytes and visibility bounds. Full CPU preparation took 23% less time at the median for evenly spaced wingbeats. Results for staggered wingbeats and both skinned manta controls were inconclusive.

These measurements end before rendering. [Browser submission and completed frames](../stages.md) require a separate comparison.

[Process measurements and source hashes](report.json) · [Runner](../../../benchmarks/rigid-poses.mjs) · [Moon moth](../../examples/vesper/moth.rg) · [Manta](../../examples/pelagic/manta.rg)

## Full CPU preparation

Each pair is candidate / [Riffglass `79e683f`](https://github.com/vaishakh3/riffglass/tree/79e683fa63a7b7d3d2c6ca8b9db890d40c6aaa92), in milliseconds per frame for the whole group. Lower ratios favor the candidate. Parentheses give 95% paired bootstrap intervals. The [original benchmark](../../../benchmarks/pose-sampling.mjs) times scene sampling, animation, conservative bounds and preparation of the GPU palette.

| Schedule | Median ms | Ratio | p95 ms | Ratio |
| --- | ---: | ---: | ---: | ---: |
| Moth · even | 0.1703 / 0.2221 | 0.767 (0.675–0.879) | 2.7233 / 5.2540 | 0.518 (0.373–0.730) |
| Moth · staggered | 0.2095 / 0.2081 | 1.007 (0.881–1.131) | 4.3063 / 3.7912 | 1.136 (0.892–1.463) |
| Manta · even | 0.2509 / 0.2403 | 1.044 (0.913–1.192) | 1.9682 / 1.8561 | 1.060 (0.979–1.165) |
| Manta · staggered | 0.8483 / 0.8214 | 1.033 (0.938–1.135) | 11.6269 / 12.1742 | 0.955 (0.778–1.142) |

## Where time changed

For a draw made entirely of rigid shapes, the first occurrence of each distinct pose now determines its palette slot. Weighted offsets accumulate directly in the vectors used to cull the object. Draws with skeletons or unsupported targets still use the general layout.

A separate run added one clock read between `sampleScene` and `stageSkins`. The table isolates `stageSkins`. The last row runs the reference against itself to show timing variation. Sampling alone had median ratios of 0.974 (0.806–1.151) and 0.916 (0.783–1.040).

| Schedule | Packing median ms | Ratio | Packing p95 ms | Ratio |
| --- | ---: | ---: | ---: | ---: |
| Moth · even | 0.0387 / 0.0575 | 0.672 (0.590–0.760) | 0.1592 / 0.2610 | 0.610 (0.388–0.844) |
| Moth · staggered | 0.0409 / 0.0598 | 0.684 (0.570–0.801) | 0.1382 / 0.3277 | 0.422 (0.250–0.643) |
| Identical code · even | 0.0613 / 0.0550 | 1.116 (0.975–1.289) | 0.2579 / 0.2538 | 1.016 (0.843–1.242) |

## JavaScript allocations

| Schedule | Mean bytes per packed frame | Ratio |
| --- | ---: | ---: |
| Moth · even | 55,004 / 88,418 | 0.622 |
| Moth · staggered | 55,139 / 87,971 | 0.627 |

Three paired blocks per schedule gave six processes per version. Each process cycled through 144 pre-sampled frames, warmed up for 864 packing calls and measured 1,440. The runner sums V8’s `allocated` counters after forced collection through a final forced collection. This estimates JavaScript heap traffic. It excludes sampling, resident memory and GPU resources. The counters depend on the Node version and garbage collector.

## Conditions and reproduction

- The candidate was measured before commit. Only `src/graphics.mjs` (SHA-256 prefix `597154c99261`) and `src/morph-stream.mjs` (`cf501d1ed187`) changed. The report records both source trees, input hashes and original collector hashes. The portable runner combines the original separate diagnostic scripts. V8 can encode identical arrays differently across runs. The serialized input hash identifies the original run. Palette and bound hashes verify reproduction.
- Each timing row has ten independent blocks of four fresh Node processes, in candidate, reference, reference, candidate order. Each process reads the same serialized reference asset, verifies 144 frames against archived palette and bound hashes, warms up for 432 frames and times 432. Even phases reset every 144 frames. Staggered starts use an advancing clock. Ratios use geometric means of per-process nearest-rank statistics. Intervals resample whole blocks 10,000 times.
- Linux, AMD EPYC 7763, Node 24.22.3, pinned to logical CPU 4. Other workloads shared a four-CPU quota. Throttling and scheduling made tail times particularly noisy. The process used `NODE_OPTIONS="--max-old-space-size=98 --max-semi-space-size=4"`.

After installing dependencies, run from the repository root. A reference under `build/` can use the checkout’s dependencies.

```sh
mkdir -p build/rigid-reference
git archive 79e683fa63a7b7d3d2c6ca8b9db890d40c6aaa92 src package.json docs/examples/vesper docs/examples/pelagic | tar -x -C build/rigid-reference
node benchmarks/rigid-poses.mjs --reference build/rigid-reference
```

The runner writes `build/rigid-poses.json`. Use `--case split-even --blocks 1` for a short diagnostic or `--output <path>` to keep a separate run. Run `node --test test/rigid-poses.test.mjs` to verify the published numbers without remeasuring.
