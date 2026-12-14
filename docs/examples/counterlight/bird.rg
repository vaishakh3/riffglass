// Sunbird, at display scale. Its bill points toward -Z, wings at rest along X.
// Skin the head, tail and both wings separately where the feathers overlap.
const still = point3(0m, 0m, 0m)

// The loft's seam runs along the middle of its underside. Put a fine
// shaft there and half a turn away, with barbs falling toward the edge.
fn barbs() -> Surface {
    let u = fieldInput("u").scale(2).fract().scale(2, -1).abs().oneMinus()
    let t = fieldInput("v")
    let key = u.smoothstep(0.022, 0.051).oneMinus()
    let tip = t.smoothstep(0.84, 0.988)
    let curl = u.scale(1.77).add(u.multiply(u).scale(-0.41))
    let fur = t.scale(84).subtract(curl).wave()
    let sheen = noiseField(u.scale(23), t.scale(22), 18)
    let blue = colorField("#08698b").mix(colorField("#024259"), u)
        .mix(colorField("#04cad0"), t.smoothstep(0.49, 0.68))
        .multiply(fur.scale(0.26, 0.55).add(sheen.scale(0.18)))
    let trim = colorField("#f8d086")
    return surface(blue.mix(colorField("#08183f"), tip)
        .mix(trim, key.scale(0.82).max(t.smoothstep(0.983, 1))))
}

fn scallops() -> Surface {
    let s = fieldInput("u")
    let t = fieldInput("v")
    let row = t.scale(24)
    let angle = s.scale(36).add(t.scale(1.8))
    let a = row.fract()
    let b = row.scale(1, 0.5).fract()
    let x = angle.fract().scale(1, -0.5)
    let y = angle.scale(1, 0.5).fract().scale(1, -0.5)
    let first = a.add(x.multiply(x).scale(1.33))
    let second = b.add(y.multiply(y).scale(1.33))
    let overlap = first.smoothstep(0.96, 0.985).oneMinus().multiply(first.smoothstep(0.36, 0.91))
        .max(second.smoothstep(0.96, 0.985).oneMinus().multiply(second.smoothstep(0.36, 0.91)))
    let grain = noiseField(s.scale(364), t.scale(261), 617)
    let copper = colorField("#edfae4").mix(colorField("#81edcc"), t)
    return surface(colorField("#459684").mix(copper, overlap.scale(0.58)).multiply(grain.scale(0.38, 0.62)))
}
input plumage: Texture = bakeSurface(scallops(), 512)
input vanes: Texture = bakeSurface(barbs(), 256)

fn gold(shape: Mesh) -> Mesh {
    return shape.paint("#ffcf78").material(0.94, 0.23)
}

fn gem(x: Float, y: Float, z: Float, tone: String, facets: Int = 24) -> Mesh {
    return sphere(0.5m, facets).smooth(65deg).scale(x, y, z).paint(tone)
}

fn bill() -> Mesh {
    let top = loft([
        section(-1.315m, 0.001m, 0.0012m, y = 0.166m),
        section(-1.27m, 0.009m, 0.009m, y = 0.177m),
        section(-0.993m, 0.016m, 0.018m, y = 0.206m),
        section(-0.68m, 0.042m, 0.036m, y = 0.224m),
        section(-0.553m, 0.084m, 0.065m, y = 0.232m),
        section(-0.475m, 0.102m, 0.114m, y = 0.235m)
    ], 16, 3).smooth().paint("#101525").material(0.72, 0.24)
    let tip = loft([
        section(-1.298m, 0.002m, 0.001m, y = 0.169m),
        section(-1.21m, 0.009m, 0.003m, y = 0.179m),
        section(-0.753m, 0.031m, 0.005m, y = 0.207m),
        section(-0.557m, 0.068m, 0.014m, y = 0.213m),
        section(-0.474m, 0.074m, 0.028m, y = 0.204m)
    ], 12, 3).smooth()
    return merge([top, gold(tip)])
}

fn eye(side: Float) -> Mesh {
    let brow = gem(0.062, 0.044, 0.137, "#fff0b3").material(0.24, 0.32)
        .at(0m, 0.015m, 0.086m).rotate(-7deg, 0deg, 0deg)
    let lid = gold(torus(0.057m, 0.006m, 40, 8).smooth()).rotate(0deg, 0deg, 90deg)
    let onyx = gem(0.072, 0.108, 0.108, "#060812", 32).material(0.66, 0.16).clearcoat()
    let catchlight = sphere(0.0095m, 12).smooth().paint("#ffffff").material(0, 0.3, "#fff5e3", 2)
        .at(0.034m * side, 0.015m, -0.013m)
    let spark = sphere(0.0034m, 8).smooth().paint("#cfecff").material(0, 0.2, "#8cc4ff", 1)
        .at(0.034m * side, 0.005m, -0.026m)
    return merge([brow, lid, onyx, catchlight, spark]).rotate(0deg, side * 18deg, 0deg)
        .at(side * 0.175m, 0.268m, -0.428m)
}

