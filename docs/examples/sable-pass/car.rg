// Sable 04, an original compact rally coupe. The nose points toward -Z.
const copper = "#de681e"
const porcelain = "#e9e1cb"
const basalt = "#161d20"
const bright = "#f7c172"

fn painted(part: Mesh, color: String) -> Mesh {
    return part.paint(color).material(0.39, 0.36).clearcoat(0.82, 0.16)
}
fn rubber(part: Mesh) -> Mesh {
    return part.paint("#171a1e").material(0.02, 0.78)
}
fn anodized(part: Mesh) -> Mesh {
    return part.paint("#728487").material(0.91, 0.36)
}
fn lamp(part: Mesh, paint: String, glow: String, strength: Float) -> Mesh {
    return part.paint(paint).material(0.12, 0.19, glow, strength).castsShadow(false)
}

pub const tireRadius: Length = control(0.335m, min = 0.30m, max = 0.38m, step = 0.005m,
    label = "Tire radius", description = "Sets the wheel radius across the exported car and animated stage shots.")

fn canopyRoof(glazed: Bool) -> Mesh {
    if glazed {
        return loft([
            section(-0.48m, 1.22m, 0.044m, y = 1.398m, exponent = 5),
            section(0.43m, 1.23m, 0.056m, y = 1.425m, exponent = 5),
            section(0.56m, 1.21m, 0.046m, y = 1.397m, exponent = 5)
        ], 20).smooth(30deg)
    }
    return loft([
        section(-0.48m, 0.93m, 0.044m, y = 1.398m, exponent = 5),
        section(0.43m, 1.05m, 0.056m, y = 1.425m, exponent = 5),
        section(0.98m, 0.92m, 0.046m, y = 1.264m, exponent = 5)
    ], 20).smooth(30deg)
}

fn glazing(cabin: Mesh, glazed: Bool) -> Mesh {
    let pane = cabin.paint("#253b43").material(0.43, 0.18).clearcoat(0.68, 0.14)
    if glazed {
        return pane.opacity(0.49).castsShadow(false)
    }
    return pane
}

asset Body() -> Mesh {
    return coupeBody(false)
}

