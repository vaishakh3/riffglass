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

## Blackwater RS

The RS keeps the chassis origin and wheelbase of the glazed coupe. [The body generator](build-stage-car.py) removes the old outer cage and flat roof. [The upper body](greenhouse.py) follows cubic Hermite curves from the windshield through the roof crown to the rear deck. The painted panels wrap around openings for inset glass, seals and pillars. The safety cage sits behind the glazing. The [front end](nose.py), [rear quarters](finish.py), [rear wing](aero.py) and [driver](pilot.py) share the same coordinate system. The [wheel generator](build-wheel.py) builds a double-sided alloy rim with a drilled rotor, sidewalls and individual tread blocks.

The Vector 04 car uses one [1024 × 616 atlas](vinyl.png) embedded in the body GLB. [Wrap](wrap.py) assigns separate UV islands to the left and right sides, bonnet, roof, rear panel, chin and sun strip. Normals cross texture seams. The stage kit adds paired dive planes, recessed catches, a front splitter, folded tow strap and aerial. White magnesium wheels have machined lips, a drilled rotor, tread blocks and raised sidewall lettering.

To edit the artwork, install Pillow and run `python3 -B docs/examples/sable-pass/blackwater-assets/vinyl.py` from the repository root. The generator uses the bundled Noto Sans font. Skip this step when using the supplied PNG.

Run the generators from the repository root. The four geometry outputs use only the Python standard library. The gravel step uses the project image encoder and requires FFmpeg and FFprobe. All outputs needed for the film ship with the example.

```sh
python3 -B docs/examples/sable-pass/blackwater-assets/build-stage-car.py
python3 -B docs/examples/sable-pass/blackwater-assets/build-wheel.py
python3 -B docs/examples/sable-pass/blackwater-assets/build-fir.py
node docs/examples/sable-pass/blackwater-assets/build-gravel.mjs
node bin/riffglass.mjs check BlackwaterRS --project docs/examples/sable-pass
node bin/riffglass.mjs build BlackwaterCoupe --project docs/examples/sable-pass
```

The close and distant fir meshes share one trunk profile and ground anchor. Their triangle counts are 25,484 and 4,176. The body uses 56,403 triangles. Each 335 mm radius wheel uses 23,820 triangles. The assembled rest pose exports with 151,683 triangles. The film animates separate wheel meshes and solves their mounts against the course every 30 ms.

The [gravel generator](build-gravel.mjs) wraps a 3.2 m patch across both axes before differentiating the height profile. Three 512 × 512 PNGs in the example's `build/gravel` directory feed the ingest step. It prints the content-addressed paths. After intentional map changes update the three inputs in [blackwater.rg](../blackwater.rg) and the package path list.

After editing the trees, light or road, refresh the indirect light probe with `node docs/examples/sable-pass/blackwater-assets/build-canopy.mjs`. Set `RIFFGLASS_CHROME` if needed. The script captures an empty bend in six directions at three exposures and writes a 1024 × 512 RGBE sky. Chrome and GPU differences may change regenerated probe pixels. The checked-in probe provides a common starting point.
