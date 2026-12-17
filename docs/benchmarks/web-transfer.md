# Standalone game download size

Across seven games, the combined HTML size fell **20.9%**. With gzip level 9 applied separately to each page, combined transfer size fell **17.5%** between [the earlier SDK](https://github.com/vaishakh3/riffglass/commit/c2d2e9d83e387ada3ed67fd24f22897506e26648) and [the later SDK](https://github.com/vaishakh3/riffglass/commit/6cbcd30a3d7c8d754c51dd1718ad0203f9763966). Both builds include the player, its renderer, game code, sound data, textures and models.

| Game | HTML before | HTML after | Saved | Gzip before | Gzip after | Saved |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Aphelion | 3,806,798 | 3,087,551 | 18.9% | 2,270,658 | 1,832,085 | 19.3% |
| Carillon | 2,596,025 | 2,207,662 | 15.0% | 1,323,243 | 1,160,503 | 12.3% |
| Tidemark | 2,394,036 | 1,708,376 | 28.6% | 790,336 | 685,428 | 13.3% |
| Tidelands | 2,684,832 | 1,931,973 | 28.0% | 1,257,186 | 900,851 | 28.3% |
| Pelagic | 3,487,513 | 2,972,377 | 14.8% | 1,761,287 | 1,632,077 | 7.3% |
| Rimepost | 2,301,414 | 1,542,021 | 33.0% | 921,051 | 568,151 | 38.3% |
| Zephyr | 2,120,250 | 1,892,576 | 10.7% | 1,074,231 | 973,205 | 9.4% |
| **Seven games** | 19,390,868 | 15,342,536 | 20.9% | 9,397,992 | 7,752,300 | 17.5% |
| DockingBay | 940,097 | 856,715 | 8.9% | 232,199 | 230,801 | 0.6% |
| DockingBayLit | 956,785 | 872,346 | 8.8% | 235,814 | 234,319 | 0.6% |
| Switchyard | 342,641 | 331,911 | 3.1% | 89,088 | 88,741 | 0.4% |

All sizes are bytes. The bottom three rows are template controls, excluded from the seven-game sum. The summary percentages use total bytes across the seven pages. Lit Docking Bay uses the same light and shadow edit as [the startup benchmark](../../benchmarks/startup.mjs).

## What changed

Rimepost's model payload fell from 763,254 to 295,570 bytes. Signed index differences compress consecutive corners, and identical attribute tables can travel once across multiple materials. The player restores independent arrays at load time. Tidemark's program fell from 860,971 to 296,304 bytes after removing redundant call syntax. Choosing a lossless layout per image cut its texture payload from 704,946 to 581,332 bytes.

The comparison covers two complete revisions. The later SDK also changes collision sweeps, animation clocks and WebGL state handling. The remaining script grew by 4,251 bytes in Rimepost and 2,621 in Tidemark. Download size alone does not establish time to first frame, visual parity or a performance lead over another engine.

## Reproduce

Use two trusted local checkouts at the linked revisions with their normal dependencies. From this checkout run

```sh
node --expose-gc benchmarks/web-transfer.mjs ../riffglass-before ../riffglass-after
```

Append one or more table names to measure a subset. The [harness](../../benchmarks/web-transfer.mjs) calls the same page builder as the CLI, uses one page at a time and writes JSON to standard output. The [recorded results](web-transfer.json) use Node v24.22.3 and zlib 1.3.2.1-motley-285e94b. Repeating the command with different zlib versions may change the compressed sizes.

The report counts the shell around the script, the program and sound literals, the packed image array, model payload, asset index and remaining script. Gzip covers the entire page in one pass. The harness rejects differences in the input program, source dependencies, credits or sound payload. It reads the actual embedded assets, then compares SHA-256 digests of decoded textures, model data and any prebuilt GPU buffers. Empty model or buffer sets carry the empty digest. The checks verify asset data before drawing.
