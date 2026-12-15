# Face placement after seeing the requests

The revised draft reader passed **32 of 32 layouts** and refused **12 of 12 conflicts** in this [development replay](recheck.json). The developer read these requests and the original failures before revising the parser. The [blind results](initial.json) stand. Neither run measured model performance.

| Same 44 requests | Earlier reader | First face update | After seeing the cases |
| --- | ---: | ---: | ---: |
| Layouts meeting the geometry and plan checks | 8/32 | 15/32 | 32/32 |
| Clarifications by refusal | 8/12 | 8/12 | 12/12 |
| Total | 16/44 | 23/44 | 44/44 |

The [replay script](../../../../benchmarks/authoring/face-trials/recheck.mjs) reproduced all 44 decisions and measurements of the first face update exactly before reporting the comparison. The 15 successful source hashes stayed identical. All 32 revised layouts reached compilation, evaluation and inspection under the original [judge](../../../../benchmarks/authoring/face-trials/PROTOCOL.md).

## What changed

- The reader separates row direction from mounting face. In a line running from front to back below a panel, the row runs along Z and the contact normal is −Y. A following command can start another row on the same support.
- Edge words and the order of two named pieces can qualify a shared face. A single named edge aligns with the support boundary. Paired pieces reserve space between them.
- The four previously accepted conflicts now stop at an inconsistent count, missing orientation, impossible left/right order or unsupported measured gap. The [diagnostics](recheck.json) also distinguish an explicit empty-face rule and an individual-copy constraint from an unknown support or missing swatch. The frozen check awards a refusal without rating how well its explanation helps the author.

The [additional tests](../../../../test/brief-clauses.test.mjs) cover three descriptions per valid face and row axis, coordinated groups, singular and plural references, named order, opposite faces and explicit constraints. The reader still understands a limited parts list. It cannot infer unseen reference material or reliably solve arbitrary spatial instructions. Use a plan for exact distances and placements of individual copies. This comparison says nothing about appeal, visibility, export quality or success on new descriptions.

See the [development method](../../../../benchmarks/authoring/face-trials/RECHECK.md) to reproduce it. Reuse the original frozen engine archive. Node 24.22.3 on Linux x64 generated the published report. A later reader revision can give different results.
