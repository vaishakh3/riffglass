# Wink with a ninth facial target

Mira closes her left eye, her right eye and then both. [The shot](main.rg) is a
two-second close-up at 24 fps. The [generator](build.py) uses the local
[CC0 head and expression archive](../source/) and procedural eye surfaces.
It splits the stock blink into two independent controls before building
the UV seams. The two full closures together must reproduce every vertex
of the original blink.

```riffglass
input face: Mesh = meshFile("face.glb", shapes = ["blinkLeft", "blinkRight"])
```

[Named selection](../../../docs/formats.md#select-morph-targets) keeps the face's
ninth and eighth targets in that order, using **two of eight** runtime channels.
The source GLB still contains the seven other face controls. Names on the
socket, globe, reflection and eyelash meshes select their matching targets
even though their local slot numbers differ. In the script, use the imported
lowercase names `blinkleft` and `blinkright` for `.shaping()`.

From the repository root use Node 22+ with lockfile dependencies and Python
3.10+ with NumPy, SciPy and Pillow. Choose new output folders.

```sh
p=benchmarks/presenter/wink
python3 -B "$p/build.py" ../wink
node bin/riffglass.mjs check Wink --project ../wink --json
node "$p/check.mjs" ../wink ../wink-stills
```

In `meshImports`, the first mesh has `sourceCount: 9` and keeps zero-based
slots 8 and 7. [The pixel test](check.mjs) samples the software renderer at
320 × 180 with two spatial samples per axis. It seeks from frame 0 to 39, 9,
24, 7 and back to 0. A pixel counts when at least one RGB channel differs
from the resting frame by 16 or more out of 255.

| Frame | Action | Screen left | Screen right |
| ---: | --- | ---: | ---: |
| 7 | Partial left wink | 0 | 626 |
| 9 | Left wink | 0 | 1,781 |
| 24 | Right wink | 1,766 | 0 |
| 39 | Blink | 1,766 | 1,781 |

The counts above came from one Linux CPU run. The tests allow count
variation. The bilateral frame matched each half of the individual winks
and frame 0 replayed byte for byte. Inspect the five PNGs to see the
remaining lash aliasing. The crop tests expression routing. It omits
hair, voice and the moving body.

For the full shot with FFmpeg installed, run
`node bin/riffglass.mjs render Wink --project ../wink --size 640x360 --spatial 2`.
