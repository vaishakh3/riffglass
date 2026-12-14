// Coral gardens. Each new branch grows from a distance along its parent.
// Seeds set the silhouette. V runs from deep crimson at the base to a pale tip.
fn polypColor() -> Surface {
    let u = fieldInput("u")
    let v = fieldInput("v")
    let grain = noiseField(u.scale(16), v.scale(56), 89)
    let buds = noiseField(u.scale(7), v.scale(14), 7).smoothstep(0.68, 0.81)
    let hue = v.add(grain.scale(0.25))
    let stalk = colorField("#6c0b32").mix(colorField("#ff4e24"), hue.smoothstep(0.08, 0.83))
    let pink = stalk.mix(colorField("#ffb353"), hue.smoothstep(0.89, 1.17))
    return surface(pink.mix(colorField("#ffecab"), buds.multiply(grain).scale(0.54)))
}
input fire: Texture = bakeSurface(polypColor(), 128)

fn twig(at: Point3, dx: Length, dy: Length, dz: Length, r: Length, sides: Int, steps: Int) -> Mesh {
    let mid = point3(at.x + 0.62 * dx, at.y + 0.38 * dy, at.z + 0.72 * dz)
    let tip = point3(at.x + dx, at.y + dy, at.z + dz)
    return curve3d([at, mid, tip]).tube(r, sides, steps, 0.42)
}

pub asset SeaFan(seed: Int = 119, light: Bool = false) -> Mesh {
    var sides = 5
    var steps = 2
    if light {
        sides = 3
        steps = 1
    }
    var branches: List<Mesh> = []
    for i in range(7) {
        let k = i - 3
        let dx = k * 0.52m + 0.23m * (seeded(seed, i) - 0.5)
        let dy = 2.16m - abs(k) * 0.39m + 0.31m * seeded(seed + 1, i)
        let dz = 0.39m * (seeded(seed + 5, i) - 0.5)
        let arm = curve3d([
            point3(0m, 0m, 0m),
            point3(dx * 0.1, 0.21m, dz * 0.06),
            point3(dx * 0.45, 0.24 * dy + 0.1m, dz),
            point3(dx * 0.65, 0.57 * dy, dz + 0.03m),
            point3(dx * 0.94, 0.81 * dy, dz),
            point3(dx, dy, dz + 0.08m)
        ])
        branches = branches.append(arm.tube(0.091m, sides + 1, steps, taper = 0.14))
        for j in range(6) {
            let side = 2 * (j % 2) - 1
            let index = i * 6 + j
            let lift = 0.36m + 0.35m * seeded(seed + 2, index)
            let x = 0.055m * k + side * (0.17m + seeded(seed + 3, index) * 0.13m)
            let z = (seeded(seed + 4, index) - 0.5) * 0.33m
            let anchor = arm.pointAt(0.34 + 0.096 * j)
            let shoot = point3(anchor.x + x * 0.62, anchor.y + lift * 0.38, anchor.z + z * 0.72)
            branches = branches.append(twig(anchor, x, lift, z, 0.038m - 0.003m * j, sides, steps))
            if !light {
                branches = branches.append(twig(shoot, 0.09m * k - side * 0.18m, lift * 0.49, -z, 0.019m, sides, steps))
            }
        }
    }
    return merge(branches).smooth(79deg).paint("#ffffff").withTexture(fire).smoothTextures(1)
        .material(0, 0.69, "#ff2717", 0.31)
}

// The violet tubes have dark interiors, pale rims and a porous wall.
fn pores() -> Surface {
    let u = fieldInput("u")
    let v = fieldInput("v")
    let grain = noiseField(u.scale(27), v.scale(47), 71)
    let coral = colorField("#6028a7").mix(colorField("#ff93dc"), grain.power(1.87))
    let lip = coral.mix(colorField("#ffc9ad"), v.smoothstep(0.43, 0.471))
    return surface(lip.mix(colorField("#350e40"), v.smoothstep(0.49, 0.54)))
}
input lavender: Texture = bakeSurface(pores(), 128)

pub asset Sponges(seed: Int = 45, sides: Int = 12) -> Mesh {
    let funnel = revolve([
        point2(0m, 0m), point2(0.148m, 0m), point2(0.173m, 0.31m), point2(0.144m, 0.63m),
        point2(0.188m, 0.86m), point2(0.206m, 0.93m), point2(0.203m, 0.98m),
        point2(0.166m, 1m), point2(0.126m, 0.978m), point2(0.101m, 0.86m),
        point2(0.084m, 0.49m), point2(0m, 0.41m)
    ], sides).smooth(73deg)
    var pots = [funnel.scale(0.83, 1.53, 0.94)]
    for i in range(8) {
        let h = 0.62 + seeded(seed, i) * 0.68
        pots = pots.append(funnel.scale(0.76, h, 0.8).rotate(0deg, 0deg, -9deg - 23deg * seeded(seed + 1, i))
            .at(0.31m, 0m, 0m).rotate(0deg, 45deg * i, 0deg))
    }
    return merge(pots).paint("#ffffff").withTexture(lavender).smoothTextures(1).material(0, 0.58, "#a434d1", 0.15)
}

