# Fresh-agent proof

[`scripts/agent-proof.mjs`](../../../scripts/agent-proof.mjs) gives a language model an empty directory and a Riffglass MCP server, and nothing else about Riffglass. The model is asked to start from the `stage` template, add a 3D model named `Beacon` and a two-second film `BeaconFilm` that shows it turning, keep the template's outputs working, and build the model. The script then checks the project itself, without the model: exports and paths, piece count, height, frame count and rate, that two frames differ, and that the built GLB exists with two or more colors.

Each numbered directory holds the original reports. A report records the task, tool names with truncated error messages, final entry source and checks. Tool arguments, successful responses and most model messages were not retained.

## Results

Runs are grouped by the state of the toolchain. Each later round followed a change made because of the round before.

| Round | Change before it | gpt-5.5 | gpt-5.4-mini | gpt-4.1 |
|---|---|---|---|---|
| `1-original` | none | 1 of 1 | 0 of 1 | not run |
| `2-reference-tool` | `riffglass_reference` tool; argument errors list what the call takes; an empty directory points to `riffglass_initialize` | 3 of 3 | 0 of 3 | 0 of 3 |
| `3-export-note` | exporting a recipe function explains what to write instead | 3 of 3 | 0 of 3 | 0 of 3 |
| `4-export-recipe` | `export Recipe to ...` works for a recipe that needs no arguments; `sphere`, `cylinder`, `cone`, `torus` | 3 of 3 | 1 of 3 | 0 of 3 |
| `5-examples-and-names` | `riffglass_reference` returns whole examples and takes longer queries; the stale-revision note says which revision to pass; a declaration may share a built-in's name | 3 of 3 | 0 of 3 | 0 of 3 |

Round 5 did not help the weaker models. gpt-5.4-mini stopped without an answer in two runs and never exported the model; gpt-4.1 reported done with a film missing, a film that does not change, or nothing applied.

## Where the work went

From the repository root, run `node benchmarks/agent-history.mjs --check` to recompute [the archived totals](baseline.json). Omit `--check` to print JSON. The digest covers sorted report names and bytes. Nulls mean unavailable. All 38 trials asked for the same thing. The changing toolchain and uneven group sizes make a pooled success rate unhelpful.

| Observed across the five rounds | Implication for the next experiment |
| --- | --- |
| 23,435,299 input and 792,976 output tokens over 822 turns. Round 5 gpt-5.5 used 194,915, 313,097 and 361,960 in total. | Measure schemas and retained messages separately. The original host sends both with every turn. We cannot reconstruct their exact historical shares, cache hits or price. |
| 275 of 913 calls requested reference material. 190 calls failed, including 58 of 113 source reads. | Distinguish bundled examples from project files. `examples/lamp-post.rg` alone accounts for eight missing-input errors. Fourteen failures looked for `riffglass.json` in an empty directory. |
| 21 lexical or parser errors. Models tried `import`, `include`, comprehensions, frame suffixes and parentheses on exported names. | Put complete, compilable syntax first. Explain how module names, names of outputs and filenames differ. |
| 12 missing `at` arguments, one unknown `yaw` argument, five type mismatches and eight attempts to export an unsuitable value. | Show signatures at the failing call. Include units, required placement and how to export a mesh. The 11 unknown-name or member errors include names that were added in later releases. |
| 16 stale source revisions, two stale target fingerprints, 16 host failures. There were 101 preview/apply calls following a failed edit in the same run. | Make the next safe operation obvious. Count actual retries in new runs. Some later edits were new work. |
| Every final project compiled, yet only 14 passed. In 15 unsuccessful trials the completion check matched `DONE`. In 19 trials the GLB check failed. | The unchanged starter compiles too. Check the requested target, observed movement and built bytes independently of the answer. |