fn face() -> Mesh {
    let head = gem(0.402, 0.391, 0.445, "#046f73", 48).withTexture(plumage).smoothTextures().paint("#038fa8").material(0.42, 0.34).iridescence(336, 1.68, 0.76)
        .at(0m, 0.241m, -0.357m)
    let cap = gem(0.392, 0.264, 0.4, "#06cda4", 40).withTexture(plumage).smoothTextures().paint("#0bebad").material(0.43, 0.31).iridescence(401, 1.76)
        .at(0m, 0.326m, -0.332m)
    let collar = gem(0.387, 0.282, 0.296, "#bc0948", 32).material(0.36, 0.33).iridescence(221, 1.78)
        .at(0m, 0.131m, -0.365m)
    return merge([head, cap, collar, bill(), eye(-1), eye(1)])
}

// Layer the breast from the belly toward the bill. Each row covers the
// roots of the row below. Individual scales have a convex, polished face.
fn plume() -> Mesh {
    return loft([
        section(-0.045m, 0.018m, 0.004m),
        section(-0.013m, 0.075m, 0.012m),
        section(0.019m, 0.081m, 0.006m),
        section(0.045m, 0.056m, 0.011m, y = 0.005m),
        section(0.064m, 0.004m, 0.003m, y = -0.018m)
    ], 8, 1).smooth(77deg)
}

fn chest() -> Mesh {
    let down = plume()
    var bib = [gem(0.467, 0.439, 0.627, "#0d706c", 32).material(0.43, 0.36).at(0m, 0m, -0.055m)]
    for row in range(8) {
        let distance = (row - 3.0) * 0.047
        let radius = sqrt(1.0 - distance * distance / 0.1444) * 0.242m
        let depth = -0.104m + distance * 1m
        for i in range(13) {
            let twist = (i - 6.0) * 14deg + (row % 2) * 7deg
            var color = "#f4dda2"
            if row < 5 { color = "#bf183f" }
            if row < 4 { color = "#f32757" }
            if row < 3 { color = "#c40c61" }
            if row == 0 { color = "#760d56" }
            if row == 7 { color = "#48bfac" }
            var scale = down.paint(color).material(0.52, 0.29)
                .iridescence(217 + row * 8, 1.73, 0.72)
            if row == 5 { scale = gold(down) }
            let tilt = (row - 3.0) * -6deg
            bib = bib.append(scale.rotate(tilt, 0deg, 0deg).at(0m, -radius, depth)
                .rotate(0deg, 0deg, twist))
        }
    }
    return merge(bib)
}

fn breast() -> Mesh {
    let body = loft([
        section(-0.45m, 0.165m, 0.17m),
        section(-0.321m, 0.347m, 0.322m),
        section(-0.136m, 0.467m, 0.46m),
        section(0.012m, 0.48m, 0.458m),
        section(0.168m, 0.405m, 0.415m, y = 0.031m),
        section(0.358m, 0.301m, 0.275m, y = 0.061m),
        section(0.515m, 0.17m, 0.155m, y = 0.081m),
        section(0.712m, 0.033m, 0.012m, y = 0.076m)
    ], 32, 3).smooth().withTexture(plumage).smoothTextures().paint("#06c39b").material(0.57, 0.34).iridescence(336, 1.88, 0.78)
    return merge([body, chest()]).rotate(38deg, 0deg, 0deg).at(0m, -0.049m, 0m)
}

// A cambered vane and its raised central shaft. Alternate metallic and
// satin surfaces so each flight feather catches the panel at its own angle.
fn feather() -> Mesh {
    return loft([
        section(0m, 0.017m, 0.009m),
        section(0.145m, 0.093m, 0.023m, y = 0.021m),
        section(0.43m, 0.143m, 0.026m, y = 0.058m),
        section(0.724m, 0.131m, 0.018m, y = 0.053m),
        section(0.927m, 0.069m, 0.009m, y = 0.023m),
        section(1m, 0.004m, 0.002m)
    ], 10, 2).smooth(76deg)
}

fn spine() -> Mesh {
    return curve3d([
        point3(0m, 0.004m, 0m), point3(0m, 0.031m, 0.145m), point3(0m, 0.070m, 0.43m),
        point3(0m, 0.062m, 0.724m), point3(0m, 0.026m, 0.91m)
    ]).tube(0.004m, 6, 3, 0.22).smooth(76deg)
}

