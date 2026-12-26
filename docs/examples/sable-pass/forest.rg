// A road cut through a spruce hollow. All placements use the same height field.
const zero = point3(0m, 0m, 0m)
const x = fieldInput("x")
const z = fieldInput("z")
const road = z.scale(1 / 87, 0.11).wave().scale(11.6, -5.8)
const edge = x.subtract(road).abs()
const shoulders = edge.smoothstep(3.65, 13.5)
const large = noiseField(x.scale(0.098), z.scale(0.13), 436)
const medium = noiseField(x.scale(0.31), z.scale(0.28), 717)
const small = noiseField(x.scale(0.95), z.scale(0.81), 289)
const profile = z.scale(1 / 131, 0.04).wave().scale(0.11, 0.21)
const bank = large.scale(0.19, 0.04).add(medium.scale(0.059)).multiply(shoulders)
const highSide = x.subtract(road).smoothstep(5, 20).multiply(large.scale(0.23, 0.13))
const grade = profile.add(bank).add(highSide).add(small.scale(0.0046))
const ground = grade.heightField(92m, 160m, 8m, 129, 225).at(0m, -2.18m, 0m)

fn roadX(z: Length) -> Length {
    return 5.8m * sin((z / 87m + 0.11) * 360deg)
}

pub fn roadAt(z: Length, offset: Length = 0m) -> Point3 {
    let x = roadX(z) + offset
    return point3(x, ground.heightAt(x, z), z)
}

fn terrainPaint() -> Surface {
    let damp = edge.smoothstep(3.02, 3.92).oneMinus()
    let aggregate = noiseField(x.scale(13), z.scale(13), 43)
    let flow = noiseField(x.scale(2.8), z.scale(0.42), 388)
    let rut = edge.subtract(fieldValue(1.13)).abs().smoothstep(0.035, 0.26).oneMinus()
    let pools = flow.scale(0.68).add(rut.scale(0.28)).multiply(damp)
    let grain = aggregate.scale(0.55).add(medium.scale(0.45))
    let gravel = colorField("#222625").mix(colorField("#605c51"), grain)
    let needles = colorField("#252d18").mix(colorField("#75705d"), grain)
    return surface(needles.mix(gravel, damp).mix(colorField("#172226"), pools.scale(0.65)))
        .withRoughness(pools.scale(-0.81, 0.89))
}

const paint = terrainPaint()
fn tile(i: Int) -> Node3D {
    let col = i % 4
    let row = round((i - col) / 4)
    let corner = ground.patch(col * 32, row * 32, 32, 32).material(0, 0.7).withSurface(paint)
    return object3d("ground-" + text(i), corner, zero)
}
const land = range(28).map(i => tile(i))

fn spruce(seed: Int, dark: String, green: String) -> Mesh {
    let bark = cylinder(0.15m, 6.5m, 7).at(0m, 3.25m, 0m).paint("#43362c")
    var branches = [bark, cone(0.63m, 3.88m, 8).at(0m, 6.22m, 0m).paint(green)]
    for i in range(10) {
        let angle = (i * 137.51deg) + seeded(seed, 3 * i) * 53deg
        let y = 0.98m + i * 0.53m
        let reach = (1.74m - 0.125m * i) * (0.8 + seeded(seed, 3 * i + 1) * 0.24)
        let leaf = cone(0.76m - i * 0.041m, reach * 1.57, 6)
            .scale(1.04, 1, 0.72).rotate(0deg, 0deg, 72deg).smooth(34deg)
            .at(-reach * 0.50, y, 0m).rotate(0deg, angle, 0deg)
        let fall = cone(1.38m - 0.097m * i, 2.23m - 0.086m * i, 8)
            .scale(1.03, 1, 0.88).rotate(0deg, angle, 0deg).smooth(39deg)
            .at(sin(angle) * 0.13m, y + 0.63m, cos(angle) * 0.16m)
        branches = branches.append(leaf.paint(dark)).append(fall.paint(green))
    }
    return merge(branches)
}

const spruceA = spruce(42, "#1b2b20", "#344736")
const spruceB = spruce(137, "#253627", "#425441")
const spruceC = spruce(61, "#202c29", "#3a4e48")
const boulder = sphere(0.75m, 8, 4).scale(1.48, 0.64, 1)
    .paint("#5c615a").material(0.03, 0.84)
    .withSurface(surface(colorField("#353f41").mix(colorField("#717368"), noiseField(x.scale(3.2), z.scale(4.1), 239))))

fn cedar(i: Int) -> Node3D {
    let side = (i % 2) * 2 - 1
    let row = i % 5
    let z = -76m + 149m * seeded(6102, i)
    let cross = side * (5.25m + 5.8m * row + 5.6m * seeded(571, i))
    let at = roadAt(z, cross)
    var mesh = spruceA
    if i % 3 == 1 { mesh = spruceB }
    if i % 3 == 2 { mesh = spruceC }
    return object3d("spruce-" + text(i), mesh, at, yaw = 360deg * seeded(74, i), scale = 0.49 + 1.10 * seeded(3301, i))
}