The old clock started after setup and stopped after verification. A non-tool response ended the run even when empty. The reports cannot reveal time to first valid requested scene, which cameras the models intended, unique reference queries, first-attempt pass rates or how many errors a different diagnostic would have prevented. The brief requested a GLB build and a film declaration. It did not require an encoded film. Keep that distinction when comparing [new trials](../plan.md#how-to-judge-an-improvement).

## What this shows and does not

- One strong model completed the task in every run, in 11 to 28 model turns and about two to four minutes.
- Two weaker models mostly did not. In round 4, gpt-5.4-mini twice stopped without exporting the model. gpt-4.1 left a film whose frames do not change in one run, no film in another, and in the third applied nothing: it kept passing a wrong file revision and reported the server as blocked. The stale-revision error now says which value to pass; in round 5 gpt-4.1 still failed 24 of its calls in one run.
- This is one task, three runs per cell, from one model vendor. It is not a success rate.
- The checks are mechanical. "Two frames differ" does not prove the beacon is what turns; one gpt-5.5 film was looked at by hand and did show the beacon turning.
- The model cannot see pictures in this harness, so it never looked at its own film.

## Run it

```sh
node scripts/agent-proof.mjs --model gpt-5.5 --out report.json
```

The original live harness requires `OPENAI_API_KEY` in the environment and incurs provider charges. It exits 0 when every check passes. `--keep` leaves the project directory in place.

## Scripted creation, edit and export

[Finch](../../../benchmarks/authoring/finch.rg) is an original toy fish, written by hand. The [session](../../../benchmarks/agent-session.mjs) uses a fresh directory and the stdio MCP server. It preserves the `stage` template, appends a 1,282-byte program, checks the mesh and video, decodes five previews, changes the body color, checks the preview changed, reverts it, builds the model and renders the entire movie. The verification checks all 60 yaw angles, the GLB with Khronos, and the decoded H.264 and AAC against the PNGs and WAV. There is no model call or paid service.

[Raw measurements](finch.json) for 73867ab on Linux x64, four CPU quota, Node 24.22.3 and Chromium 159. The other film renders were paused for this run. In an earlier development run under load the same film took 21.19 s through the render job. Its wrapper returned a nonzero exit after writing the report. The isolated run completed with exit 0 and identical GLB, MP4 and frame digests.

| Work | Measurement |
| --- | --- |
| Loaded CPU, median / p95 | Compile 5.92 / 12.26 ms, mesh evaluation 8.60 / 20.00 ms, vertex buffer construction 25.05 / 153.88 ms, video evaluation 7.20 / 32.03 ms, sampling a 3D scene 0.019 / 0.106 ms |
| Software at 320 × 180 | PNG 33.05 / 100.89 ms, full file change through decoded preview 46.69 / 101.03 ms |
| Separate WebGL2 trial, SwiftShader 4× | First shader pair creation through link status 27.8 ms, first draw including readback 308 ms. GPU utilization unavailable. |
| From stdio launch | Discovery 0.918 s, valid targets 1.598 s, first decoded preview 1.912 s, artifacts 7.621 s, verification 8.159 s |
| Delivery | Build job 1.373 s, render job 3.999 s including FFmpeg 0.399 s. Render worker 5.597 CPU seconds and 235.6 MiB peak RSS. 142,044-byte GLB, 61,091-byte MP4, 0.997503 mean SSIM, silent 96,000 stereo samples |
| Distribution | npm 11.19.1 dry pack 4,564,933 bytes, extracted 7,501,403 bytes, of which 2,255,631 bytes of source modules. Dependencies excluded. |
| Tool context | 25 chat function descriptions and schemas cost 5,359 tokens per turn. Reading the entry file cost 4,333. Topic list plus three searches cost 15,662. Each full-file submission cost 4,956–4,964. |

The CPU probes run in process after delivery, each with a separate first sample followed by 30–59 measurements. Evaluating the video includes constructing its mesh. The film job includes starting a worker and encoder. These times overlap. RSS is per Node process, excluding child processes. CPU time includes parallel threads. Warm service timings omit stdio. This single baseline cannot establish a speedup or sustained performance.

The context probe counts `o200k_base` tokens in JSON arguments, tool text and chat function schemas plus server instructions. Its 23 calls use one scripted decision per tool and a final answer turn. Intermediate job polls run on the host. With full text history, the replay costs 769,778 tokens. This excludes the user prompt, images, chat delimiters, reasoning, final answer, resource list and any cache discount. It measures a specific replay policy. **It is not a model bill or an estimate of historical usage.** The raw file includes each tool, returned bytes, PNG hashes and token counts so other policies can be compared.

To reproduce the original run with the benchmark from this checkout, run it against the 73867ab engine, templates, package and docs. The tokenizer is optional and installed outside the project. Use Node 24, npm 11, FFmpeg and ffprobe 7.1.5 and Playwright Chromium 159 on Linux.

```sh
npm ci --ignore-scripts
tools=$(mktemp -d)
npm install --prefix "$tools" --ignore-scripts js-tiktoken@1.0.21
node benchmarks/agent-session.mjs --chrome "$RIFFGLASS_CHROME" --tokens "$tools" --output session.json
```

Omit `--chrome` to skip the shader trial. Use `--keep` to inspect the generated project. Generated job IDs affect a few tokens. The baseline comparison will require identical source, target checks, film poses and output digests. Compare schemas and references separately from changes in calls or message retention.

## Compact reference

[Three representations](signatures.json) of the same 385 registered function and method signatures took 16,301 tokens as named JSON records, 9,942 as JSON tuples and 7,327 as typed signature lines. The lines retain order, types and default values. A question mark denotes an omitted host default. These counts cover the compiler tables. Generic list operations and declarations such as `control` have separate rules.

The [starter](../../author.md) costs 606 tokens as Markdown and 660 in a tool text block. For the four Finch lookups, switching from full topic list and manual results to compact mode changes 15,662 tokens to 821 (94.8% less). This is **only the text of four replies**. The compact replies give less detail. Their effect on a model’s work needs independent measurement.

| Query | Full | Compact |
| --- | ---: | ---: |
| First request | 1,384 | 660 |
| `object3d` | 5,925 | 68 |
| `poseKey` | 2,296 | 60 |
| `sceneShot` | 6,057 | 33 |

Run `node benchmarks/authoring/signatures.mjs "$tools"` with the tokenizer directory above. Use `riffglass reference`, `riffglass reference "poseKey Node3D.motion"` or the [MCP tool](../../mcp.md#author-with-a-tool-client). [Tests](../../../test/reference.test.mjs) exercise every signature, a real turn and paging. The full manual remains available for deeper questions.
