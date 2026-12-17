# Néroli

A continuous 9:16 perfume insert for the presenter benchmark. A camera moves left and closer as a tall panel turns across the berry enamel. The fluted stopper, lettering, seal, bottle and blossoms come from the Solstice examples. The shot uses a single camera with the label in focus throughout. The wall gradient and the soft contact shadows on the stone are authored fields. The highlight on the bottle comes from the moving light.

## Make a copy

Run from the Riffglass checkout root with Node 22 or later. Use new output directories.

```sh
insert=benchmarks/presenter/insert
node "$insert/create.mjs" neroli
node "$insert/check.mjs" neroli
node "$insert/check.mjs" neroli proofs proof
```

The generator copies the campaign bottle and extracts the shared recipes from `docs/examples/solstice.rg`. The result is a self-contained, editable project. No downloaded assets or soundtrack are required.

Change the perfume, enamel and finish in `neroli/brief.rg`. Adjust the window tint, wall, camera and light path in `neroli/main.rg`. The default contact texture matches silhouette 1 and the three blossom positions. If you change the footprint or reposition the flowers, adjust `tabletop()` as well.

## Render a cut

```sh
# A five-second insert for a fixed edit
node "$insert/check.mjs" neroli fixed-png fixed

# A longer supply for a cut at frame 41
node "$insert/check.mjs" neroli lead-png long
```

Both use the same `Insert` timeline and native SDK renderer at 24 fps. Each output directory contains consecutive 1080×1920 PNGs starting at `0000.png`. The fixed cut ends on picture 119 and the longer cut ends on 198. The next frame is an exclusive endpoint. Use the [sequence plan](../SEQUENCE.md) to check how many pictures the edit actually needs. The SDK also exposes `film.framePng(index, width, height)` for other 9:16 review sizes.

The check verifies timing and digital silence. It tests the projected bottle and label paper for 6% and 20% frame margins respectively on all 199 pictures. The SDK estimates obstruction on a 37×65 grid. Ink and the raised seal can cover some paper. The optional proof renders only pictures 0, 55, 119 and 198 at 270×480 for inspecting motion and composition. Judge the small lettering at delivery resolution. Keep the sparse proofs separate from the assembly inputs.

## Close on the fluted cap

Generate a separate `EndCard` project for a 63-frame ending (2.625 seconds at 24 fps). This shot opens close on the stopper, then pulls back as a warm reflection crosses the enamel and the label comes into view. The SOLSTICE and NÉROLI lettering above the stopper uses the same meshes as the bottle. Edit the perfume in `brief.rg` to change both inscriptions.

```sh
p=benchmarks/presenter
node "$p/insert/create.mjs" neroli-close --end-card
node "$p/insert/check-card.mjs" neroli-close
node --expose-gc "$p/native-frames.mjs" neroli-close card-png --target EndCard --spatial 2
node --expose-gc "$p/native-frames.mjs" neroli-close card-png --target EndCard --spatial 2 --verify
node "$p/insert/check-card.mjs" neroli-close card-png
```

The first check verifies timing, silence, changing camera framing and an 8% margin around the title and stopper. The plaque intentionally enters from below and stays inside a 5.5% margin for the last 16 frames. The final check also decodes all 63 delivery PNGs and rejects transparency and repeated pixels. For a smaller preview, render into a separate folder with `--size 270x480`.

For a 15-second edit, use all 63 frames from picture 297, or use the last 46 from picture 314. Choose the [closing cut](../SEQUENCE.md#finish-on-the-product-while-the-presenter-speaks) against the actual narration. Each edit ends on picture 359. The card is silent so the closing words and captions can continue across the cut.
