# Confirmation of game dispatch on alternate inputs

Freeze this protocol, scripts, tests, manifest and input files before measuring. The [four-arm study](../../docs/benchmarks/game-steps-3/README.md) found an exploratory pass for D. Its Tidemark step p95 rose by 23.1% with four higher and four lower pairs. This study asks whether the same patch saves enough thread CPU to justify its complexity, without unacceptable latency or distribution costs.

Compare only A and D from revision `b5eb1109a2cd9893e0adf9a335d9014ed6e26f3f`. A is unmodified. D applies [the original interaction patch](../game-steps-3/interaction.patch) once, including compact and interaction handlers, resolved call hints and the earlier temporary array changes. Only `src/core.mjs` and `src/compiler.mjs` differ, adding 4,330 bytes together. Their hashes, the 248-file common digest and the [earlier harness](../game-steps-3/plan.mjs) are pinned. The [new manifest](plan.mjs) also checks the two additional projects and the public Zephyr project generator’s output. Every engine reads the same project from A. No production source, public command, example or build output changes for this study.

## Inputs selected before measurement

The six alternate routes supply the primary CPU evidence. They keep the earlier tick counts and rates but change the commands. Five are newly authored deterministic control scripts in the public capture format. Carillon already ships a keyboard performance. All nine routes count for regressions. The additional games and familiar Tidemark control cannot supply missing primary wins.

| ID | Game | Ticks / Hz | Selection |
| --- | --- | ---: | --- |
| deck | Tidelands | 360 / 30 | [Look around on deck](inputs/deck.json), steer under power, reverse and sound the whistle |
| banks | Aphelion | 252 / 24 | [Aim by keyboard](inputs/banks.json), fine-tune and make three strike attempts |
| ridge | Rimepost | 484 / 30 | [Change pace](inputs/ridge.json) through carved turns, braking and jumps |
| shoal | Pelagic | 486 / 30 | [Sweep the reef](inputs/shoal.json), change depth and sustain a call beyond the pulse interval |
| keys | Carillon | 432 / 24 | [Select and ring with keys](../../docs/examples/carillon/keys.json) |
| coast | Tidemark | 486 / 30 | [Vary throttle and boost](inputs/coast.json), braking through turns |
| trial | Tidemark | 486 / 30 | Repeat the [earlier gate run](../../docs/examples/tidemark/trial.json) unchanged |
| flight | Zephyr | 224 / 30 | [One-button flight](../../docs/examples/zephyr/flight.json) in the generated glider project |
| tour | Gallery | 150 / 30 | [Pick, drag and spin](../../docs/examples/workshop/tour.json) in Workshop |

Only the latter two games are new to this comparison series. The five new scripts exercise different forms of play and need not achieve a particular score. Fixed input hashes, lengths and schedules rule out seed searches, timing-based route selection, dropping a slow round or replacing a missed objective. Keep every result.

## Order and measurement

Use one Linux host and installation, preferably Node v24.22.3, with no inherited `NODE_OPTIONS`. Pin parent and children to the same available logical CPU. Record host, quota, dates, competing work and the freeze revision and digest externally. Prefer a quiet host. Each child reports its actual CPU mask, processor, platform, Node and V8 versions and timer. Start a fresh process with `--single-threaded --v8-pool-size=1 --expose-gc` for **each arm of each pair**. Check both archives before loading the selected engine. No second engine runs in that process.

Run six passes of nine consecutive pairs. For passes 1, 3 and 5 rotate the table left by 0, 3 and 6 routes respectively. On those passes odd table rows run AD and even rows DA, using their original row numbers. The next pass reverses the entire sequence, including arm order. Each route has three pairs in each direction. The [runner](run.mjs) starts 108 children serially. The [child](loop.mjs) runs three warm-ups followed by two measured routes, with forced GC, a yield and a fresh world each time. Retain all five trials but exclude the three preassigned warm-ups. That leaves 216 measured routes and 80,640 step samples.

- Thread CPU is user plus system milliseconds for the full route, including sampling. Wall p95 is the step time in milliseconds at one-based rank ⌈0.95 × ticks⌉ within each route. Timing excludes project loading, initial world creation, replay checks, page building, rendering, audio output and browser input.
- For each metric take the geometric mean of the two readings within each child. Divide D by A within each paired pass. Report all six ratios, the geometric mean of the six, lower and higher pair counts excluding ties, and the geometric mean within each order. Only these six pairs can vote. Compare before rounding. Report each route separately without pooling games or assuming independence between adjacent processes.
- Retain elapsed milliseconds per route, positive V8 heap changes summed and divided by ticks, and the count of negative changes. Garbage collection can mask allocation. Report medians of route CPU, individual route step medians and individual route p95s across 12 measured runs per arm, along with maximum step and total negative deltas. These are descriptive.

## Decision before rounding

A CPU win requires a D/A ratio at most 0.90, at least five lower pairs and both order-specific ratios below 1. A p95 spike is a pair where D reaches at least 1.25 times A and adds at least 0.5 ms. The absolute floor avoids counting very small delays as large spikes solely on percentage.

