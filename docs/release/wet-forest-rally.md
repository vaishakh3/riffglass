# Wet-forest rally milestone

The [Three.js clip](https://x.com/threejs/status/2136617940510548213) plays at 1920 × 1080 and runs about 18 seconds. It follows a rally car into a wet forest drift, carries spray and gravel past the camera, pulls focus onto a droplet that refracts the car, then returns to racing in cool rain with headlights reflected on the road. It sets the visual bar. Riffglass will use an original car, course and edit.

The production milestone is a playable timed stage and a finished 18–30 second film from one recorded run. A creator should be able to change the stage, drive it again, and use the same cut on the new take. They should also be able to change camera, focus, and delivery settings while keeping the recorded performance. This milestone contributes to [S01–S05, A01–A04, T02–T05, V01–V06 and G01–G06](evidence.md).

## Specifications

| Status | Spec | Acceptance |
| --- | --- | --- |
| [x] | RF-01 · Inspect the reference and audit the renderer | Play the reference in Chrome. Identify the shots and effects. Map them to the authoring and render paths already on main. |
| [ ] | RF-02 · Author the stage and hero shot | An original procedural vehicle, forest and wet road compile through the CLI. A checked-in example reproduces a chase shot and at least one distinctly framed cut. Inspect real frames for car readability, course edges, road sheen and atmospheric depth. |
| [ ] | RF-03 · Drive the stage and direct a take | The offline browser build finishes a scripted run and accepts normal player controls. Capture and independently replay it from a clean project. At least one named cut follows the exact time of a typed event. Make the two-shot edit from a second recording with a different event time. |
| [ ] | RF-04 · Emit tire spray, gravel and rain | Tire emission follows a recorded position and speed, with persistent particle paths between samples. Use seeded lifetime and trajectories. Compare ordered, shuffled and resumed frame requests, including a cut and a slow-motion section. Nearby gravel and rain must remain distinct from soft spray. |
| [ ] | RF-05 · Light the road and resolve the macro shot | Show the car and headlights on wet surfaces, with roughness variation readable in motion. Put a refractive droplet in front of a recognizable subject and rack focus between them. Inspect mask-level evidence for the reflected highlight, focus falloff and bent image. |
| [ ] | RF-06 · Deliver and revise the cut | Independently decode landscape 1920 × 1080 and portrait 1080 × 1920 H.264 previews, confirm BT.709 signaling and frame counts, and check continuity at cuts. Re-render after a camera-only revision and compare unchanged shots by frame hash. Verify a fresh render and a restarted delivery against the same take. |
| [ ] | RF-07 · Compare fidelity and speed | Match the same geometry, instancing, materials, animation, camera, effects, resolution, shutter/pupil sampling and encoder in Riffglass and Three.js r187. Publish matched pictures and raw repeated timing runs. Run a separate visual review of the original Riffglass film. |
| [ ] | RF-08 · Compare the creator workflow | Starting from working projects of comparable quality, have experienced creators make one vehicle or course edit, replay the stage and deliver both cuts. Measure active revision time, delivery time and misses separately. Use the [release study targets](plan.md#full-targets-for-games-films-assets-and-creator-studies). |

## Existing building blocks

| Effect | Public Riffglass path | What the rally must prove |
| --- | --- | --- |
| Forest and atmosphere | [Rigid scene instances](../scenes.md), [fog and height-dependent mist](../mist.md) | Stable instance IDs and depth under a moving camera. |
| Wet track and lights | [Normal and roughness maps, planar reflections, spotlights and bloom](../scenes.md) | Wet and dry regions read differently at road level. Reflections move with the cars. |
| Motion and macro focus | [Cut-safe shutter samples and thin-lens focus](../render-quality.md), [glass and refraction](../path-tracing.md#glass-and-refraction) | A tight, fast shot has clean cut boundaries. A droplet bends the background under a focus pull. |
| Recorded edit | [Stage takes, tracked cameras and typed events](../scenes.md), [Sunthread](../examples/sunthread/) | Direct the forest run and make a second edit from the same authored project. |
| Delivery | [Frame estimates, named shots, manifests and independent verification](../render-quality.md) | Exact counts and repeatable decoded output from a fresh checkout and after interruption. |

## Comparison protocol

Publish film review and matched technical results separately. Blind reviewers score composition, motion, material realism, effect readability, temporal stability and originality from 1 to 5. Ask each reviewer to identify the wet-road, spray and focus-pull moments before showing any feature labels. Report individual scores and median per dimension.

For technical tests freeze one dry-control frame, one wet chase frame, one spray-heavy frame and one macro frame before timing. Report full-frame mean absolute RGB error, p95 error, and a subject-mask comparison. Require mean ≤4/255 on identical features. List approximations and measure them independently. Count every effect pass for the equivalent full shot.

Use separate cold-start, steady-state and encode runs. Follow the [paired timing procedure](plan.md#full-targets-for-games-films-assets-and-creator-studies), record the adapter, versions, samples, peak memory and scene manifest, and publish p50/p95/p99 with the raw runs. The release targets remain median and p95 completed render time ≤0.90× the Three.js path, p95 gameplay frame time ≤20 ms over five minutes, and median active revision time ≤0.50× the paired workflow. Hardware and software-rendered runs carry separate labels.

## Local graphics checks

MacBook Pro with Apple M1 Max, macOS 26.5.1 arm64, Node 24.15.0 and Chrome 159.0.8154.113. The offline renderer reported ANGLE Metal on WebGL2 and Apple Metal 3 on WebGPU. The glass fixtures use the same optics as the proposed macro shot. Across their eight scenes and both antialiasing settings, the worst mean RGB error versus the software renderer was 0.950/255 on WebGL2 and 0.780/255 on WebGPU. Both reproduced their opening image after a seek. Lens and mist fixtures also passed on both browser backends. The same test run passed the separate matched Three.js r187 lighting and GLB fixtures.

```sh
RIFFGLASS_CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
RIFFGLASS_MEDIA_TEST=1 node --test --test-concurrency=1 \
  test/three-picture.test.mjs test/lens.test.mjs test/glass.test.mjs test/mist.test.mjs
```

43 passed and the opt-in sky sweep was skipped. These fixtures qualify the effects individually. RF-07 requires measurements on the combined rally scene.

On the same Chrome and M1 Max, the [grove harness](../../benchmarks/grove.md) compared 4,096 trees through eight 640 × 360 views using 4× MSAA. The largest per-view mean error was 0.036/255 against Three.js with static 8 × 8 chunks. The offscreen view was blank on both paths. This smoke check verifies a shared forest workload and makes no speed claim.

```sh
node benchmarks/run.mjs --view grove --instances 4096 --three chunks \
  --size 640x360 --smoke --chrome "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
```

The [wet-road comparison](../benchmarks/wet-road.md) checks two reflected headlights across three views and a dry control. On this Mac, WebGL2 and WebGPU reproduced every Three.js pixel in the fixture. The comparison isolates a sharp planar reflection.