fn talus(i: Int) -> Node3D {
    let side = (i % 2) * 2 - 1
    let z = -71m + 145m * seeded(612, i)
    let at = roadAt(z, side * (4.12m + 7.9m * seeded(163, i)))
    return object3d("shale-" + text(i), boulder, at, yaw = 360deg * seeded(490, i), scale = 0.18 + 1.42 * seeded(306, i))
}

const forest = range(233).map(i => cedar(i)).concat(range(59).map(i => talus(i)))

fn reed() -> Mesh {
    var leaves: List<Mesh> = []
    for i in range(11) {
        let h = 0.18m + seeded(18, i) * 0.43m
        let bend = 0.05m + seeded(21, i) * 0.18m
        let blade = extrude([point2(-0.02m, 0m), point2(0.024m, 0m),
            point2(bend * 0.73, h * 0.67), point2(bend, h)], 0.003m)
            .rotate(0deg, 137.5deg * i, 0deg).at(0.07m * sin(i * 97deg), 0m, 0.065m * cos(i * 177deg))
        var color = "#777d4d"
        if i % 3 == 0 { color = "#414c30" }
        if i % 3 == 1 { color = "#606844" }
        leaves = leaves.append(blade.paint(color))
    }
    return merge(leaves).castsShadow(false)
}
const reedClump = reed()
fn rush(i: Int) -> Node3D {
    let side = (i % 2) * 2 - 1
    let nearLane = side * (3.25m + 4.08m * seeded(872, i))
    return object3d("rush-" + text(i), reedClump,
        roadAt(-69m + 138m * seeded(944, i), nearLane),
        yaw = 360deg * seeded(727, i), scale = 0.66 + seeded(712, i) * 0.87)
}
const rushes = range(237).map(i => rush(i))

fn marker() -> Mesh {
    return merge([
        box(0.12m, 0.89m, 0.12m).at(0m, 0.37m, 0m).paint("#969c8b"),
        box(0.13m, 0.23m, 0.13m).at(0m, 0.68m, 0m).paint("#293839"),
        box(0.134m, 0.085m, 0.134m).at(0m, 0.70m, 0m).paint("#cf7e3d").material(0.1, 0.31, "#a64010", 0.18)
    ])
}
const post = marker()
const posts = range(25).map(i => object3d("post-" + text(i), post, roadAt(70m - 5.7m * i, -(4m + 0.17m * seeded(44, i)))))

pub fn passPuddle() -> Node3D {
    let at = roadAt(-12.5m, 0.98m)
    let rim = disk(0.83m, 22).scale(0.78, 1, 1.54)
        .warped(0.34m, noiseField(x.scale(4), z.scale(4), 98).scale(2, -1),
            fieldValue(0), noiseField(x.scale(3), z.scale(3), 88).scale(2, -1))
    let puddle = rim.paint("#232b2e").material(0.12, 0.105).reflecting(1.2px).castsShadow(false)
    let normal = ground.surfaceAt(at.x, at.z)
    return object3d("puddle", puddle, at.add(point3(0m, 0.027m, 0m)),
        pitch = atan2(normal.normalZ, normal.normalY), roll = -atan2(normal.normalX, normal.normalY))
}

fn cloudbank() -> Surface {
    let azimuth = fieldInput("u")
    let latitude = fieldInput("v").scale(-1, 0.5)
    let cloud = noiseField(azimuth.scale(23), latitude.scale(46), 942)
    let haze = latitude.smoothstep(0, 0.135)
    let upper = colorField("#f3c39f").mix(colorField("#8bafb9"), haze)
        .mix(colorField("#516777"), latitude.smoothstep(0.07, 0.31))
    let lower = colorField("#645f5a").mix(upper, latitude.smoothstep(-0.12, -0.02))
    let veil = cloud.smoothstep(0.28, 0.75).multiply(latitude.smoothstep(0.05, 0.23)).scale(0.44)
    let glow = azimuth.scale(1, -0.81).hypot(latitude.scale(1, -0.021)).smoothstep(0.015, 0.15).oneMinus()
    return surface(lower.mix(colorField("#dde2c5"), veil).mix(colorField("#ffdc9f"), glow))
}
input passSky: Texture = bakeSurface(cloudbank(), 512)

pub fn passScene(nodes: List<Node3D>, view: View3D) -> Scene3D {
    return scene3d(nodes.concat(land), view, "#a1ad9f")
        .withInstances(forest.concat(posts).concat(rushes))
        .lit(point3(-0.7m, 0.43m, -1m), "#ffe6c1", 2.75, "#aecbdc", 0.47)
        .withGround("#62554a").withSkyImage(passSky, 0.80, true, shownAt = 1.4)
        .withShadows(0.91).withShadowMaps(1024, 2)
        .withHaze("#adbcad", 0.018, "srgb").withBloom(0.12, 1.03)
        .withMist(44m, "#dfe7cb", 0.58, 12, 0.48m, 4.4m)
        .graded(0.94, "aces")
}
