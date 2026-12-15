# One-literal edits to a tabletop synthesizer

## First-attempt deliveries and total tokens for six supported edits

- **1.5B** · Riffglass 0/6 (7558 tokens), Three.js 1/6 (5855 tokens), Blender 1/6 (7196 tokens). Delivery difference (Riffglass − Three.js) **-1**.
- **7B** · Riffglass 1/6 (≥6303 tokens), Three.js 5/6 (5867 tokens), Blender 3/6 (7205 tokens). Delivery difference (Riffglass − Three.js) **-4**.

Each model was scheduled for one attempt per [request](../../../../benchmarks/authoring/literal/requests.json) and arm at seed 17. Six edits need the exact slot and value plus a reusable source, two checked GLBs, a 48-frame movie and both importers. Export and viewer counts include legal mistakes. Two blocked requests need an explicit refusal. A legal patch on either is a false acceptance. The no-source control sees the same facts and slot table, with no exporter.

**Bold answers** match the key. A † marks a failed physical job. In the paired tables, each side lists requests passed only by that arm, in header order. An en dash (–) means none. An em dash (—) means unavailable or inapplicable.

## Qwen2.5-Coder-1.5B-Instruct

| Arm | Legal /6 | Exact /6 | Export /6 | Viewer /6 | **Delivered /6** | Refused edits /6 | Correct refusals /2 | False accepts /2 | Other blocked failures /2 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Riffglass | 1 | 0 | 1 | 1 | **0** | 2 | 2 | 0 | 0 |
| Three.js | 1 | 1 | 1 | 1 | **1** | 4 | 1 | 0 | 1 |
| Blender | 1 | 1 | 1 | 1 | **1** | 3 | 1 | 0 | 1 |
| No source | 2 | 0 | — | — | — | 2 | 2 | 0 | 0 |

| Request | Key | Riffglass | Three.js | Blender | No source |
| --- | --- | --- | --- | --- | --- |
| q1 span | d 0.44 | refuse | refuse | **d 0.44** | invalid |
| q2 paint-relative | e #773bde | invalid | invalid | refuse | d 0.16 |
| q3 blocked-range | refuse | **refuse** | invalid | invalid | **refuse** |
| q4 shift-relative | l 0.05 | refuse | refuse | refuse | refuse |
| q5 paint | b #ff6552 | invalid | **b #ff6552** | invalid | refuse |
| q6 blocked-pair | refuse | **refuse** | **refuse** | **refuse** | **refuse** |
| q7 shift-absolute | g 0.21 | d 0.21 | refuse | refuse | d 0.16 |
| q8 diameter | a 0.06 | invalid | refuse | invalid | invalid |

| First / second | Exact edit only | Delivery only | Correct refusal only |
| --- | --- | --- | --- |
| Riffglass / Three.js | – / q5 | – / q5 | q3 / – |
| Riffglass / Blender | – / q1 | – / q1 | q3 / – |
| Riffglass / No source | – / – | — | – / – |
| Three.js / Blender | q5 / q1 | q5 / q1 | – / – |
| Three.js / No source | q5 / – | — | – / q3 |
| Blender / No source | q1 / – | — | – / q3 |

| Arm | invalid | budget | error | interrupted | unattempted |
| --- | --- | --- | --- | --- | --- |
| Riffglass | 3 | 0 | 0 | 0 | 0 |
| Three.js | 2 | 0 | 0 | 0 | 0 |
| Blender | 3 | 0 | 0 | 0 | 0 |
| No source | 2 | 0 | 0 | 0 | 0 |

| Scope | Calls | Wrapped | Runtime I / O | Metered I / O | Reply | Wall s | Inference s | Edit I / O | Tokens / delivery |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Riffglass | 8 | 10017 | 10009 / 60 | 10017 / 60 | 49 | 366.023 | 358.308 | 7509 / 49 | — |
| Three.js | 8 | 7753 | 7745 / 59 | 7753 / 59 | 45 | 291.410 | 286.033 | 5811 / 44 | 5855 |
| Blender | 8 | 9537 | 9529 / 62 | 9537 / 62 | 49 | 361.832 | 358.781 | 7149 / 47 | 7196 |
| No source | 8 | 3433 | 3425 / 60 | 3433 / 60 | 48 | 134.219 | 131.280 | 2571 / 48 | — |
| Session total | 32 | 30740 | 30708 / 241 | 30740 / 241 | 191 | 1165.506 | 1134.402 | — | — |

| Session | Turns | Preflight s | Startup s | Load s | First turn s | Wall s |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 32 | 4.406 | 7.371 | 7.371 | 69.019 | 1165.506 |

Cold rate **26.582 tokens/s** (26.375 in, 0.207 out, 0.027 calls/s). Peak reported RSS 2402628 KiB on AMD EPYC 7763 64-Core Processor (linux, x64).

