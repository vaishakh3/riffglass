use "solstice.rg"
use "brief.rg"
use "bottle.rg"

const center = point3(0m, 0.97m, 0m)
const horizon = point3(-0.099m, 1.093m, -1.71m)
input marble: Texture = noise(256, 8, 88, "#080a0b", "#3c2d24", 5, true)
input collection: Mesh = textMesh("L E S    H E U R E S", 0.072m, 0.002m, tracking = 0.005m)

asset Brass(part: Mesh) -> Mesh {
    return part.paint("#e9b66a").material(0.89, 0.28).brushed(0.58)
}

asset Dais() -> Mesh {
    let stone = revolve([
        point2(0m, -0.24m), point2(1.223m, -0.24m), point2(1.24m, -0.197m),
        point2(1.24m, -0.167m), point2(1.14m, -0.145m), point2(1.14m, -0.018m),
        point2(1.106m, 0m), point2(0m, 0m)
    ], 96).smooth().material(0.22, 0.28).withTexture(marble)
    let trim = Brass(merge([
        cylinder(1.142m, 0.009m, 96).smooth().at(0m, -0.049m, 0m),
        cylinder(1.142m, 0.004m, 96).smooth().at(0m, -0.067m, 0m),
        cylinder(1.24m, 0.014m, 96).smooth().at(0m, -0.19m, 0m)
    ]))
    return merge([stone, trim])
}

asset Sky() -> Mesh {
    let x = fieldInput("x").scale(0.22, 0.12)
    let y = fieldInput("z").scale(0.32)
    let halo = x.abs().power(2).add(y.abs().power(2)).smoothstep(0.08, 1.72)
    let sunset = colorField(wall).mix(colorField("#0b080c"), halo)
    let offset = fieldInput("x").scale(0.18)
    let pleat = offset.scale(12).wave().power(2).multiply(offset.abs().smoothstep(0.44, 0.87))
    let cloth = sunset.multiply(pleat.scale(-0.58, 1))
    return sheet(16m, 11m, 224, 16).vertexColors(cloth).rotate(90deg, 0deg, 0deg)
}

asset Orbit() -> Mesh {
    var etch = [
        disk(1.54m, 128, 1.518m),
        disk(1.604m, 128, 1.594m),
        disk(1.89m, 128, 1.879m)
    ]
    for i in range(72) {
        var length = 0.084m
        if i % 6 == 0 { length = 0.183m }
        let index = box(0.013m, 0.005m, length).at(0m, 0m, -1.694m)
        etch = etch.append(index.rotate(0deg, i * 5deg, 0deg))
    }
    let dial = merge(etch).paint("#d6a667").material(0.68, 0.38, rim, 0.21)
    let bead = Brass(sphere(0.069m, 24).smooth()).at(-1.89m, 0m, 0m)
    return merge([dial, bead]).rotate(90deg, 0deg, 0deg)
}

// Bake a guilloché pattern into the luminous disk so it travels with the set.
const dx = fieldInput("u").scale(2, -1)
const dy = fieldInput("v").scale(-2, 1)
const depth = dx.hypot(dy)
const rays = dy.atan2(dx).scale(7.63944).add(depth.scale(0.616)).wave().power(2)
const etch = rays.multiply(depth.smoothstep(0.36, 1)).scale(-0.17, 1)
const gold = colorField("#ff5824").mix(colorField("#fffdf6"), dy.smoothstep(-0.91, 0.85))
input dialFace: Texture = bakeSurface(surface(gold.multiply(etch)), 256)

asset Sun() -> Mesh {
    let light = disk(1.49m, 128).paint("#201319").material(0, 0.74, rim, 1.63)
    if dusk {
        let moon = disk(1.468m, 128).at(0.089m, 0.01m, -0.056m).paint(wall).material(0.7, 0.38)
        return merge([light, moon]).rotate(90deg, 0deg, 0deg)
    }
    return light.withGlowMap(dialFace).smoothTextures().rotate(90deg, 0deg, 0deg)
}

