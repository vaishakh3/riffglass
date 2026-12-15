// Windswept maritime pines and jointed coastal stone. Y is up.
// The trunk axis emerges at the origin. The boughs sweep toward +X.
pub record Foliage(bark: String = "#462836", shade: String = "#102f41",
    mid: String = "#176151", tips: String = "#aab64c")

fn mass(seed: Int, foliage: Foliage, detailed: Bool) -> Mesh {
    var sides = 7
    if detailed { sides = 11 }
    let x = fieldInput("x")
    let y = fieldInput("y")
    let z = fieldInput("z")
    let lump = noiseField(x.scale(3).add(y), z.scale(4), seed)
    let canopy = loft([
        section(-0.354m, 1.188m, 0.916m, x = 0.127m, exponent = 3.2),
        section(-0.191m, 2.098m, 1.467m, exponent = 2.4),
        section(0.079m, 1.789m, 1.193m, exponent = 2.7),
        section(0.244m, 0.798m, 0.678m, x = -0.176m, exponent = 2.2)
    ], sides).rotate(-90deg, 0deg, 0deg)
    let light = y.add(lump.scale(0.298, -0.14))
    let color = colorField(foliage.shade).mix(colorField(foliage.mid), light.smoothstep(-0.312, 0.017))
        .mix(colorField(foliage.tips), light.smoothstep(0.05, 0.363))
    if !detailed { return canopy.vertexColors(color) }
    return canopy.displaced(0.195m, lump.scale(2, -1), 1).vertexColors(color)
}

pub asset ShorePine(seed: Int = 23, tall: Length = 4.1m,
    foliage: Foliage = Foliage(), detailed: Bool = true) -> Mesh {
    let reach = 0.349m + 0.5m * seeded(seed, 9)
    let bark = foliage.bark
    var sections = 1
    var sides = 5
    if detailed {
        sections = 3
        sides = 8
    }
    let spine = curve3d([
        point3(0m, -0.391m, 0m), point3(-0.184m, 0.741m, 0.016m),
        point3(-0.075m, 1.249m, 0.124m), point3(reach * 0.467, 2.246m, -0.077m),
        point3(reach * 0.341, 2.858m, 0.009m), point3(reach, 3.914m, -0.033m)
    ])
    var timber = [spine.tube(0.182m, sides, sections, taper = 0.21).paint(bark)]
    let pad = mass(seed, foliage, detailed)
    var needles = [pad.at(reach, 3.892m, -0.029m)]
    for i in range(6) {
        let angle = i * 129deg + seeded(seed, i) * 30deg
        let base = spine.pointAt(0.378 + 0.076 * i)
        let radius = 1.68m - i * 0.191m
        let root = point3(radius * 0.541 * cos(angle), 0.207m, radius * 0.627 * sin(angle))
        let far = point3(radius * cos(angle) + 0.268m, 0.554m, radius * 0.916 * sin(angle))
        let points = [base, base.add(root), base.add(far)]
        let branch = curve3d(points).tube(0.091m, sides, sections, taper = 0.241).paint(bark)
        timber = timber.append(branch)
        let tip = base.add(far)
        let scale = 0.921 + seeded(seed + 1, i) * 0.136 - 0.044 * i
        let bough = pad.scale(scale, 0.916, scale).rotate(0deg, -angle, seeded(seed + 5, i) * 26deg - 13deg)
        needles = needles.append(bough.at(tip.x, tip.y, tip.z))
        if detailed {
            let twigs = pad.scale(0.57, 0.691, 0.598).rotate(0deg, -angle + 47deg, 0deg)
            needles = needles.append(twigs.at(tip.x + 0.418m, tip.y + 0.192m, tip.z - 0.316m))
        }
    }
    let size = tall / 4.1m
    return merge([merge(timber).namedPart("trunk"), merge(needles).namedPart("foliage")]).scale(size, size, size)
}

