// Branches and canopy in the path of the setting sun.
const chalk = "#192c31"
const alder = loft([
    section(-1.68m, 0.33m, 0.27m),
    section(-0.65m, 0.16m, 0.16m, 0.03m, 0.04m),
    section(0.21m, 0.11m, 0.13m, -0.04m, 0.07m),
    section(1.61m, 0.10m, 0.082m, 0.05m, 0.11m),
    section(2m, 0.061m, 0.053m, 0.08m, 0.13m)
], 8, 2).rotate(-90deg, 0deg, 0deg).paint(chalk)
const roof = sphere(0.48m, 8).scale(1, 0.21, 0.84).paint("#1d3e36")
const log = curve3d([
    point3(-2m, -0.78m, 0m), point3(-0.58m, -0.6m, 0m),
    point3(0.18m, -0.54m, 0.17m), point3(1.04m, -0.08m, -0.04m),
    point3(2.1m, 0.5m, 0.08m)
]).tube(0.071m, sides = 7, steps = 6, taper = 0.45).paint("#2f3129")
fn stand() -> List<Node3D> {
    var out = [object3d("wood", log, point3(0m, 0m, 0.8m))]
    for i in range(68) {
        let x = (seeded(41, i) - 0.5) * 4.9m
        let z = 0.58m + seeded(417, i) * 2.9m
        let size = 0.38 + 1.04 * seeded(207, i)
        out = out.append(object3d("trunk" + text(i), alder,
            point3(x, -0.08m, z), scale = size, yaw = seeded(24, i) * 360deg,
            roll = (seeded(122, i) - 0.5) * 25deg))
    }
    for i in range(46) {
        let x = (seeded(90, i) - 0.5) * 4.26m
        let z = 0.39m + seeded(121, i) * 3.3m
        out = out.append(object3d("crown" + text(i), roof,
            point3(x, 0.51m + 0.35m * seeded(73, i), z),
            yaw = seeded(97, i) * 90deg, roll = 21deg * seeded(103, i),
            scale = 0.47 + 0.66 * seeded(815, i)))
    }
    return out
}

// Broad pinnae spring from an arched rachis, curling towards the tip.
fn fern() -> Mesh {
    let spine = curve3d([
        point3(0m, 0m, 0m), point3(-0.09m, 0.85m, 0.08m),
        point3(-0.17m, 1.3m, 0.41m), point3(-0.14m, 1.54m, 1.05m),
        point3(0m, 1.41m, 1.7m)
    ])
    let ink = colorField("#033035")
        .mix(colorField("#49c18b"), fieldInput("v").smoothstep(0.03, 0.9))
        .mix(colorField("#c5e575"), fieldInput("v").smoothstep(0.72, 1).scale(0.55))
    let blade = loft([
        section(0m, 0.038m, 0.023m), section(0.12m, 0.16m, 0.045m, 0.025m, 0.042m),
        section(0.38m, 0.225m, 0.029m, -0.01m, 0.11m),
        section(0.68m, 0.158m, 0.019m, 0.046m, 0.14m),
        section(0.95m, 0.012m, 0.005m, 0.091m, 0.102m)
    ], 5).smooth(68deg).vertexColors(ink)
    var all = [spine.tube(0.031m, 6, 6, 0.23).paint("#214a38")]
    for i in range(17) {
        let t = (i + 5) / 22.0
        let root = spine.pointAt(t)
        let h = 0.067 + 0.54 * sin((1.0 - t) * 179deg)
        for s in range(2) {
            let side = s * 2 - 1
            let turn = side * (74deg - t * 43deg)
            let piece = blade.scale(0.75 * h, h, h)
                .rotate(0deg, turn, side * (12deg - t * 32deg))
                .rotate(-78deg + t * 95deg, 0deg, 0deg)
                .at(root.x, root.y, root.z)
            all = all.append(piece)
        }
    }
    return merge(all).scale(0.078, 0.078, 0.078)
}
pub input Frond: Mesh = fern()

const warmth = sphere(0.0025m, 6).paint("#ffc565").material(emissive = "#ff9022", emissiveStrength = 4.1).castsShadow(false)

