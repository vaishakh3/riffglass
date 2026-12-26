# Blackwater spruce

The two glTF meshes are original procedural assets. Each tree has a tapered bark trunk, offset branches and crossed serrated needle sprigs. Vertex color supplies variation in bark and needles. The 25,462-triangle tree is used close to the road, and the 4,278-triangle tree is reused in distant placements. The meshes have no textures or third-party dependencies.

Run `python3 build-spruce.py` in this folder to regenerate both GLBs. The script uses fixed seeds and only the Python standard library. When the assets change, run `riffglass check BlackwaterPursuit` in the example folder to verify that the project resolves the new inputs.
