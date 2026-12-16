# Do Blender's sampling options preserve the original motion?

This is a separate follow-up to [the original protocol](PROTOCOL.md).
That study failed two of sixteen readings. Hero cruise and Chime ring
drifted after the 25 Hz round trip. Those failures stand. The peaks at
2,100 and 500 ms motivated this experiment, so these are known cases.

The new reference is **the original native GLB decoded by Riffglass**.
Compare that with the returned GLB in the same decoder. This isolates
round-trip loss as seen by one reader. It cannot establish source fidelity,
independent playback in another viewer or agreement at unsampled times.

## Freeze and inputs

Reuse only the three archived native GLBs and the three 25 Hz returns.
Both Hero clips stay together. Verify the original report and freeze against
their pinned SHA-256 values in `sampling.mjs`, then verify all six GLB digests
against that report before creating output. The original runner was
`0f21ed6cb3413ef3cae266a305509f1af120ff3a`. Use an intact original study
directory containing `report.json`, `freeze.json` and the asset directories.
Keep it read-only. Never substitute a rebuilt asset or replace an old result.

Use Linux x64, Node 24.22.3, the locked dependencies including
gltf-validator 2.0.0-dev.3.10 and stock Blender 4.3.2. Install with
`npm ci` in a clean copy. Run the synthetic checks first. The smoke flag
has a sharp 500 ms bend and shape peak. Expect the 25 Hz error to exceed
1 mm there and the other three routes to pass. Only smoke regenerates
the 25 Hz return. Smoke and study require separate new directories.

```sh
node --test benchmarks/rig-motion/sampling.test.mjs
node benchmarks/rig-motion/sampling.mjs --smoke /tmp/rig-sampling-smoke
```

Commit and publish the follow-up protocol, test and code before measurement.
Record the full commit and freeze digest externally before starting Blender.
The manifest includes engine sources, project template, dependency pins,
runner, tests and protocol. Reuse the recorded digest when verifying.
For a comparison with the historical engine, stage a fresh copy of the
original runner tree and overlay only `SAMPLING.md` and the six files
starting with `sampling`. Record the follow-up commit separately. Keep
results from different engine manifests separate.

```sh
runner=benchmarks/rig-motion/sampling.mjs
# revision is the full follow-up commit, even when using the archived engine.
node "$runner" --freeze --revision "$revision" > sampling-freeze.json
sha256sum sampling-freeze.json
# Set digest to the recorded SHA-256 before launching.
# Use the published values and paths outside the prior study.
node "$runner" --revision "$revision" --sha256 "$digest" --previous "$original" "$new"
(cd "$new" && sha256sum -c SHA256SUMS)
```

## Four settings for each of four clips

| Route | Blender frames/s | Force sampling | Optimize animation size | Origin |
| --- | ---: | --- | --- | --- |
| bake25 | 25 | yes | yes | Original return, defaults |
| actions | 25 | no | no | Fresh |
| bake50 | 50 | yes | yes | Fresh |
| bake100 | 100 | yes | yes | Fresh |

For each fresh route and asset use one empty factory scene, one thread,
one metre per unit, base 1 and frame zero. Set the frame rate **before**
import and retain it through export. Export all clips together as GLB in
Actions mode with Custom Properties and step 1. Leave all remaining
options at defaults. An optional `RIFFGLASS_BLENDER` wrapper follows the
original runner convention and receives the Python script, `--` and the
request path. It must supply equivalent factory and thread settings.

Expect 50 and 100 Hz to capture every authored time. Some stored subdivisions
lie between those frames. The actions candidate also disables optimization
to avoid dropping redundant keys, so it tests those two choices together.
The add-on may still bake a channel or change cubic tangents. No result
is inferred from exporter settings.

## Measurements and decisions

1. Validate native and returned files with the original GLB checks. Retain
   warnings, file and per-clip errors, lost metadata and track changes.
   Require the original skin, names, joint hierarchy, triangle counts, clips,
   durations within 0.01 ms and both Chime channels. Require `open` at
   500 ms to equal 0.8 ± 0.001 in file inspection and playback.
2. Read each actual sampler's dense float32 times. Match channels by joint
   name and property, or by the single mesh's weights. Count stored and
   authored timestamps separately per channel with one-to-one matching
   within 0.01 ms. Authored intervals are 100 ms for cruise, 200 for glide,
   400 for sway and 500 for ring, inclusive of both ends. Report additional
   samples, misses, interpolation changes and retention of stored keys off
   that route's frame grid. The JSON lists accessors, interpolation and raw
   times. The preserved GLBs contain values and derivatives. Key retention
   is descriptive. Equal timestamps alone cannot prove equal curves.
3. For each clip use the **same clock** across all routes. Start with every
   5 ms including both endpoints and add 1 ms before the end. Add every
   available native and returned sampler time inside the clip. Within
   0.01 ms prefer the planned grid, then the earliest additional time.
   This includes all 658 original times and at least 2,608 times and
   54,380,496 indexed corners per route. Measure frame starts at 25 Hz,
   all intermediate times and the endpoint separately. Also report the
   original grid, additional times and maxima at the two known peaks.
4. Import each file through `meshFile` in a clean project. Evaluate the
   native and returned rig and shape tracks directly with Riffglass playback
   kernels at each time in seconds. Apply the open shape before four-weight
   skinning. Hold channel endpoints without wrapping, fitting or retiming.
   Use float32 mesh buffers and accumulate positions in double precision.
   Freeze the original one-to-one oriented bind match within 0.01 mm per
   corner, allowing cyclic reordering and vertex splits. Reject ambiguous,
   reversed or unmatched triangles. Include all indexed corners and repeats.
   Stream one pose per side and retain maxima, worst pairs, counts above
   1 mm and root mean square error. The synthetic tests compare the
   streaming implementation against the original scene evaluator.
5. A reading passes only with valid metadata, finite geometry, maximum
   Euclidean error ≤1 mm, endpoint-to-opening displacement ≤1 mm and
   some corner moving >10 mm from opening in each file. Report four
   independent route verdicts, each requiring all four readings. Keep any
   failure, continue unaffected readings and retain interrupted files.
   No retries, substitutions or post hoc tolerance changes.

The output contains the run record, frozen manifest for a study, copied
inputs, route requests, logs, generated GLBs, `report.json` and
`SHA256SUMS`. Study exit 0 requires all routes to pass. Exit 1 means a
complete measurement with at least one failure, including the archived
control. Exit 2 denotes an input, environment or completeness problem.
Smoke exit 0 means the expected control failure and three passes occurred.