// A pair of recurved forest lilies. Local +Z looks out of the flower.
fn blush() -> Surface {
    let u = fieldInput("u")
    let v = fieldInput("v")
    // Project both faces back to the width of the blade so the veins
    // meet at the rim and along the texture seam below the midrib.
    let x = u.wave().scale(2, -1)
    let grain = noiseField(x.scale(54), v.scale(290), 100)
    let wind = noiseField(x.scale(5), v.scale(16), 37)
    let ribs = x.scale(8).add(v.scale(-2.9)).add(wind.scale(0.28)).wave()
    let vein = ribs.smoothstep(0.74, 0.98).scale(0.15)
    let freckle = noiseField(x.scale(7), v.scale(47), 42)
        .smoothstep(0.71, 0.82).multiply(v.smoothstep(0.17, 0.34))
        .multiply(v.smoothstep(0.48, 0.7).oneMinus())
    let edge = x.abs().smoothstep(0.91, 1).scale(0.48)
    let base = colorField("#79081e")
        .mix(colorField("#f51425"), v.smoothstep(0.14, 0.46))
        .mix(colorField("#fc330d"), v.smoothstep(0.34, 0.89))
        .mix(colorField("#ffad3a"), wind.scale(0.12))
        .mix(colorField("#ffbc88"), vein.add(edge))
        .mix(colorField("#ffb440"), x.abs().smoothstep(0.016, 0.092).oneMinus().scale(0.39))
        .mix(colorField("#ffe590"), v.smoothstep(0.79, 0.98))
        .mix(colorField("#65092b"), freckle)
        .mix(colorField("#8e0e22"), grain.scale(0.13))
    return surface(base)
}
input petals: Texture = bakeSurface(blush(), 256)
input pollen: Texture = noise(128, 32, 43, "#e1550a", "#fff091", 2, true)
fn lily() -> Mesh {
    let petal = loft([
        section(0m, 0.19m, 0.055m),
        section(0.11m, 0.26m, 0.082m, 0m, -0.26m),
        section(0.39m, 0.385m, 0.069m, -0.019m, -0.47m),
        section(0.71m, 0.338m, 0.046m, 0.026m, -0.54m),
        section(0.97m, 0.18m, 0.031m, 0.034m, -0.41m),
        section(1.15m, 0.009m, 0.01m, 0.086m, -0.16m)
    ], 16, 5).smooth(83deg).withTexture(petals).smoothTextures(1, "linear").material(0, 0.41).rotate(-90deg, 0deg, 0deg)
    let filament = curve3d([point3(0m, 0m, 0.05m), point3(0m, 0.06m, 0.4m),
        point3(0.02m, 0.12m, 0.78m), point3(0.02m, 0.37m, 0.98m)])
        .tube(0.021m, 8, 5, 0.57).smooth(62deg).paint("#ffc444").material(0, 0.43, "#fa890e", 0.23)
    let tip = sphere(0.064m, 18).smooth().scale(1.86, 0.7, 0.93)
        .withTexture(pollen).smoothTextures(1, "linear")
        .material(0.07, 0.46, "#ff8a10", 0.37).at(0.02m, 0.37m, 0.98m)
    let dew = sphere(0.047m, 22).smooth().scale(1, 1.17, 0.84)
        .material(0, 0.07).glass(0.002m, 1.333, "#e1f5ff", 0.004m).castsShadow(false)
    var parts = [sphere(0.162m, 14).smooth().paint("#842039").at(0m, 0m, 0.13m)]
    for i in range(6) {
        let az = 60deg * i
        let reach = 0.78 + 0.19 * seeded(151, i)
        let blade = petal.scale(1, reach, reach).rotate(0deg, -6deg, az)
        let stamen = merge([filament, tip]).scale(1, 1, 0.72 + 0.28 * seeded(35, i))
            .rotate(0deg, 0deg, az + 18deg)
        parts = parts.append(blade).append(stamen)
        if i % 2 == 0 {
            let drops = merge([
                dew.at(0.026m, 0.71m, 0.578m),
                dew.scale(0.47, 0.47, 0.45).at(-0.063m, 0.642m, 0.555m)
            ])
            parts = parts.append(drops.scale(1, reach, reach).rotate(0deg, -6deg, az))
        }
    }
    return merge(parts).rotate(-90deg, 0deg, 0deg).scale(0.028, 0.028, 0.028)
}
pub input Lily: Mesh = lily()
fn lilies() -> List<Node3D> {
    let stem = curve3d([
        point3(0.127m, -0.144m, -0.014m), point3(0.101m, -0.091m, -0.013m),
        point3(0.093m, -0.049m, -0.015m), point3(0.089m, -0.026m, -0.023m)
    ]).tube(0.0023m, 7, 6, 0.58).paint("#427840")
    let shoot = curve3d([
        point3(0.101m, -0.091m, -0.013m), point3(0.08m, -0.07m, -0.01m),
        point3(0.059m, -0.059m, -0.019m)
    ]).tube(0.0019m, 6, 5, 0.74).paint("#264936")
    return [
        object3d("sprig", merge([stem, shoot]), point3(0m, 0m, 0m)),
        object3d("lily", Lily, point3(0.089m, -0.026m, -0.023m), yaw = 8deg, pitch = -44deg, roll = 26deg),
        object3d("bud", Lily, point3(0.059m, -0.059m, -0.019m), yaw = 34deg, pitch = -33deg, roll = 45deg, scale = 0.66)
    ]
}

pub fn grove() -> List<Node3D> {
    var green = [
        object3d("here", Frond, point3(0.181m, -0.094m, 0.047m), yaw = -45deg, roll = 19deg),
        object3d("there", Frond, point3(-0.212m, -0.169m, 0.119m), yaw = 73deg, roll = -28deg),
        object3d("close", Frond, point3(-0.158m, -0.086m, -0.124m), yaw = 36deg, pitch = 16deg, roll = -19deg, scale = 0.8)
    ]
    for i in range(28) {
        let root = point3((seeded(256, i) - 0.52) * 1.98m, -0.427m + 0.22m * seeded(222, i), 0.82m * seeded(61, i) + 0.37m)
        green = green.append(object3d("fern" + text(i), Frond, root,
            scale = 1.7 + 1.4 * seeded(34, i), yaw = 360deg * seeded(31, i),
            roll = 31deg * (seeded(48, i) - 0.5)))
    }
    for i in range(80) {
        let at = point3((seeded(118, i) - 0.5) * 0.55m, (seeded(76, i) - 0.57) * 0.33m, 0.06m + (seeded(8, i) * 0.6m))
        let size = 0.3 + 1.22 * seeded(38, i)
        let phase = 360deg * seeded(30, i)
        let amplitude = 0.012m + 0.022m * seeded(266, i)
        var glints: List<PoseKey> = []
        for j in range(9) {
            let arc = phase + j * (45deg + 6deg * seeded(337, i))
            let q = point3(at.x + amplitude * sin(arc),
                at.y + amplitude * sin(arc * 2) + 0.004m * j, at.z + amplitude * cos(arc))
            glints = glints.append(poseKey(1s * j, q, scale = size * (0.81 + 0.27 * cos(arc * 2))))
        }
        green = green.append(object3d("spark" + text(i), warmth, at).motion(glints, "smooth"))
    }
    return stand().concat(green).concat(lilies())
}
