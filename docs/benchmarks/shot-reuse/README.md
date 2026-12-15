# Redrawing one shot in a three-shot film

The [24-part radio](../../examples/radio.json) turns into view for one second, cuts to the dial, then shows the back. A full software render can now keep the first and last shots when the middle shot changes. **Both edited MP4s matched fresh renders byte for byte.** The camera, source pictures, decoded frames, stereo audio and both GLB exports also matched their clean controls.

| Render, in order | Pictures | Draws before | Draws after | Earlier pictures copied |
| --- | ---: | ---: | ---: | ---: |
| First delivery | 24 | 24 | 24 | 0 |
| Unchanged repeat | 24 | 0 | 0 | 0 |
| Lower the close-up from 8° to −19° | 24 | 24 | 8 | 16 |
| Extend that shot from 1 to 1.5 seconds | 28 | 28 | 12 | 16 |

The unchanged repeat reads all 24 pictures from its own sequence. The last edit moves the back view from frame 16 to frame 20. It keeps the same eight local sample times. Four pictures in the retimed close-up also happened to match earlier PNGs, but the renderer redrew the entire changed shot. In both edits only 13 of the 16 outer frames decoded to exactly the same pixels **across different cuts**. H.264 can encode the same source frame differently when other frames change. The comparisons against a fresh delivery of **each same cut** were exact.

The two control requests occupied 158 and 157 UTF-8 bytes. Their checked apply records were 325 and 324 bytes. Each changed one literal in roughly 7,500 bytes of source. Those numbers omit discovery, previews and replies. Measuring token cost requires the full conversation. A repeated apply was rejected as stale.

## Check the measurements

The [protocol](../../../benchmarks/shot-reuse/PROTOCOL.md) fixed the shots and acceptance rules before the first run. Each report includes all six renders, the two edits, the per-frame checksums and the positions the renderer actually drew. Both used Node 24.22.3 and FFmpeg 7.1.5. Use a clean checkout at the recorded revision to render again.

| Raw report | Revision | SHA-256 |
| --- | --- | --- |
| [Before](before.json) | [`b3bc095`](https://github.com/vaishakh3/riffglass/tree/b3bc0952e2e31e6a1e00d80df2ef6ee16863d0a5) | `1d4a9874e5a3ca542392d5f1fbbecd9dbca53c38aabba27f0f210c32c91d1c6f` |
| [After](after.json) | [`883348a`](https://github.com/vaishakh3/riffglass/tree/883348a5f3dd47bd300e9f1e3449971b50c3aaa5) | `9a669240b190f0fd3fc12b6a65c7ad3c2422fd794060cc11ce0eb932d7773a13` |

```sh
node benchmarks/shot-reuse/run.mjs --verify docs/benchmarks/shot-reuse/before.json
node benchmarks/shot-reuse/run.mjs --verify docs/benchmarks/shot-reuse/after.json
```

This measures avoided draws. Elapsed time was outside the study. Copying verified PNGs, writing a separate sequence, mixing audio and encoding still cost time. The source was silent. The study used 160 × 90 pixels, one software worker, 8 fps and one sample per frame. The two edited movies had mean SSIM 0.997349 and 0.997195 against their PNGs. See [eligibility and cache handling](../../render-quality.md#reuse-frames-after-a-cut-changes) before applying this result to another film.
