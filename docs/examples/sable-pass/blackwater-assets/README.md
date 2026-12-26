# Blackwater spruce

The two glTF meshes are original procedural assets. Each tree has a tapered bark trunk, offset branches and crossed serrated needle sprigs. Vertex color supplies variation in bark and needles. The 25,462-triangle tree is used close to the road, and the 4,278-triangle tree is reused in distant placements. The meshes have no textures or third-party dependencies.

Run `python3 build-spruce.py` in this folder to regenerate both GLBs. The script uses fixed seeds and only the Python standard library. When the assets change, run `riffglass check BlackwaterPursuit` in the example folder to verify that the project resolves the new inputs.

## Glazed coupe

The close-camera variant uses a transparent shell, fitted pillars, cage and seats from [heritage-cabin.rg](../heritage-cabin.rg). Bake it before combining it with the forest. Keeping the mesh as an input lets the renderer load the detailed scene within the authoring evaluator's work budget. The original Sable and Heritage exports keep their original roofs and opaque glazing.

From the repository root, rebuild the imported mesh after an edit.

```sh
node bin/riffglass.mjs build glazedHeritageBody --project docs/examples/sable-pass
cp docs/examples/sable-pass/build/models/glazed-coupe.glb \
  docs/examples/sable-pass/blackwater-assets/glazed-coupe.glb
```