1. **No-go.** Any route has CPU or p95 above 1.05 with at least five higher pairs, or at least three p95 spikes. Any size budget violation also vetoes D. Vetoes take precedence.
2. **Inconclusive.** In the absence of a veto, retain A if any route has CPU or p95 above 1.05 overall, above 1.10 in either order, or two p95 spikes. A single spike on **either** Tidemark route is sufficient. Fewer than three primary CPU wins is also inconclusive.
3. **Confirm.** Require three or more primary CPU wins and zero vetoes or concerns. This qualifies the unchanged patch for integration review on the tested engine. Before changing a shipping engine require equivalent production-profile tests on the current revision, including old declaration fallback, browser playback and package checks.

The 10% CPU target calls for an improvement large enough to justify maintaining two additional handler paths. The 5% regression boundary applies even when signs disagree. The order check allows more noise in groups of three. The extra Tidemark rule directly addresses the previous mixed tail result. The [summary](summary.mjs) reports all reasons. Neither a pass nor a mixed observation establishes equivalent latency.

**Size budgets.** Limit the combined source increase to 4,500 bytes. Use exactly the standalone game builder’s `webPackage(plan, copyrightLine(plan.legal))` in memory. For each page D may add at most 16,384 UTF-8 bytes and at most 2% of A. After gzip level 9 the limits are 4,096 bytes and 2%. Both limits apply in each representation. Report full and player declaration bytes and numbers of compact and interaction markers separately. Gzip is a fixed transfer estimate.

## Behavioral safeguards and invalid runs

All warm-ups and measured trials must match one final digest per route of state, HUD, events, cues, music and result. Every child checks the same project, command hash, tick rate and count. Versions must be stable within arms and distinct between them. After removing only recognized resolved-operation hints, full and player declarations must each match A and account for exactly 13 added bytes per marker. A has none.

After its last measured route, each first-pass child additionally does the following.

- Capture a full-detail take with sound and a complete replay with checkpoints. Run the public replay verifier against that build’s own unchanged replay. Compare A and D take and replay digests excluding only the top-level build version.
- Check the live route from tick zero through its final frame using the earlier picture-key and selected-mesh digest, including object IDs, turns, mirror flags and texture IDs. Require the same trajectory, terminal digest and live evidence as the [prior Tidemark trial](../../docs/benchmarks/game-steps-3/raw/Tidemark.json.gz) for that repeat.
- Run the serialized player declarations with in-memory assets, then rerun with recognized hints removed. The unmarked declaration digest must equal A’s. Require matching player pictures and terminal state across both forms and both engines. This checks the old-plan fallback without opening a browser or weakening replay version validation.

A behavioral failure blocks adoption. Missing, reordered, altered or extra records, nonzero exits, child errors, changed inputs or host checks invalidate the run. In either case keep A and publish the failure. Preserve each failed child’s log and all partial data. Use a separately labeled directory for any new attempt and disclose it. Never use an incomplete subset. Retain raw records with internal SHA-256, compressed-file hashes and the recomputed summary.

## Reproduce

Run from the repository root with trusted archives and the baseline lockfile dependencies installed. Use Bash, Node 24.6 or newer, Git, tar, patch and Linux taskset. The preparation and synthetic tests below do not time any game. The public generator creates a fresh Zephyr project using the matching Workshop modules.

```bash
set -euo pipefail
unset NODE_OPTIONS
base=b5eb1109a2cd9893e0adf9a335d9014ed6e26f3f
study="$PWD/benchmarks/game-steps-4"
dir=$(mktemp -d)
for key in base interaction
do
  mkdir "$dir/$key"
  git archive "$base" src package.json package-lock.json \
    docs/examples/tidelands docs/examples/aphelion docs/examples/rimepost \
    docs/examples/pelagic docs/examples/carillon docs/examples/tidemark |
    tar -x -C "$dir/$key"
  ln -s "$PWD/node_modules" "$dir/$key/node_modules"
done
git archive "$base" docs/examples/workshop docs/examples/zephyr | tar -x -C "$dir/base"
node "$dir/base/docs/examples/zephyr/create.mjs" "$dir/base/generated-zephyr"
patch --batch --fuzz=0 -p1 -d "$dir/interaction" < "$study/../game-steps-3/interaction.patch"
node --test test/game-steps-4.test.mjs
node "$study/../game-steps-3/check.mjs" "$dir/base" "$dir/interaction" interaction
node "$study/run.mjs" --freeze
```

Record the committed harness revision and printed digest externally before measurement. The digest binds the earlier frozen harness including its patches and the new protocol, plan, runner, loop, behavioral checks, analysis, tests and alternate scripts. Set `FROZEN_SHA256` to the recorded value and choose an available logical CPU. In the same shell, start one complete run and recompute from the saved records.

```bash
cpu=2
taskset -c "$cpu" node "$study/run.mjs" "$dir" "$dir/out" "$FROZEN_SHA256"
node "$study/summary.mjs" "$dir/out" > "$dir/recomputed.json"
cmp "$dir/out/summary.json" "$dir/recomputed.json"
```
