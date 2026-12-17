# Cut the Néroli spot from a cached pair

Use [pair.py --campaign](PAIR.md) to prepare the opening and closing readings once. `campaign.py` plans the two cuts and assembles existing PNGs. Neither command below starts a renderer. Keep the pair cache private. Use the exact `receipt` path printed by `pair.py`, including `pairs/<key>/output/pair.json`.

## Choose the picture cuts

Run from the checkout root with the [presenter prerequisites](PAIR.md). Use a fresh file for each edit, outside the cache.

```sh
p=benchmarks/presenter
pair=/path/to/cache/pairs/KEY/output/pair.json
python3 -B "$p/campaign.py" plan "$pair" fixed.json
python3 -B "$p/campaign.py" plan "$pair" lead.json --glass
python3 -B "$p/campaign.py" plan "$pair" spot.json --glass --difference > sources.json
```

The printed JSON gives the two project paths and zero-based source ranges. Each end is exclusive. The saved file is a standard [sequence plan](SEQUENCE.md) for preview. Both switches work independently. Each requests a cut 80 ms before the named word. The resolver snaps to the nearest frame, with ties going later.

| Edit | Opening frames | Insert frames | Closing frames | End card frames |
| --- | ---: | ---: | ---: | ---: |
| Fixed | 120 | 120 | 120 | 0 |
| `--glass` | 50 | 190 | 120 | 0 |
| `--difference` | 120 | 120 | 57 | 63 |
| Both | 50 | 190 | 57 | 63 |

These counts use the paced Mara recordings with “glass” at sample 102895 and “difference” at sample 117389 of its own take. Use your plan's ranges for different alignments. The insert starts at local frame 0 and the end card finishes on local frame 62. If a later cut needs just the last part of the card, still supply all 63 pictures. An edit that exceeds either shot's duration fails before export.

## Deliver from existing frames

Each folder must include its render recipe and per-frame receipts. For the two product shots, use `native-frames.mjs` on the separate [Insert and EndCard projects](insert/README.md). Bare PNGs from the framing checks lack these receipts. Use 1080×1920 throughout, or add `--review` for matching smaller 9:16 pictures. Delivery needs Pillow, NumPy, FFmpeg and FFprobe.

```sh
# Reuse the Cycles folders recorded in the pair.
python3 -B "$p/campaign.py" deliver "$pair" fixed.json png/detail fixed-film

# Supply matching Cycles or native presenter folders independently.
python3 -B "$p/campaign.py" deliver "$pair" spot.json png/detail spot-film \
  --presenters png/hook png/close --card png/card --burn
```

Use `--card` exactly when the plan includes `--difference`. A live pair or a pair of proxy movies needs `--presenters`. Supply the opening folder first. Extra frames after early cuts can stay in their folders. The optional `--burn` overlays captions and requires FFmpeg with libass. All exports include editable WebVTT captions.

The command checks the pair index, validation report, both readings, captures, saved plan and selected PNG receipts. It verifies the presenter take seals against the pair. Product receipts identify the projects at render time. To compare them to the current product source, run the same [native frame command](SEQUENCE.md#native-pngs) with `--verify` on that source and range. These local checks detect changed files and stale inputs. They do not authenticate third-party receipts.

A new output directory contains `sequence.mp4`, the final plan with image hashes, copies of the render recipes, `delivery.json` and `check.json`. Each cut preserves both full narration tracks and the silent middle five seconds. The checker verifies 360 distinct pictures at 24 fps and 720,000 presented samples per channel at 48 kHz. To rerun it, use the project paths from the matching plan.

```sh
hook=$(python3 -c 'import json,sys; print(json.load(sys.stdin)["hook"])' < sources.json)
close=$(python3 -c 'import json,sys; print(json.load(sys.stdin)["close"])' < sources.json)
python3 -B "$p/sequence_check.py" spot-film "$hook" "$close"
```
