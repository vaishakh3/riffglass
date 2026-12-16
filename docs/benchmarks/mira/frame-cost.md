# What did each lighting change cost?

Two separate runs used the same **development** version of Mira. The archived measurements are specific to that intermediate actor (v11), the shared host and this camera. [Raw per-frame evidence](frame-cost.json) includes the project digests, load times, memory use, CPU and wall milliseconds and every PNG hash. The [measurement script](../../../benchmarks/presenter/frame-cost.mjs) can be repeated on a new build. Later presenter projects have different geometry, so label new numbers separately.

## Reuse panel buffers

The old shader allocated projected corners and fitted values for every surface sample. [25a34aa](https://github.com/vaishakh3/riffglass/commit/25a34aab07ca5eadc1167dc35bded0a361a2be92) keeps those scratch vectors on a prepared panel while allowing independent shadow queries. The reference was b2cd6b5. One process per version ran on logical CPU 0 in that order. All four output hashes matched, including the repeat after seeking back.

| Calls | Reference CPU s | New CPU s | Reference wall s | New wall s |
| --- | ---: | ---: | ---: | ---: |
| First frame 104 | 20.105 | 23.070 | 24.847 | 29.266 |
| Average of 55, 0 and 104 | 20.449 | 16.789 | 27.947 | 21.175 |

The first frame regressed. The three warm calls averaged 17.9% less CPU and 24.2% less wall time. Including the first frame those reductions were 9.8% and 14.6%. A single forward comparison on a busy host gives little precision. Loading alone took 9.3 s and 19.3 s.

## Share a pair’s normal derivative

Starting from that same panel implementation in both versions, compute the roughness contribution once at the first pixel of a horizontal or vertical pair. Keep the horizontal value locally and one scanline of vertical values and indices (12 bytes per column). Check [odd edges, empty pixels, unlit materials, flat facets and transparent layers](../../../test/raster-curvature.test.mjs).

Four fresh processes on logical CPU 3 ran original, changed, changed, original. All 12 PNGs matched by frame. Peak child RSS was 1,140 MiB. In the following table each cell is a per-frame arithmetic mean.

| Calls | Original CPU s | New CPU s | Original wall s | New wall s |
| --- | ---: | ---: | ---: | ---: |
| First frame 104 | 19.339 | 16.361 | 24.778 | 20.940 |
| Frames 55 and 0 | 14.838 | 12.611 | 18.966 | 16.062 |
| All three | 16.338 | 13.861 | 20.903 | 17.688 |

The mean reduction was **15.2% in CPU time and 15.4% in wall time**. The two paired wall-time reductions were 1.3% and 27.7%. The different host loads and the small number of repetitions do not support a stable speed guarantee. These two experiments cannot be combined to predict end-to-end video speed.

## Repeat

Use Node 24.22.3 on Linux. Each version needs its own clean SDK and locked dependencies. Use one unchanged generated project across both versions. Copy the measurement script to the matching path for a version that predates it. Replace `$PROJECT` with its path and select an available core.

```sh
taskset -c 3 node --max-old-space-size=1390 --expose-gc \
  benchmarks/presenter/frame-cost.mjs "$PROJECT" 104 55 0
```

Append another 104 for the first experiment. Each call forces garbage collection first and measures `film.framePng` at 432 × 768 with spatial sampling 2. The reported render times exclude project loading, forced collection and digesting. Compare hashes and input versions before looking at the timing. The performance probes cover the native CPU rasterizer only.