// The cap is intentionally off centre. Rotate the same stone to break up a shore.
pub asset Stack(seed: Int = 17, width: Length = 7.8m, tall: Length = 2.32m,
    rock: String = "#605468", moss: String = "#91a94b", detailed: Bool = true) -> Mesh {
    var sides = 7
    if detailed { sides = 13 }
    let x = fieldInput("x")
    let y = fieldInput("y")
    let z = fieldInput("z")
    let fracture = noiseField(x.scale(1.65).add(y.scale(0.34)), z.scale(1.39), seed)
    let east = seeded(seed, 17) * 0.62m - 0.31m
    let west = seeded(seed, 26) * 0.428m - 0.214m
    let column = loft([
        section(-0.51m, 6.719m, 5.964m, x = west, exponent = 2.86),
        section(0.586m, 7.683m, 6.069m, x = east, exponent = 2.48),
        section(1.793m, 6.115m, 5.263m, x = 2 * west, exponent = 2.43),
        section(2.169m, 5.006m, 4.875m, x = 2 * east, exponent = 2.78),
        section(2.336m, 3.721m, 3.708m, x = west, exponent = 2.04)
    ], sides).rotate(-90deg, 0deg, 0deg)
    let slope = fieldInput("ny")
    let vein = y.add(fracture.scale(0.645, -0.322))
    let earth = colorField("#28314b").mix(colorField(rock), vein.smoothstep(0.024, 0.932))
    let scrub = colorField("#244548").mix(colorField(moss), slope.smoothstep(0.416, 0.964))
    let hue = earth.mix(scrub, vein.smoothstep(1.62, 2.24))
    var form = column
    if detailed {
        form = column.displaced(0.347m, fracture.scale(2, -1), 1)
    }
    let size = width / 7.8m
    return form.vertexColors(hue).scale(size, tall / 2.32m, size).namedPart("stone")
}

// Distant volcanic ridges have a split summit and a weathered lower apron.
// An asymmetric profile avoids a straight horizon even when the camera moves.
pub asset Headland(seed: Int = 184, tall: Length = 10m,
    foot: String = "#243852", grass: String = "#236158") -> Mesh {
    let lean = seeded(seed, 4) * 4.131m - 2.165m
    let brow = seeded(seed, 16) * 1.115m
    let face = loft([
        section(-2.443m, 14.12m, 10.916m, exponent = 3.114),
        section(2.117m, 13.091m, 9.607m, exponent = 2.897),
        section(4.934m, 9.123m, 7.15m, x = 0.523m, exponent = 2.313),
        section(5.175m, 7.831m, 6.712m, x = 0.628m, exponent = 2.447),
        section(6.914m, 6.912m, 5.318m, x = lean * 0.424, exponent = 2.576),
        section(8.265m, 3.768m, 3.991m, x = lean, exponent = 1.644),
        section(9.267m + brow, 1.932m, 2.195m, x = lean + 0.218m, exponent = 1.967),
        section(9.503m + brow, 0.296m, 1.918m, x = lean + 0.217m)
    ], 9).rotate(-90deg, 0deg, 0deg)
    let x = fieldInput("x")
    let y = fieldInput("y")
    let z = fieldInput("z")
    let grit = noiseField(x.scale(1.324).add(y), z.scale(2.085).add(x), seed)
    let incline = fieldInput("ny").smoothstep(0.29, 0.72)
    let stone = colorField(foot).mix(colorField(grass), incline)
    let tuft = y.scale(0.078).add(grit.scale(0.345, -0.181)).smoothstep(0.403, 0.935)
    let color = stone.mix(colorField("#7f6d7e"), tuft)
    let massif = face.displaced(0.853m, grit.scale(2, -1)).vertexColors(color)
    let shoulder = massif.rotate(0deg, 129deg, 0deg).scale(0.694, 0.741, 0.889)
    return merge([massif, shoulder.at(3.413m, -0.48m, 0.17m)]).scale(1, tall / 10m, 1).namedPart("ridge")
}

// A fan of tapering, folded leaves. Export separately or place at the verge.
pub asset Sedge(seed: Int = 94, blade: String = "#598e47", gold: String = "#e9b84f",
    detailed: Bool = true) -> Mesh {
    var n = 5
    var steps = 1
    if detailed {
        n = 14
        steps = 2
    }
    let light = fieldInput("y").smoothstep(0.216, 1.116)
    let paint = colorField(blade).mix(colorField(gold), light)
    var plumes: List<Mesh> = []
    for i in range(n) {
        let angle = i * 137.5deg
        let h = 0.478m + seeded(seed, i) * 0.78m
        let bend = 0.326m + seeded(seed + 5, i) * 0.59m
        let leaf = curve3d([point3(0.091m, -0.228m, 0m),
            point3(bend * 0.357, h * 0.601, 0m), point3(bend, h, -0.114m)])
            .tube(0.055m, 4, steps, taper = 0.11, flatten = 0.246, twist = 23deg)
        plumes = plumes.append(leaf.rotate(0deg, angle, 0deg))
    }
    return merge(plumes).vertexColors(paint).namedPart("leaves")
}
