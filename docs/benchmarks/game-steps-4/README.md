# Testing game dispatch on nine routes

**Keep the current runtime.** The proposed change met the CPU target on three of the six alternate routes. It also tripped two latency checks. No veto fired, so the [precommitted rule](../../../benchmarks/game-steps-4/PROTOCOL.md#decision-before-rounding) returns **inconclusive**.

A is the unmodified engine at `b5eb1109a2cd`. D is the same build with the [exploratory patch](../../../benchmarks/game-steps-3/interaction.patch) from the [four-arm study](../game-steps-3/). It selects a shorter implementation for common operations. This experiment measures **simulation**. For browser rendering against Three.js, see [the matched stages](../stages.md).

## Where the time went

Each time column shows A → D. Percentages use the geometric mean of six paired ratios. Parentheses count pairs with D below A. CPU is thread time for the route. The p95 columns concern elapsed time to simulate one step.

| Route | Route CPU, ms | CPU change | Step p95, ms | p95 change | Positive heap deltas per tick |
| --- | ---: | ---: | ---: | ---: | ---: |
| Tidelands · deck | 563.1 → 455.5 | −19.11% (6/6) | 2.131 → 1.780 | −16.45% (5/6) | −30.21% |
| Aphelion · banks | 383.9 → 385.0 | +0.28% (4/6) | 4.229 → 4.012 | −5.12% (4/6) | +0.48% |
| Rimepost · ridge | 1618.9 → 1584.8 | −2.10% (3/6) | 6.764 → 5.755 | −14.92% (4/6) | −12.90% |
| Pelagic · shoal | 1716.6 → 1630.5 | −5.01% (4/6) | 5.573 → 5.127 | −8.00% (4/6) | +1.91% |
| Carillon · keys | 824.7 → 684.4 | −17.02% (5/6) | 2.668 → 2.447 | −8.28% (3/6) | −35.06% |
| Tidemark · coast | 428.3 → 329.6 | −23.03% (5/6) | 1.143 → 0.944 | −17.46% (5/6) | −25.89% |
| Tidemark · trial | 554.5 → 351.4 | −36.62% (6/6) | 1.269 → 1.075 | −15.31% (5/6) | −25.52% |
| Zephyr · flight | 114.7 → 102.0 | −11.08% (3/6) | 0.730 → 0.697 | −4.53% (3/6) | −23.31% |
| Gallery · tour | 51.7 → 23.2 | −55.05% (6/6) | 0.285 → 0.300 | +5.35% (3/6) | −10.24% |

Tidelands, Carillon and Tidemark coast cleared all three CPU requirements. Only the first six rows can supply those wins. Both Tidemark routes reduced p95 in the aggregate. The repeat trial had previously raised concern. All nine rows count toward regressions.

* **Aphelion** had two large spikes despite a lower average p95. Pass 3 rose from 3.086 to 4.220 ms with D first. Pass 4 rose from 3.399 to 4.908 ms with A first. Both crossed the simultaneous 25% and 0.5 ms limits.
* **Gallery tour in Workshop** had the largest CPU reduction, yet p95 rose 5.35% overall. The difference was +15.02% with A first and −3.52% with D first. Three of six pairs increased. Its third pair rose from 0.233 to 0.475 ms. The 0.242 ms increase was below the absolute spike threshold.

Do not pool routes. Each child ran three warm-ups and kept two measured trials. The two readings share one process. The six paired passes are the voting units. The [summary](raw/summary.json) includes every ratio, both orders, medians, maxima, negative heap counts and the sizes used for the decision. Positive heap deltas are a proxy affected by garbage collection.

## What stayed the same

All 108 children finished. That gives 216 measured routes and 80,640 measured steps. Both arms agreed on the final state within each route, the recorded take and replay after accounting for the build identifier, and 3,369 live frame descriptions across the nine routes. The checker hashes picture keys and selected mesh data. It also checks player playback with and without the new hints. The [protocol](../../../benchmarks/game-steps-4/PROTOCOL.md#behavioral-safeguards-and-invalid-runs) defines the coverage of these comparisons.

D adds 4,330 bytes of source. All page budgets passed. The next table reports UTF-8 declaration bytes for A → D, the number of compact / interaction hints in D, and the change in standalone page bytes. A carries no hints. The compressed column uses gzip level 9.

| Route | Full bytes | Hints | Player bytes | Hints | Page Δ | Compressed Δ |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| deck | 1176126 → 1185083 | 673 / 16 | 485766 → 491330 | 412 / 16 | 8594 | 881 |
| banks | 385960 → 388430 | 148 / 42 | 198154 → 200221 | 117 / 42 | 5097 | 718 |
| ridge | 912929 → 919000 | 443 / 24 | 523744 → 528866 | 370 / 24 | 8152 | 965 |
| shoal | 1139998 → 1150151 | 768 / 13 | 572291 → 578687 | 479 / 13 | 9426 | 1023 |
| keys | 870066 → 876410 | 478 / 10 | 275951 → 279058 | 229 / 10 | 6137 | 751 |
| coast | 858291 → 863842 | 409 / 18 | 858291 → 863842 | 409 / 18 | 8581 | 753 |
| trial | 858291 → 863842 | 409 / 18 | 858291 → 863842 | 409 / 18 | 8581 | 753 |
| flight | 1445629 → 1453273 | 581 / 7 | 164501 → 166243 | 127 / 7 | 4772 | 943 |
| tour | 480537 → 486244 | 433 / 6 | 230591 → 233711 | 234 / 6 | 6150 | 697 |

## Replay the decision

Run from the repository root with Linux, Bash, Node 24.22.3 and the checked-out dependencies. The [protocol and harness](https://github.com/vaishakh3/riffglass/tree/282ad2648cb7c0c8c67f4837655231e4a6ef91c3/benchmarks/game-steps-4) were frozen before the first child. Each compressed file has a recorded SHA-256 in the pinned summary and encloses another digest of the original record.

```bash
set -euo pipefail
raw=docs/benchmarks/game-steps-4/raw
suite=benchmarks/game-steps-4
out=$(mktemp -d)
test "$(node "$suite/run.mjs" --freeze)" = f93ea43dcad4adbc9b7a4179763e73ef72e46a00988189509e7a6f0e6cbacc54
printf '%s  %s\n' 56bf6003ac7bccde1146a7b8cdf26af5eb586393ffe3d7cc8cd87dff185060f2 "$raw/summary.json" | sha256sum --check
node "$suite/summary.mjs" "$raw" > "$out/summary.json"
cmp "$raw/summary.json" "$out/summary.json"
```

The [run order](order.txt) covers 13:33:41–13:48:03 UTC on 16 December 2026, Linux x64, AMD EPYC 7763, Node v24.22.3 and V8 13.6.233.17-node.63. Parent and children used logical CPU 2 and a shared four-CPU quota of 400,000 µs per 100,000 µs. Other cores carried presenter renders, encoding, compiler and browser tests. A file transfer and system work shared the host. Local model inference paused throughout. Contention can affect elapsed tails, so this single-host result cannot identify the cause of either spike. All observations stand.

For a new measurement follow [the original instructions](../../../benchmarks/game-steps-4/PROTOCOL.md#reproduce) with new directories. A useful follow-up is to profile the two affected routes on an idle machine and check whether a narrower change can preserve the three wins.