## Qwen2.5-Coder-7B-Instruct

| Arm | Legal /6 | Exact /6 | Export /6 | Viewer /6 | **Delivered /6** | Refused edits /6 | Correct refusals /2 | False accepts /2 | Other blocked failures /2 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Riffglass | 3 | 1 | 3 | 3 | **1** | 0 | 0 | 0 | 2 |
| Three.js | 5 | 5 | 5 | 5 | **5** | 0 | 0 | 1 | 1 |
| Blender | 4 | 3 | 4 | 4 | **3** | 0 | 0 | 0 | 2 |
| No source | 3 | 1 | — | — | — | 0 | 0 | 0 | 2 |

| Request | Key | Riffglass | Three.js | Blender | No source |
| --- | --- | --- | --- | --- | --- |
| q1 span | d 0.44 | invalid | **d 0.44** | invalid | invalid |
| q2 paint-relative | e #773bde | interrupted | **e #773bde** | j #773bde | **e #773bde** |
| q3 blocked-range | refuse | invalid | invalid | invalid | invalid |
| q4 shift-relative | l 0.05 | invalid | invalid | invalid | invalid |
| q5 paint | b #ff6552 | **b #ff6552** | **b #ff6552** | **b #ff6552** | m #ff6552 |
| q6 blocked-pair | refuse | invalid | k 0.42 | invalid | invalid |
| q7 shift-absolute | g 0.21 | k 0.21 | **g 0.21** | **g 0.21** | k 0.21 |
| q8 diameter | a 0.06 | a 0.12 | **a 0.06** | **a 0.06** | invalid |

| First / second | Exact edit only | Delivery only | Correct refusal only |
| --- | --- | --- | --- |
| Riffglass / Three.js | – / q1 q2 q7 q8 | – / q1 q2 q7 q8 | – / – |
| Riffglass / Blender | – / q7 q8 | – / q7 q8 | – / – |
| Riffglass / No source | q5 / q2 | — | – / – |
| Three.js / Blender | q1 q2 / – | q1 q2 / – | – / – |
| Three.js / No source | q1 q5 q7 q8 / – | — | – / – |
| Blender / No source | q5 q7 q8 / q2 | — | – / – |

| Arm | invalid | budget | error | interrupted | unattempted |
| --- | --- | --- | --- | --- | --- |
| Riffglass | 4 | 0 | 0 | 1 | 0 |
| Three.js | 2 | 0 | 0 | 0 | 0 |
| Blender | 4 | 0 | 0 | 0 | 0 |
| No source | 5 | 0 | 0 | 0 | 0 |

| Scope | Calls | Wrapped | Runtime I / O | Metered I / O | Reply | Wall s | Inference s | Edit I / O | Tokens / delivery |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Riffglass | 7 | 10017 | 8758 / 64 | 8765 / 64 | 57 | 1425.918 | 1418.143 | 6257 / 46 | — |
| Three.js | 8 | 7753 | 7745 / 74 | 7753 / 74 | 66 | 1240.963 | 1231.542 | 5811 / 56 | 1173.4 |
| Blender | 8 | 9537 | 9529 / 74 | 9537 / 74 | 66 | 1657.334 | 1651.292 | 7149 / 56 | 2401.67 |
| No source | 8 | 3433 | 3425 / 74 | 3433 / 74 | 66 | 539.468 | 532.364 | 2571 / 56 | — |
| Session total | 31 | 30740 | 29457 / 286 | 29488 / 286 | 255 | 4961.325 | 4833.341 | — | — |

| Session | Turns | Preflight s | Startup s | Load s | First turn s | Wall s |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 6 | 30.449 | 29.569 | 29.569 | 292.526 | 1121.470 |
| 2 | 26 | 10.660 | 26.466 | 26.466 | 37.133 | 3839.855 |

Cold rate unavailable. Peak reported RSS 8543184 KiB on AMD EPYC 7763 64-Core Processor (linux, x64). Observed values only. Interrupted meters and resumed wall times are lower bounds.

## Reading the counters

All eight requests count, including failures. I / O means input / output. Wrapped prompts and replies are separately tokenized. Metered input adds one to runtime input when output is positive. Output is unchanged. Tokens per strict delivery divide all six supported requests’ metered input plus output by strict successes. The ratio is unavailable with zero successes or incomplete accounting. Model tool calls were zero. Cached use and price are unavailable.

Arm wall time sums measured turns. Session time includes preflight, load and shutdown after Node imports and option parsing. Load is part of startup. First turn runs from session start through the first recorded result. Per-turn context, first text when observed, inference, CPU and memory counters are in [the receipts](evidence.json). No separate generation-only clock was recorded. Delayed shared builds prevent per-edit end-to-end timing.

