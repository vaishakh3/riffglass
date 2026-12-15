# Riffglass 0.1 in one scene

Write UTF-8 `.rg`. Use double quotes, `//` comments, `const` at module scope, `let` or mutable `var` inside blocks. Values have units even at zero. `2` is Int, `0.5` Float, `1m` Length, `90deg` Angle, `2s` or `50ms` Time, `30fps` Fps, `12px` Pixels. Coordinates are right-handed with Y up. Put positional arguments before `name = value`.

```riffglass
fn enamel(part: Mesh) -> Mesh {
    return part.paint("#12afbf").material(0.3, 0.28)
}
asset Paddle(span: Length = 1.5m) -> Mesh {
    return merge([
        enamel(roundedBox(span, 0.4m, 0.18m, 0.08m)),
        sphere(0.24m).at(0.5m, 0m, 0m).paint("#ff9a39")
    ])
}
const Rotor = Paddle()
export Rotor to "models/rotor.glb"

const hub = point3(0m, 0m, 0m)
const blade = object3d("blade", Rotor, hub).motion([
    poseKey(0s, hub), poseKey(3s, hub, yaw = 360deg)
], rotation = "unwrapped")
const lens = perspective(point3(0m, 0.8m, 3m), hub, 32deg)
const studio = scene3d([blade], lens, "#18162b").lit(point3(1m, 2m, 2m))
video Spin { sequence [sceneShot(studio, 3s)] }
export Spin to "films/spin.mp4" at 24fps
```

- For a fitted, lit spin around Y, replace everything from `const hub` through the `video` line with `video Spin { sequence [Rotor.turntable(3s)] }`. Use `Rotor.orbit(3s)` for a moving camera and fixed model. Both default to ID `"product"` and 16:9.
- Use `use "parts.rg"` to bring in `pub` declarations. Use `input` for imported media. Give every object a unique ID. `object3d` and `poseKey` require a Point3 position. The default shortest turn from 0° to 360° stands still. Use `rotation = "unwrapped"` for full turns.
- A video sequences Clips. Append more `sceneShot` calls for cuts. Export the name, without parentheses. `riffglass check Spin` evaluates the target. `riffglass build Rotor` and `riffglass render Spin --size 320x180` write under `build/`.
- Ask `riffglass reference geometry`, `arguments` (declarations and calls), `video` (a complete scene and cut), `arrays`, `placement` (feet and opposite faces), `materials`, `motion`, `camera`, `lights`, `film`, `audio`, `games`, `brief` (English parts list), `layoutModel` (named supports), `plan` (JSON to source), `recipes` (editable props) or an exact name such as `Mesh.paint`. MCP accepts `riffglass_reference` with `compact: true` and optional `query`. See [language](language.md) and [scenes](scenes.md) for detail.
