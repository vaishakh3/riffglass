// A winding valley in a 48 m x 64 m field. Camera distance selects
// the interior detail of each tile. Their outer edges never change.
const u = fieldInput("u")
const v = fieldInput("v")
const ridge = noiseField(u.scale(6.7), v.scale(6.9), 316).scale(2, -1).abs()
const rock = noiseField(u.scale(19), v.scale(24), 243).scale(0.12, -0.06)
const brook = v.scale(1.1, -0.1).wave().scale(0.39, 0.31)
const sides = u.subtract(brook).abs().smoothstep(0.02, 0.28)
const cliffs = ridge.scale(-0.62, 0.77).add(rock.scale(2.1))
const exitBank = v.scale(-1, 0.12).smoothstep(0, 0.12)
const y = sides.mix(fieldValue(1), exitBank).multiply(cliffs).add(v.scale(0.09))
const land = y.heightField(48m, 64m, 11m, 129, 129)
const grit = noiseField(u.scale(105), v.scale(136), 918)
const streak = y.add(rock).scale(11).add(v.scale(2)).add(grit.scale(0.11)).wave()
const strata = streak.multiply(grit).scale(0.52).add(y.scale(0.72))
const cold = colorField("#58302d").mix(colorField("#efbd73"), y.smoothstep(0.03, 0.15))
const sandstone = colorField("#934137").mix(colorField("#ffd994"), strata)
const mineral = cold.mix(sandstone, y.smoothstep(0.12, 0.21))
const tint = mineral.mix(colorField("#ffe4bd"), y.add(rock).smoothstep(0.58, 0.79))
input grain: Texture = relief(noise(256, 4, 117, "#000000", "#ffffff", 6, true), 14)
input map: Texture = bakeSurface(surface(tint), 512)

fn block(column: Int, row: Int, stride: Int, pivot: Point3) -> Mesh {
    return land.patch(column, row, 32, 32, stride)
        .withTexture(map).withNormalMap(grain, 0.54, 14).smoothTextures().at(-pivot.x, -pivot.y, -pivot.z)
}

fn reliefBlocks() -> List<Node3D> {
    var tiles: List<Node3D> = []
    for j in range(4) {
        for i in range(4) {
            let x = i * 12m - 18m
            let z = j * 16m - 24m
            let pivot = land.surfaceAt(x, z).at
            let near = block(i * 32, j * 32, 1, pivot)
            let middle = block(i * 32, j * 32, 2, pivot)
            let far = block(i * 32, j * 32, 4, pivot)
            let piece = object3d("patch" + text(i + 4 * j), near, pivot)
                .withDetail(26m, middle).withDetail(45m, far)
            tiles = tiles.append(piece)
        }
    }
    return tiles
}

const begin = perspective(point3(-4m, 10m, 27m), point3(-7m, 3m, 8m), 52deg)
const bend = perspective(point3(-4.5m, 8m, 10m), point3(5m, 2m, -4m), 52deg)
const delta = perspective(point3(6m, 6.5m, -4m), point3(8m, 2.4m, -19m), 49deg)
const river = sheet(48m, 64m, 1, 1).paint("#329fac").material(0.14, 0)
    .withNormalMap(grain, 0.18, 11).smoothTextures()
const lake = object3d("lagoon", river, point3(0m, 1.06m, 0m))
const valley = scene3d(reliefBlocks().append(lake), begin, "#ffdab6")
    .lit(point3(-4m, 4.7m, -1m), "#ffd4a4", 1.9, "#b4d9ff", 0.72)
    .withShadows(0.85).withHaze("#f5d4c5", 0.019).graded(0.81, "aces")

video Switchback {
    sequence [
        sceneShot(valley, 5s).withViews([
            viewKey(0s, begin), viewKey(2.5s, bend), viewKey(5s, delta)
        ], "curved")
    ]
}
export Switchback to "switchback.mp4" at 24fps
