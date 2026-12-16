# Move one part and keep the rest

**Eight moves saved as predicted. Eight declined as predicted.** The [frozen cases](../../../../benchmarks/authoring/placement/) cover nine familiar projects. A reader wrote the expected answers from the source and implementation. This checks the host's behavior when given exact names and faces. There were no model calls.

![Saved and moved parts for eight changes, including a nozzle carried to the left with its spout](placements.png)

[Four model views](pictures.png) · [Four film frames](film.png) · [All measurements](report.json) · [Input sizes](cost.json) · [Try a move](../../../javascript-api.md#move-a-named-part)

Try an English request such as “Could the wagon go to the right of the engine?” The [first comparison on three more models](english.md#what-changed-on-three-other-models) resolved 17/21 relations and produced six of seven eligible previews.

When a move would resize the model’s pieces, the [explicit size option](rigid.md) can change the overall dimension. On three new models, 21 of 21 typed moves passed after a correction to the checker, up from six by default.

## What changed

Each row gives the signed displacement of the named pieces in world metres. Every other part stayed fixed. The columns at right count changed pictures out of four.

| New relation | Moved together | Δx, Δy, Δz | Source substitutions | Mesh | Film |
| --- | --- | --- | ---: | ---: | ---: |
| Spout left of tank | Spout and nozzle | −1.8, 0, 0 | 1 | 4 | 4 |
| Nozzle above spout | Nozzle | 0, 0.5, 0 | 1 | 4 | 4 |
| Eye below body | Eye | 0, −0.2, −0.28 | 1 | 4 | 4 |
| Pendant above cap | Pendant | 0, 0.65, 0 | 2 | 4 | 4 |
| Front lens on grip | Front lens | 1.5, 0, 0 | 1 | 3 | 3 |
| Cylinder above silver panel | Cylinder and sphere | 1.2, 0, 0 | 1 | 4 | 4 |
| C behind A | C | 0, 0, −4.6 | 1 | 4 | 4 |
| C right of B | C | 1.5, 0, 0 | 2 | 4 | 4 |

The camera’s **rear lens** stayed put and hid the edit on the other side. The moved front lens was invisible from behind, so the back inspection and frame 24 matched exactly. On the robot, the eye moved between the feet and almost disappeared in the quarter view. Both front and back views show it. A correct move can produce an awkward design. Review multiple pictures before saving.

All 16 previews preserved every project file. The eight accepted edits changed only the requested anchor and/or face tokens. Each affected Model and Film. The saved model pictures matched the previews byte for byte. All films kept 48 frames at 24 fps. We compared frames 0, 12, 24 and 47 at 256 × 144. This check sampled the film without encoding a movie. Each second save with stale revisions failed with `RG411`.

- The eight meshes had 22 touching pairs and 15 gaps. No contact was inconclusive. One move retained an existing edge contact. A different proposal would have added one and was refused.
- The other two geometry refusals detected a resize caused by `fitSize` and coincident surfaces. Five source checks refused a root, an individual copy in a row, a cycle, a protected film and an offset placement. No refused move returned a patch or apply request.
- Three.js read all 16 editable GLBs (199,040 bytes total). Across 9,756 paired triangle corners the largest position error was below 0.072 µm per axis. Part identities, topology, finishes and normals passed the [independent checks](../../../../benchmarks/authoring/placement-glb.mjs). Khronos validation found zero errors and zero warnings.

## What a model would have to read and write

The ordinary part sheet exposed zero literal fields on these eight accepted inputs. For each, compare the full source plus a unique literal replacement with a placement sheet plus a request. Count each input and output once with `js-tiktoken@1.0.21` and `o200k_base`. Keep revision strings in the host.

| Exact text, eight accepted cases | UTF-8 bytes | Tokens |
| --- | ---: | ---: |
| Current source | 9,202 | 3,125 |
| Literal `{find,text}` | 617 | 194 |
| Placement sheet | 1,305 | 366 |
| Named request | 403 | 115 |
| Complete placement review, including apply data | 13,070 | 5,301 |

The paired **discovery plus request** fell from 3,319 to 481 tokens (85.5%). Every individual named request was shorter than its literal replacement. If source is already in context, a new sheet plus request costs **more** than just the replacement on all eight. Keeping the revision on both the sheet and request raises their combined total to 1,125 tokens. A literal patch with path, mode and revision costs 616 tokens across eight requests.

Showing the full placement review to the model would add 5,301 tokens. The eight refusals cost another 354 sheet tokens, 127 request tokens and 1,039 review tokens. These counts exclude images, prompts, MCP catalogs and envelopes, and further turns. They cannot establish end-to-end savings.

## Repeat the measurement

The first pass took 22.66 s including startup, file writes, rendering and GLB validation, pinned to one Linux CPU while another job ran. A clean replay took 23.73 s, producing identical reports, raw strings and media. This is a check on reproducibility. It does not time interactive latency.

Use Node 24.22.3 on Linux and the toolchain from [1bb8664](https://github.com/vaishakh3/riffglass/tree/1bb8664fdd8c3fc92c5ad40028b831032f9a33ad). The cost and view helpers were added with this report. Use a new directory for the run. Supply the installation folder containing `node_modules/js-tiktoken` as `TOKENS`.

```sh
node benchmarks/authoring/placement/run.mjs run
node benchmarks/authoring/placement/cost.mjs run "$TOKENS" > run/cost.json
node benchmarks/authoring/placement/views.mjs run
```

The [key](../../../../benchmarks/authoring/placement/cases.json) SHA-256 starts with `10c695d0b73e3f4a`. The full first report hashes to `9a8b595485f552ecec65dd3ccaab7b872e0de573b4ab1f218ac88ef9f11fa8b0`. Project digests include tool versions. Use the measurements and saved revision for comparisons across versions.
