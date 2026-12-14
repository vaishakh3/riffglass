# Sidereal

![Gold crescent and stars in the dial, a light moving across the blue crown, and the full watch against a dark sweep](media/sidereal.jpg)

[Open the complete Riffglass source](examples/sidereal.rg) · [Lens controls](render-quality.md) · [Mix and stems](audio-mix.md)

In this eight-second film the second hand advances eight times a second. Cut away to the crown and the mechanism keeps running. The tick you hear and the motion you see come from the same 125 ms clock.

## Make a still or take the model

Start in the repository with dependencies installed. The watch, lettering, textures, lights and sound come from the source file.

```sh
node bin/riffglass.mjs init sidereal --template stage
cp docs/examples/sidereal.rg sidereal/main.rg
node bin/riffglass.mjs build Watch --project sidereal
node bin/riffglass.mjs render Sidereal --project sidereal --frame 157 --preset proxy
```

`sidereal/build/watch.glb` is the static watch, with 96,608 triangles and 19 materials. The case has a one-metre radius so you can edit the tiny details at studio scale. To use a 42 mm case in a game, scale the model by 0.021. The camera, moving hands and reflections from studio lights belong to the film.

## Cut the dial

Two families of waves wind in opposite directions around the face. Taking the lower value makes tiny lozenges. Increase `48` in both lines for finer engraving. The field colors the enamel and a 512-pixel bake supplies relief for the normal map.

```riffglass excerpt=examples/sidereal.rg
const azimuth = y.atan2(x).scale(0.1591549431)
const curl = r.scale(9.5).add(azimuth.scale(12).wave().scale(0.4))
const left = azimuth.scale(48).add(curl).wave()
const right = azimuth.scale(-48).add(curl).wave()
const cut = left.min(right).scale(0.88, 0.12)
```

## Direct the reflections

| Frames at 24 fps | Shot | What to change |
| --- | --- | --- |
| 0–47 | Moon | Change `moon` and `star` to move the focus plane across the dial. |
| 48–83 | Crown | Move the two `panelKey` positions in `jewel`. Watch the reflection slide across the cabochon. |
| 84–191 | Sidereal | Change the roll of `finish` to set the angle of the final silhouette. |

Three rectangular lights stay on the set. A fourth moves on a track local to each shot. A strip light reveals the curves of the metal as it passes. Each shot trims the same long clip, preserving the angles of all three hands through both cuts.

In `escapement` the second hand advances 0.75° in 38 ms, then rests for 87 ms. In `music` alternating resonators share the same step. Listen to the `movement` stem to hear the mechanism in isolation.

```sh
node bin/riffglass.mjs render Sidereal --project sidereal --audio-only --stems --loudness=-16
```

## Render the film

Use Chrome or Chromium with WebGL 2 and FFmpeg. Pass `--chrome /path/to/chrome` if needed. Run the estimate first, then remove `--check --json` to render.

```sh
node bin/riffglass.mjs render Sidereal --project sidereal --preset 1080p --renderer webgl --temporal 2 --shutter 124 --stems --loudness=-16 --check --json
```

The first two shots use a seven-bladed iris. With `sampling = "joint"`, two exposure times share eight aperture views per frame. That gives 672 lens views across 84 frames. The default `"perPose"` would take 1,344. The final 108 frames use a pinhole camera with two shutter samples each. The master totals 1,841,356,800 raster pixels before shadow maps, depth probes, bloom or MSAA. For a quick iteration on the reflections, add `--frame 62` and change `1080p` to `proxy`.
