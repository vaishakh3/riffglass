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