## Native files and movies

Without model calls, the independent key yielded Riffglass 6/6, Three.js 6/6, Blender 6/6. Its two refusals need no export. The 18 reference builds and 16 legal model selections (15 distinct) required 23 unique revisions. Exact repeats within each tool saved 11 builds. All generations still count.

| Batch | Tool | Passed | Build | GLB | Viewer | Encode | Decode | Total | Rest / turn / movie bytes | Warnings | Min / mean SSIM |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Parents | Riffglass | 1/1 | 1.254 | 0.266 | 2.194 | 0.795 | 0.554 | 5.063 | 13956 / 16404 / 70520 | 0 | 0.99635 / 0.99707 |
| Parents | Three.js | 1/1 | 0.206 | 0.104 | 2.145 | 0.733 | 0.436 | 3.624 | 25332 / 26752 / 70624 | 0 | 0.99635 / 0.99711 |
| Parents | Blender | 1/1 | 3.273 | 0.118 | 2.536 | 0.489 | 0.473 | 6.891 | 18592 / 19988 / 71518 | 0 | 0.99630 / 0.99702 |
| Revisions | Riffglass | 9/9 | 15.583 | 1.428 | 29.270 | 8.998 | 9.351 | 64.637 | 125604 / 147636 / 629319 | 0 | 0.99616 / 0.99710 |
| Revisions | Three.js | 7/7 | 3.798 | 1.152 | 25.361 | 9.760 | 7.901 | 47.986 | 177324 / 187264 / 492896 | 0 | 0.99630 / 0.99709 |
| Revisions | Blender | 7/7 | 60.992 | 2.594 | 25.551 | 9.465 | 8.109 | 106.721 | 130172 / 139944 / 499254 | 0 | 0.99614 / 0.99702 |

Parents took 26.834 s including 4.625 s in the shared Blender check. Revisions took 244.649 s including 18.196 s in the shared Blender check. Stage sums above are seconds for unique jobs, excluding that batch check. File sizes are sums. SSIM gives the lowest frame and mean over verified movies, measuring encoding fidelity. All jobs passed.

## What this comparison covers

| Tool | Shown bytes | Card bytes | Reusable file bytes | Separate launcher bytes |
| --- | --- | --- | --- | --- |
| Riffglass | 1575 | 226 | 1747 | 548 |
| Three.js | 1077 | 262 | 2052 | — |
| Blender | 1810 | 254 | 2677 | — |

The Riffglass file uses the built-in compiler. JavaScript and Python include export and invocation code. Only the shown construction and card enter each source prompt alongside common text. The caller supplies the code and renderer. No implementation labor was measured.

One asset, one parameter mapping, two sizes in one model family and one seed cannot establish general productivity, speed or a universal token advantage. Familiarity, API style and prompt lengths differ. Every arm uses the same Three.js viewer. There was no human preference test.

## Provenance and replay

The [protocol](../../../../benchmarks/authoring/literal/PROTOCOL.md) and implementation were frozen at `ae2c7b75bb62ad4dd7ceb0c9592257e09cde47b5` on 2026-12-15 before opening the independently AI-authored [requests and semantic key](../../../../benchmarks/authoring/literal/requests.json) that day. The writer received the [brief](../../../../benchmarks/authoring/literal/author-brief.md). Separation was procedural on one machine. The combined commit was `8f8c091d8bc818d05ec4b931ac7f264da477cc5e`, tree `deef3ecd80a6fed3275982033b23412812b7ddd2`. Request SHA-256 was `2c490ae08d30031ccba315110bc557046e590ebed966f985d090ecdda7023791`.

Node v24.22.3, node-llama-cpp 3.22.4, Q4_K_M, two CPU threads, one fresh context per call. Blender 4.3.2, Three.js 0.187.0, validator 2.0.0-dev.3.10, Chromium 159.0.8154.6, ffmpeg version 7.1.5-0+deb13u1 Copyright (c) 2000-2026 the FFmpeg developers.

Run `node benchmarks/authoring/literal/report.mjs --check docs/release/agent-proof/literal` from the repository root. This recomputes the tables from audited decisions, counters and file receipts. It does not reconstruct private journals or reimport media. The public receipt SHA-256 is `96d72eb77ec07215fb20e7f52ebcee9b7640f17149363b0effd74f7e1f0f7400`.

To regenerate from a new private run, follow the protocol on the trusted frozen checkout with dependencies installed. Then use the reporting checkout and a new output folder.

```sh
node benchmarks/authoring/literal/report.mjs --engine "$ENGINE" --revision 8f8c091d8bc818d05ec4b931ac7f264da477cc5e \
  --parents "$ROOT/parents" --results "$ROOT/small" --results "$ROOT/large" \
  --edits "$ROOT/edits" --out "$OUT"
```