pub fn coupeBody(glazed: Bool) -> Mesh {
    let shell = loft([
        section(-2.05m, 1.61m, 0.39m, y = 0.59m, exponent = 4),
        section(-1.83m, 1.81m, 0.50m, y = 0.65m, exponent = 5),
        section(-1.08m, 1.84m, 0.55m, y = 0.69m, exponent = 6),
        section(-0.39m, 1.76m, 0.58m, y = 0.67m, exponent = 6),
        section(0.54m, 1.80m, 0.60m, y = 0.69m, exponent = 6),
        section(1.27m, 1.88m, 0.61m, y = 0.68m, exponent = 6),
        section(1.84m, 1.83m, 0.58m, y = 0.67m, exponent = 5),
        section(2.025m, 1.64m, 0.49m, y = 0.634m, exponent = 5)
    ], 28)
    var wells: List<Mesh> = []
    for side in [-1, 1] {
        for axle in [-1.28m, 1.28m] {
            wells = wells.append(wheel(tireRadius + 0.065m, 0.48m, 24).at(side * 0.93m, tireRadius, axle))
        }
    }
    let skin = shell.subtract(merge(wells)).smooth(43deg)
    let cabin = loft([
        section(-1.02m, 1.40m, 0.26m, y = 0.89m, exponent = 5),
        section(-0.49m, 1.43m, 0.61m, y = 1.10m, exponent = 6),
        section(0.46m, 1.39m, 0.66m, y = 1.10m, exponent = 6),
        section(1.14m, 1.34m, 0.49m, y = 0.996m, exponent = 5),
        section(1.48m, 1.22m, 0.26m, y = 0.91m, exponent = 4)
    ], 28).smooth(25deg)
    let roof = canopyRoof(glazed)
    let skirt = roundedBox(1.74m, 0.145m, 3.93m, 0.065m).smooth().at(0m, 0.37m, 0m)
    let air = roundedBox(1.35m, 0.158m, 0.084m, 0.031m, 3).smooth().at(0m, 0.478m, -2.059m)
    let front = roundedBox(0.53m, 0.103m, 0.074m, 0.032m, 3).smooth()
    let rear = roundedBox(0.51m, 0.094m, 0.074m, 0.021m, 2).smooth()
    let splitter = roundedBox(1.72m, 0.055m, 0.33m, 0.025m).smooth().at(0m, 0.36m, -1.94m)
    let ducktail = loft([
        section(1.58m, 1.48m, 0.055m, y = 0.97m, exponent = 5),
        section(1.93m, 1.69m, 0.10m, y = 1.02m, exponent = 6),
        section(2.04m, 1.59m, 0.052m, y = 1.054m, exponent = 5)
    ], 20).smooth()
    let lens = box(0.29m, 0.057m, 0.027m).paint("#222831")
    let grille = box(0.021m, 0.093m, 0.04m).paint("#526164")
    let mud = box(0.235m, 0.222m, 0.024m).rotate(6deg, 0deg, 0deg)
    let mirror = roundedBox(0.22m, 0.09m, 0.20m, 0.037m).smooth()
    let ivoryBand = roundedBox(0.034m, 0.28m, 1.21m, 0.014m).smooth()
    let accent = roundedBox(0.044m, 0.245m, 0.085m, 0.016m).smooth().rotate(-25deg, 0deg, 0deg)
    var pieces = [
        painted(skin, copper).namedPart("body"),
        glazing(cabin, glazed).namedPart("glass"),
        painted(roof, porcelain).namedPart("roof"),
        rubber(skirt).namedPart("sill"),
        rubber(air).namedPart("grille"),
        rubber(splitter).namedPart("splitter"),
        painted(ducktail, porcelain).namedPart("ducktail"),
        anodized(roundedBox(0.22m, 0.055m, 0.20m, 0.026m).at(0.56m, 0.43m, 1.99m)).namedPart("exhaust")
    ]
    for i in range(11) {
        pieces = pieces.append(grille.at((i - 5) * 0.096m, 0.478m, -2.095m))
    }
    for d in [-1, 1] {
        pieces = pieces.concat([
            lamp(front, "#fff5e0", "#fff5dc", 5.2).at(d * 0.52m, 0.68m, -2.086m),
            lens.at(d * 0.51m, 0.59m, -2.079m),
            lamp(rear, "#a9241e", "#ff190c", 1.37).at(d * 0.51m, 0.674m, 2.039m),
            lamp(box(0.21m, 0.016m, 0.025m), bright, "#ff8018", 1.15).at(d * 0.57m, 0.74m, 2.017m),
            rubber(mud).at(d * 0.909m, 0.26m, 1.57m),
            painted(mirror, copper).at(d * 0.799m, 1.072m, -0.59m),
            painted(ivoryBand, porcelain).at(d * 0.871m, 0.693m, 0.34m),
            painted(accent, basalt).at(d * 0.892m, 0.704m, 0.26m),
            painted(accent, basalt).at(d * 0.892m, 0.704m, 0.38m),
            painted(accent, basalt).at(d * 0.892m, 0.704m, 0.50m)
        ])
    }
    return merge(pieces)
}

asset Rim() -> Mesh {
    let carcass = wheel(tireRadius, 0.24m, 36).smooth(39deg)
    let bead = torus(tireRadius * 0.76, 0.022m, 28, 8).smooth().rotate(0deg, 0deg, 90deg)
    let ring = anodized(bead)
    let rotor = anodized(wheel(tireRadius * 0.67, 0.07m, 30).smooth())
    let hub = painted(wheel(tireRadius * 0.27, 0.215m, 22).smooth(), "#484748")
    let spoke = roundedBox(0.045m, tireRadius * 0.58, 0.023m, 0.010m, 2).smooth().at(0m, tireRadius * 0.46, 0m)
    var spokes: List<Mesh> = []
    for i in range(6) {
        let line = spoke.rotate(i * 60deg, 0deg, 0deg)
        spokes = spokes.append(line.at(-0.137m, 0m, 0m)).append(line.at(0.137m, 0m, 0m))
    }
    return merge([rubber(carcass), rotor, hub, ring.at(-0.136m, 0m, 0m),
        ring.at(0.136m, 0m, 0m), painted(merge(spokes), porcelain)])
}

pub const rallyBody = Body()
pub const rallyWheel = Rim()

pub const SableCar = merge([rallyBody,
    rallyWheel.at(-0.92m, tireRadius, -1.28m).namespaceParts("front-left"),
    rallyWheel.at(0.92m, tireRadius, -1.28m).namespaceParts("front-right"),
    rallyWheel.at(-0.92m, tireRadius, 1.28m).namespaceParts("rear-left"),
    rallyWheel.at(0.92m, tireRadius, 1.28m).namespaceParts("rear-right")
])
