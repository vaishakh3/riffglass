# Updating the sun map during play

[Recorded results and verification](../docs/benchmarks/game-shadows/README.md) · The smaller update matched the pixels but missed the speed target.

Use the real sequence of poses from the Zephyr flight and Aphelion route. Capture them once per run and feed the same geometry, transforms, lighting and graphics helpers to two versions of the WebGL2 renderer. Store each mesh once to preserve object identity. Skinning, game logic, audio and HUD cadence are outside this comparison.

Run in a locked checkout with Node 24, Playwright and `RIFFGLASS_CHROME` set to one Chromium executable. Point `OLD` at the **trusted** baseline containing `src/stage-gl.mjs`. The fixture imports and runs that code. It serves the generated poses on an ephemeral loopback port and cleans up after the browser exits.

```sh
for game in Zephyr Aphelion
do
  node benchmarks/game-shadows.mjs --baseline "$OLD" --game "$game" --pictures --output "$game-pixels.json"
  node benchmarks/game-shadows.mjs --baseline "$OLD" --game "$game" --output "$game-motion.json"
  node benchmarks/game-shadows.mjs --baseline "$OLD" --game "$game" --still --output "$game-still.json"
done
```

- Check SHA-256 of every full RGBA8 readback against the first run. The pictures pass uses all recorded ticks after the initial pose. Require exact equality, real motion in each moving interval and zero browser or GL errors. Record the actual sample count, driver, stage, pose and graphics hashes. A small `--smoke` run checks the harness only.
- Use the same SwiftShader adapter at 640 × 360, with a 4× MSAA request. The motion run uses 32 consecutive ticks starting at tick 50 in Zephyr and 36 in Aphelion after eight warm-ups. The still run repeats the first measured pose through the same cache. Five independent Chromium sessions per workload run candidate, baseline, baseline, candidate. Measure submission and time through full pixel readback separately. Exclude hashing from frame time. Keep all intervals and raw runs. Compare paired medians and p95 by [resampling whole sessions](paired-samples.mjs). Flag any submission below clock precision instead of substituting a made-up value.
- Aim for lower completed median on moving scenes and no repeatable regression on still views or p95. Separate fewer triangles from speed. A change in draw count is useful evidence of work avoided but cannot establish a frame-rate gain. Require the original renderer on unsupported projections and arbitrary changes, with targeted visual tests for off-screen motion, invalidation, reset and restoration of GL state. Report bundle growth.
- This isolates two Riffglass revisions. [Matched Three.js comparisons](../docs/benchmarks/stages.md) use a different harness. Software timings do not establish performance on physical GPUs.