fn wing(side: Float) -> Mesh {
    let vane = feather().withTexture(vanes).smoothTextures()
    let thread = gold(spine())
    let shield = gem(0.37, 0.105, 0.28, "#036365").material(0.28, 0.31)
        .iridescence(331, 1.76).at(0.27m * side, 0.117m, -0.056m)
    let pivot = gold(torus(0.084m, 0.007m, 32, 8).smooth()).at(side * 0.266m, 0.063m, -0.06m)
    let accent = gem(0.142, 0.086, 0.142, "#ff4a33").material(0.43, 0.28).clearcoat()
        .at(side * 0.266m, 0.064m, -0.06m)
    var parts = [shield, pivot, accent]
    for i in range(13) {
        var first = vane.paint("#97b3ff").material(0.44, 0.32).iridescence(378, 1.71)
        if i % 2 == 0 {
            first = vane.paint("#ddffee").material(0.59, 0.3).iridescence(383, 1.79)
        }
        let root = (0.337m - i * 0.012m) * side
        let angle = (81deg - i * 5deg) * side
        let plume = merge([first, thread])
            .scale(1.33, 1, 1.217 - 0.051 * i)
            .rotate(-3deg, angle, side * (3deg - i * 0.8deg))
            .at(root, 0.103m - i * 0.001m, -0.161m + i * 0.008m)
        let middle = vane.paint("#72fff8").material(0.55, 0.33)
            .iridescence(331, 1.75, 0.93)
            .scale(0.95, 0.94, 0.81 - 0.032 * i)
            .rotate(-2deg, angle - side * 1.6deg, side * (3deg - i * 0.65deg))
            .at(root, 0.148m, -0.17m + i * 0.006m)
        let inner = vane.paint("#feffbc").material(0.62, 0.3)
            .iridescence(312, 1.97, 0.89)
            .scale(0.77, 0.82, 0.595 - 0.026 * i)
            .rotate(-1deg, angle + side * 2deg, side * (3deg - i * 0.56deg))
            .at(root, 0.181m, -0.176m + i * 0.005m)
        let lining = vane.paint("#f8f4d5").material(0.39, 0.32).iridescence(321, 1.83)
            .scale(0.89, 0.7, 0.64 - 0.024 * i)
            .rotate(-2deg, angle - side * 2deg, side * (2deg - i * 0.65deg))
            .at(root, 0.057m, -0.168m + i * 0.006m)
        parts = parts.append(plume).append(middle).append(inner).append(lining)
    }
    return merge(parts)
}

fn train() -> Mesh {
    let quill = feather().withTexture(vanes).smoothTextures().paint("#a5d9ff").material(0.69, 0.24).iridescence(359, 1.75)
    let tail = merge([quill, gold(spine())])
    var fan = [tail]
    for n in range(4) {
        for sign in range(2) {
            let side = 2 * sign - 1
            let shape = tail.scale(0.92, 0.74, 0.622 + n * 0.103)
                .rotate(0deg, side * (6deg + 5deg * n), 0deg)
                .at(side * (0.02m + 0.01m * n), -0.024m * n, 0m)
            fan = fan.append(shape)
        }
    }
    return merge(fan).rotate(50deg, 0deg, 27deg).at(0m, -0.213m, 0.319m)
}

const bones = skeleton([
    joint("body", still),
    joint("head", point3(0m, 0.129m, -0.24m), "body"),
    joint("left", point3(-0.157m, 0.093m, -0.106m), "body"),
    joint("right", point3(0.157m, 0.093m, -0.106m), "body"),
    joint("lefttip", point3(-0.767m, 0.155m, 0.068m), "left"),
    joint("righttip", point3(0.767m, 0.155m, 0.068m), "right"),
    joint("tail", point3(0m, -0.245m, 0.36m), "body")
])

fn flutter() -> JointMotion {
    var keys: List<JointKey> = []
    for i in range(13) {
        let phase = 30deg * i
        let at = 25ms * i
        let sweep = 27deg + cos(phase) * 42deg
        let lead = -27deg + sin(phase) * 24deg
        let twist = 7deg + sin(phase - 13deg) * 18deg
        let flex = sin(phase - 60deg) * 19deg
        keys = keys.concat([
            jointKey(at, "left", twist, -lead, -sweep),
            jointKey(at, "right", twist, lead, sweep),
            jointKey(at, "lefttip", roll = -flex),
            jointKey(at, "righttip", roll = flex),
            jointKey(at, "head", pitch = 1.7deg * cos(phase + 50deg)),
            jointKey(at, "tail", pitch = 5deg * sin(phase - 64deg))
        ])
    }
    return jointMotion(300ms, keys)
}

pub asset Sunbird(exportMode: String = "portable") -> Mesh {
    let pieces = merge([
        breast().namedPart("torso"), face().namedPart("face"),
        wing(-1).namedPart("left"), wing(1).namedPart("right"), train().namedPart("tail")
    ])
    let full = fieldValue(1)
    let tips = fieldInput("x").abs().smoothstep(0.61, 1.19)
    return pieces.skinned(bones)
        .withWeights([influence("body", full)])
        .withWeights([influence("head", full)], "face")
        .withWeights([influence("tail", full)], "tail")
        .withWeights([influence("left", tips.oneMinus()), influence("lefttip", tips)], "left")
        .withWeights([influence("right", tips.oneMinus()), influence("righttip", tips)], "right")
        .withClip("hover", flutter(), gltf = exportMode)
}