// Table coral. A scalloped lip and fine growth rings follow the edge of each plate.
fn growth() -> Surface {
    let u = fieldInput("u")
    let v = fieldInput("v")
    let grain = noiseField(u.scale(89), v.scale(68), 32)
    let scallop = noiseField(u.scale(14), v.scale(7), 13)
    let radial = v.add(scallop.scale(0.023))
    let lines = radial.scale(44).wave().multiply(grain)
    let orange = colorField("#b93010").mix(colorField("#ffbf35"), lines.scale(0.37).add(grain.scale(0.52)))
    let tip = radial.scale(1, -0.547).abs().smoothstep(0.023, 0.064).oneMinus()
    return surface(orange.mix(colorField("#fff8a3"), tip))
}
input amber: Texture = bakeSurface(growth(), 256)

pub asset Tables(sides: Int = 18) -> Mesh {
    let x = fieldInput("x")
    let z = fieldInput("z")
    let ripple = noiseField(x.scale(4), z.scale(4), 5).scale(2, -1)
    let edge = x.multiply(x).add(z.multiply(z)).smoothstep(0, 0.43)
    let plate = revolve([
        point2(0m, -0.22m), point2(0.098m, -0.21m), point2(0.146m, -0.067m),
        point2(0.59m, 0.062m), point2(0.73m, 0.12m), point2(0.69m, 0.159m),
        point2(0.4m, 0.12m), point2(0.16m, 0.061m), point2(0m, 0.048m)
    ], sides).warped(0.155m, x.multiply(ripple), ripple.multiply(edge), z.multiply(ripple)).smooth(68deg)
    var clump = [plate.scale(1.72, 1.31, 1.37).at(0m, 0.35m, 0m), plate.at(-0.28m, 0.64m, -0.31m)]
    for i in range(6) {
        let r = 0.54 + seeded(12, i) * 0.61
        let h = 0.18m + 0.47m * seeded(7, i)
        clump = clump.append(plate.scale(r, 0.84, r).rotate(12deg, i * 17deg, 8deg)
            .at(0.73m, h, 0.32m).rotate(0deg, i * 60deg, 0deg))
    }
    return merge(clump).paint("#ffffff").withTexture(amber).smoothTextures(1).material(0, 0.72, "#ff7b0d", 0.34)
}

fn leafColor() -> Surface {
    let u = fieldInput("u")
    let v = fieldInput("v")
    let veins = u.scale(29).wave()
    let pores = noiseField(u.scale(12), v.scale(48), 91)
    let stripe = u.scale(2).wave().power(24)
    let stain = veins.scale(0.07).add(stripe.scale(0.21)).add(pores.scale(0.24))
    let base = colorField("#053133").mix(colorField("#69a936"), v)
    return surface(base.mix(colorField("#e4dc57"), stain.multiply(v)))
}

input chartreuse: Texture = bakeSurface(leafColor(), 128)

fn sway() -> JointMotion {
    var turns: List<JointKey> = []
    for i in range(13) {
        let at = 400ms * i
        let a = 30deg * i
        turns = turns.concat([
            jointKey(at, "root", pitch = sin(a) * 3deg, roll = cos(a) * 4deg),
            jointKey(at, "stem", pitch = sin(a - 78deg) * 4deg, roll = 7deg * cos(a - 78deg)),
            jointKey(at, "blade", pitch = sin(a - 134deg) * 8deg, roll = 9deg * cos(a - 114deg)),
            jointKey(at, "tip", pitch = sin(a - 192deg) * 6deg, roll = 12deg * cos(a - 202deg))
        ])
    }
    return jointMotion(4800ms, turns)
}

pub asset Eelgrass(seed: Int = 491, blades: Int = 18, steps: Int = 3) -> Mesh {
    var shoots: List<Mesh> = []
    for i in range(blades) {
        let h = 0.96m + seeded(seed, i) * 2.2m
        let leaning = 0.37m + seeded(seed + 1, i) * 0.71m
        let leaf = curve3d([
            point3(0m, -0.14m, 0m), point3(0m, 0.23 * h, 0.12 * leaning),
            point3(-0.13m, 0.62 * h, 0.46 * leaning), point3(0.17m, 0.83 * h, 0.58 * leaning),
            point3(0m, h, leaning)
        ]).tube(0.051m + seeded(45, i) * 0.049m, 4, steps, 0.26, 0.157, i * 8deg, roll = 6deg * i)
        let d = 0.54m * seeded(48, i)
        shoots = shoots.append(leaf.at(d * 0.5, 0m, d).rotate(0deg, 137deg * i, 0deg))
    }
    let root = skeleton([
        joint("root", point3(0m, 0m, 0m)), joint("stem", point3(0m, 0.66m, 0m), "root"),
        joint("blade", point3(0m, 1.34m, 0m), "stem"), joint("tip", point3(0m, 2.05m, 0m), "blade")
    ])
    let y = fieldInput("y")
    let a = y.smoothstep(0.14, 0.96)
    let b = y.smoothstep(0.83, 1.78)
    let c = y.smoothstep(1.56, 2.69)
    let weights = [influence("root", a.oneMinus()), influence("stem", a.subtract(b)),
        influence("blade", b.subtract(c)), influence("tip", c)]
    return merge(shoots).paint("#ffffff").withTexture(chartreuse).smoothTextures(1)
        .material(0, 0.45, "#93be13", 0.105).skinned(root).withWeights(weights).withClip("sway", sway())
}
