# South Wind

[![Jade enamel fan on a porcelain turntable beside a small plant in afternoon light](south-wind.jpg)](https://raw.githubusercontent.com/vaishakh3/riffglass/main/docs/benchmarks/demos/breeze/Breeze.mp4)

[Watch the four-second loop](https://raw.githubusercontent.com/vaishakh3/riffglass/main/docs/benchmarks/demos/breeze/Breeze.mp4) · [Set and camera](main.rg) · [Ten controls](brief.rg) · [Verification](https://github.com/vaishakh3/riffglass/blob/main/docs/benchmarks/demos/breeze/verify.json)

The porcelain stand makes one turn. Four blades turn three times inside a fixed cage. Change the axle height and the camera follows. The still, the film and both reusable models share the same [Workshop](../../workshop.md) source.

## Try a different finish

For an installed package, start with the [archive instructions](../../install.md#try-a-glider-or-a-turntable). From a checkout with Node and the project dependencies, create a new directory and open [Studio](../../studio.md#describe-one-change).

```sh
node docs/examples/breeze/create.mjs showroom
node bin/riffglass.mjs studio --project showroom --allow-write
```

Select **Breeze** and open **Controls**. Try `Set Housing color to persimmon`. Review the new image, the exact color in `brief.rg` and the three exports that will change. **Fan** and **Still** follow **Breeze**. **Planter** keeps its own glaze. To change the glaze, try `Set pot color to jade`. Try `Set axle height to 285 mm` for a taller fan. Each request starts a separate review. To keep the original source, close the review without applying.

## Take the set apart

```sh
node bin/riffglass.mjs build Fan --project showroom --editable
node bin/riffglass.mjs build Planter --project showroom --editable
node bin/riffglass.mjs render Still --project showroom --frame 0 --size 1280x720
node bin/riffglass.mjs render Breeze --project showroom --glb --size 1280x720
```

The two static GLBs have 16,204 and 5,728 triangles. Select the fan motor or the pot by name. The animated GLB includes the room. Its motion test plays the simultaneous rotations in Three.js, checking all 97 keys (including the held endpoint), the 96 midpoints, and individual blades and guard at selected poses. The Node test substitutes blank textures to isolate geometry. glTF interpolates between keys, so intermediate poses can differ slightly from the source. For a closer track, add `--glb-subdivisions 4` to the last command. In [Three.js and Blender](https://github.com/vaishakh3/riffglass/tree/main/docs/release/agent-proof/glb-subframes), this brought the largest sampled rotor error from about 0.245 mm to 0.0154 mm or less, for 2.35% more bytes. Lighting and the final grade belong to the Riffglass scene.

## Repeat the turntable

At the default 45 rpm, the fan makes three complete turns in four seconds. The stand turns once. For continuous playback in a 3D viewer, export the loop and enable repeat in the player.

```sh
node bin/riffglass.mjs render Breeze --project showroom --glb --glb-loop --glb-subdivisions 4
node benchmarks/glb-loop.mjs 4
```

The [Three.js and Blender comparison](https://github.com/vaishakh3/riffglass/tree/main/docs/release/agent-proof/glb-loop) follows the tip of each blade at sixteenth-frame intervals and just before the animation repeats. At four subdivisions, the largest sampled error in the last frame fell from 29.57 mm with the final hold to 0.0152 mm with the loop. Closing the loop added 284 bytes and three scene evaluations. All 96 displayed poses stayed within 0.00009 mm of the authored motion.

Choose a whole number of turns. Run `node benchmarks/glb-loop.mjs 4 65` to see why. At 65 rpm the rotor makes 4⅓ turns and the closing blend moves a blade tip about 214 mm in 10.4 ms. The [loop option](../../formats.md#repeating-a-3d-shot) leaves the authored speed unchanged.

## Render and check the original

Use an unchanged showroom, a WebGL2 browser and FFmpeg with ffprobe. Replace the Chrome path with your local executable.

```sh
node bin/riffglass.mjs render Breeze --project showroom --renderer webgl \
  --size 1280x720 --temporal 4 --shutter 90 --chrome /path/to/chrome --json
node bin/riffglass.mjs verify-film build/breeze.1280x720.aa1.t4-s90.webgl.video.manifest.json \
  --project showroom --compare --json
```

[All 96 frames](https://github.com/vaishakh3/riffglass/blob/main/docs/benchmarks/demos/breeze/render.json) were rendered at 24 fps with four shutter samples per frame. The loop has a silent stereo track. Decoded H.264 compared with the PNG sequence at **0.995479 mean SSIM** and **47.84 dB PSNR**. Frame 94 was the lowest at 0.994679 SSIM. These numbers measure compression. The light, shadows and reflections are raster approximations.

The render took 22 minutes 6 seconds on a shared Linux CPU with Chrome 159 and Mesa llvmpipe, pinned to one logical core with `RIFFGLASS_GPU=mesa LP_NUM_THREADS=1`. Other backends can produce different pixels. See the [first offline editing trial](https://github.com/vaishakh3/riffglass/tree/main/docs/benchmarks/authoring/directions) for the requests this scene exposed.
