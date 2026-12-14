// A mottled blue-green cyclorama behind the table, another in the mirror.
fn velvet() -> Surface {
    let u = fieldInput("u").scale(2, -1)
    let v = fieldInput("v").scale(2, -1)
    let layer = noiseField(u.scale(4).add(v.scale(1.3)), v.scale(2.2), 11)
    let fern = noiseField(u.scale(18).add(v.scale(12)), v.scale(8), 77)
    let fleck = noiseField(u.scale(111), v.scale(76), 318)
    let pool = u.scale(1, -0.253).hypot(v.scale(0.94, 0.16)).smoothstep(0.01, 0.94).oneMinus()
    let edge = u.scale(1, 0.536).hypot(v.scale(1, 0.35)).smoothstep(0.06, 0.62).oneMinus()
    let grain = layer.scale(0.66, 0.27).add(fern.scale(0.18)).add(fleck.scale(0.079))
    let teal = colorField("#030621").mix(colorField("#05757a"), pool.power(1.42))
    let indigo = teal.mix(colorField("#254860"), edge)
    return surface(colorField("#000000")).withEmission(indigo.multiply(grain))
}

input silk: Texture = bakeSurface(velvet(), 512, "glow")

pub asset Scrim() -> Mesh {
    return sheet(19m, 13m, 1, 1).doubleSided().rotate(90deg, 0deg, 0deg)
        .paint("#030408").withGlowMap(silk).smoothTextures().material(0, 1, "#ffffff", 0.63)
}


// Enclose an actual moving, single-plane mirror in a concentric brass rim.
fn gilt(mesh: Mesh) -> Mesh {
    return mesh.paint("#ffcf80").material(0.92, 0.226)
}

fn rail(radius: Length, wire: Length, lift: Length) -> Mesh {
    return gilt(torus(radius, wire, 144, 10).smooth(67deg))
        .rotate(90deg, 0deg, 0deg).at(0m, 0m, lift)
}

pub asset Halo() -> Mesh {
    let glass = disk(1.371m, 192).reflecting(1.05px).rotate(90deg, 0deg, 0deg)
    let enamel = disk(1.465m, 192, inner = 1.37m).doubleSided().rotate(90deg, 0deg, 0deg)
        .paint("#074c55").material(0.58, 0.24).clearcoat(0.72, 0.22)
    let pearl = sphere(0.023m, 8).scale(1, 1.1, 0.69).smooth()
        .paint("#ffe0a6").material(0.63, 0.28).at(0m, 1.417m, 0.011m)
    let mark = gilt(box(0.007m, 0.042m, 0.006m)).at(0m, 1.417m, 0.006m)
    var bezel = [
        glass, enamel, rail(1.374m, 0.014m, 0.006m),
        rail(1.461m, 0.026m, -0.004m), rail(1.499m, 0.005m, 0m)
    ]
    for i in range(150) {
        var piece = mark
        if i % 5 == 0 { piece = pearl }
        bezel = bezel.append(piece.rotate(0deg, 0deg, i * 2.4deg))
    }
    return merge(bezel)
}

pub asset Stand() -> Mesh {
    let foot = loft([
        section(-2.64m, 0.45m, 0.45m), section(-2.18m, 0.12m, 0.12m),
        section(-1.92m, 0.075m, 0.075m), section(-1.65m, 0.108m, 0.108m),
        section(-1.492m, 0.047m, 0.047m)
    ], 24, 3).smooth().rotate(-90deg, 0deg, 0deg)
    let ring = torus(0.067m, 0.011m, 32, 8).smooth().at(0m, -1.671m, 0m)
    let pivot = sphere(0.074m, 24).smooth().scale(1, 0.72, 1).at(0m, -1.523m, 0m)
    return gilt(merge([foot, ring, pivot]))
}


// Golden specks hang at several depths. Move the whole volume slowly
// upward, and let the lens spread their highlights in a close shot.
pub asset Pollen() -> Mesh {
    let grain = sphere(0.009m, 8).smooth()
        .paint("#ffe1af").material(0.41, 0.32, "#ff9e49", 2.85)
    var seeds = [grain.at(-0.75m, -2m, -1.37m)]
    for i in range(81) {
        let x = sin(133deg * i + 36deg) * 4.5m
        let y = cos(293deg * i + 72deg) * 2.66m
        let z = sin(41deg * i + 89deg) * 2.46m - 3.24m
        let size = 1.1 + 0.68 * cos(i * 167deg)
        seeds = seeds.append(grain.scale(size, size, size).at(x, y, z))
    }
    return merge(seeds)
}