asset Accent() -> Mesh {
    if dusk {
        return Brass(merge([
            sphere(0.134m, 36).smooth().at(-0.855m, 0.134m, 0.387m),
            sphere(0.057m, 24).smooth().at(-0.706m, 0.057m, 0.56m),
            sphere(0.073m, 28).smooth().at(0.826m, 0.073m, 0.343m)
        ]))
    }
    let bud = Blossom()
    return merge([
        bud.rotate(51deg, 18deg, -7deg).at(0.74m, 0.127m, 0.472m),
        bud.scale(0.69, 0.69, 0.69).rotate(26deg, 0deg, 14deg).at(0.535m, 0.064m, 0.639m),
        bud.scale(0.79, 0.79, 0.79).rotate(33deg, 23deg, 12deg).at(-0.729m, 0.081m, 0.392m)
    ])
}

asset Signature() -> Mesh {
    let bars = merge([
        box(0.38m, 0.009m, 0.002m).at(-0.244m, -0.237m, 0m),
        box(0.38m, 0.009m, 0.002m).at(0.244m, -0.237m, 0m),
        cylinder(0.019m, 0.003m, 24).rotate(90deg, 0deg, 0deg).at(0m, -0.237m, 0m),
        collection.at(0m, 0.263m, 0m)
    ]).paint("#000000").material(0, 1, "#ffcc89", 1.38)
    let script = inscription.fitSize(1.627m, "width").paint("#000000").material(0, 1, "#fff4db", 2.31)
    return merge([bars, script]).castsShadow(false)
}

fn top() -> Point3 {
    if aspect < 1.55 { return point3(0m, 2.838m, 0.15m) }
    return point3(2.31m, 1.016m, 0.078m)
}

fn aim() -> Point3 {
    if aspect < 1.55 { return point3(0m, 1.441m, 0.05m) }
    return point3(1.039m, 0.925m, 0.083m)
}

fn gate() -> Angle {
    if aspect < 0.85 { return 45deg }
    if aspect < 1.55 { return 40.8deg }
    return 30deg * 1.777778 / aspect
}

const title = top()
const target = aim()
pub const finalView = perspective(point3(0.072m, 1.17m, 5.49m), target, gate())
pub const reveal = perspective(point3(0.608m, 1.484m, 5.17m), target, gate() + 2deg)
const floor = sheet(16m, 12m, 1, 1).paint("#3a2b24").material(0.68, 0.35).reflecting(4px)
const dialScale = 0.885
const base = point3(0m, 0m, 0m)
pub const set = scene3d([
    object3d("flacon", Flacon.at(0m, -0.507m, 0m), point3(0m, 0.507m, 0m)),
    object3d("pedestal", Dais(), base),
    object3d("accents", Accent(), base),
    object3d("floor", floor, point3(0m, -0.24m, 0m)),
    object3d("sky", Sky(), point3(0m, 1.18m, -2.83m)),
    object3d("sun", Sun(), point3(-0.099m, 1.093m, -1.73m), scale = dialScale),
    object3d("dial", Orbit(), horizon).motion([
        poseKey(0s, horizon, scale = dialScale, roll = -46deg), poseKey(runtime, horizon, scale = dialScale, roll = -16deg)
    ]),
    object3d("signature", Signature(), title)
], finalView, "#100a11")
    .lit(point3(-2.1m, 3.9m, 1.28m), "#ffdcc0", 1.64, "#d7d7ff", 0.21)
    .withGround("#b79372")
    .withPanel(point3(-1.94m, 1.3m, -1.23m), center, 1.84m, 3.26m, rim, 9)
    .withPanel(point3(2.14m, 1.6m, 1.48m), center, 0.75m, 2.79m, "#a5eeff", 3.17)
    .withPanel(point3(0.12m, 3.69m, 0.13m), center, 1.66m, 0.72m, "#ffe6bf", 2.51)
    .withShadowSphere("flacon", 0.504m, 0.94)
    .withBloom(0.26, 1.12)
    .graded(0.9, "aces")
