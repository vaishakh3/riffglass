use "car.rg"

// The Sable R/S uses the original coupe's suspension geometry and axle centers.
// All paint, markings, brightwork and tread are authored here.
const rubberPaint = "#171816"
const soot = "#151c21"
const nickel = "#a5a5a0"
const flax = "#e7caa0"
const safety = "#e9a746"
const orange = "#b64322"
const inset = "#292929"
input numberPlate: Mesh = textMesh("04", 0.135m, 0.006m, tracking = 0.006m)
input sableBadge: Mesh = textMesh("SABLE", 0.050m, 0.003m, tracking = 0.010m)

fn satin(part: Mesh, color: String = nickel) -> Mesh {
    return part.paint(color).material(0.82, 0.29).brushed(0.31)
}

fn polymer(part: Mesh, color: String = soot) -> Mesh {
    return part.paint(color).material(0.02, 0.68)
}

fn enamel(part: Mesh, color: String = orange) -> Mesh {
    return part.paint(color).material(0.39, 0.41).clearcoat(0.82, 0.23)
}

fn lamp(part: Mesh, color: String, power: Float) -> Mesh {
    return part.paint(color).material(0.18, 0.26, color, power).castsShadow(false)
}

fn rearCluster(side: Int) -> Mesh {
    let at = side * 0.52m
    let frame = polymer(roundedBox(0.55m, 0.111m, 0.031m, 0.012m, 3))
        .at(at, 0.679m, 2.078m)
    let window = enamel(roundedBox(0.513m, 0.083m, 0.024m, 0.010m, 3), "#66231d")
        .at(at, 0.681m, 2.093m)
    let ribbon = lamp(box(0.472m, 0.011m, 0.008m), "#ff5336", 2.5)
        .at(at, 0.708m, 2.107m)
    var segments = [frame, window, ribbon]
    for i in range(10) {
        let cell = lamp(box(0.024m, 0.012m, 0.009m), "#ff381b", 2.1)
            .at(at + (i - 4.5) * 0.044m, 0.682m, 2.107m)
        segments = segments.append(cell)
    }
    return merge(segments).namedPart("tail-cluster-" + text(side))
}

fn auxiliaryEye(side: Int) -> Mesh {
    let x = side * 0.47m
    let collar = cylinder(0.112m, 0.069m, 24).smooth().rotate(90deg, 0deg, 0deg)
    let lens = cylinder(0.088m, 0.012m, 24).smooth().rotate(90deg, 0deg, 0deg)
    let filament = cylinder(0.041m, 0.009m, 18).smooth().rotate(90deg, 0deg, 0deg)
    return merge([
        polymer(collar).at(x, 0.786m, -2.045m),
        satin(lens).at(x, 0.786m, -2.089m),
        lamp(filament, "#e9f4ff", 7.2).at(x, 0.786m, -2.100m),
        lamp(box(0.110m, 0.012m, 0.010m), "#c7d9ff", 3.1).at(x, 0.743m, -2.102m)
    ])
}

fn sideDetail(side: Int) -> Mesh {
    let latch = satin(roundedBox(0.032m, 0.029m, 0.13m, 0.011m, 3))
        .at(side * 0.904m, 0.868m, 0.78m)
    let upperBand = enamel(box(0.023m, 0.036m, 1.44m), flax).at(side * 0.926m, 0.548m, 0.09m)
    let lowerBand = enamel(box(0.022m, 0.024m, 1.42m), soot).at(side * 0.927m, 0.522m, 0.095m)
    let seam = polymer(box(0.014m, 0.267m, 0.013m), inset)
        .rotate(-8deg, 0deg, 0deg).at(side * 0.911m, 0.719m, 0.87m)
    let plate = enamel(roundedBox(0.030m, 0.231m, 0.322m, 0.012m, 3), flax)
        .at(side * 0.929m, 0.693m, -0.13m)
    let numeral = polymer(numberPlate).rotate(0deg, side * 90deg, 0deg)
        .at(side * 0.948m, 0.650m, -0.13m)
    let cut = polymer(roundedBox(0.016m, 0.047m, 0.21m, 0.007m, 3))
        .at(side * 0.899m, 0.484m, -0.61m)
    return merge([latch, upperBand, lowerBand, seam, plate, numeral, cut])
}

fn cabin() -> Mesh {
    let rail = satin(box(1.24m, 0.015m, 0.025m), "#424953")
    let rearTrace = curve3d([
        point3(-0.65m, 1.02m, 1.17m), point3(-0.526m, 1.29m, 0.85m),
        point3(0m, 1.366m, 0.789m), point3(0.526m, 1.29m, 0.85m),
        point3(0.65m, 1.02m, 1.17m)
    ]).tube(0.012m, 6, 3, 1).smooth()
    let wiper = curve3d([point3(-0.075m, 0.983m, 1.25m), point3(0.09m, 1.12m, 1.078m),
        point3(0.385m, 1.209m, 0.971m)]).tube(0.009m, 6, 2, 1)
    return heritageCabin(merge([rail.at(0m, 0.958m, 1.239m), polymer(rearTrace), polymer(wiper)]))
}

pub fn heritageCabin(details: Mesh) -> Mesh {
    let vent = polymer(roundedBox(0.43m, 0.082m, 0.26m, 0.024m, 3))
        .at(0m, 1.448m, -0.23m)
    let cap = enamel(roundedBox(0.40m, 0.039m, 0.22m, 0.014m, 3), flax)
        .at(0m, 1.485m, -0.23m)
    return merge([details, vent, cap])
}

fn rearAerodynamics() -> Mesh {
    let airfoil = polymer(loft([
        section(1.79m, 1.73m, 0.036m, y = 1.322m, exponent = 4),
        section(1.928m, 1.764m, 0.061m, y = 1.337m, exponent = 4),
        section(2.145m, 1.82m, 0.035m, y = 1.360m, exponent = 3)
    ], 18).smooth(), "#242725")
    let holder = polymer(roundedBox(0.042m, 0.327m, 0.112m, 0.010m, 2)).rotate(-8deg, 0deg, 0deg)
    let endplate = polymer(roundedBox(0.048m, 0.149m, 0.365m, 0.019m, 3))
    let pipe = satin(torus(0.045m, 0.008m, 24, 6).smooth().rotate(90deg, 0deg, 0deg), "#828176")
    let diffuser = polymer(box(1.29m, 0.102m, 0.046m)).at(0m, 0.360m, 2.03m)
    let tow = enamel(torus(0.031m, 0.007m, 18, 6).rotate(90deg, 0deg, 0deg), safety)
        .at(-0.37m, 0.425m, 2.083m)
    let badge = satin(sableBadge).at(-0.16m, 0.802m, 2.061m)
    let strip = enamel(box(0.71m, 0.019m, 0.013m), flax).at(0m, 0.608m, 2.072m)
    var fairing = [airfoil, holder.at(-0.62m, 1.184m, 1.904m), holder.at(0.62m, 1.184m, 1.904m),
        endplate.at(-0.902m, 1.352m, 1.98m), endplate.at(0.902m, 1.352m, 1.98m), diffuser,
        pipe.at(0.492m, 0.426m, 2.055m), pipe.at(0.61m, 0.426m, 2.055m), tow, badge, strip]
    for i in range(5) {
        fairing = fairing.append(polymer(box(0.022m, 0.064m, 0.11m)).at((i - 2) * 0.23m, 0.315m, 2.01m))
    }
    return merge(fairing)
}

fn stoneGuards() -> Mesh {
    let plate = roundedBox(0.040m, 0.055m, 0.15m, 0.012m, 2)
    var pieces: List<Mesh> = []
    for side in [-1, 1] {
        for i in range(8) {
            let z = -0.67m + i * 0.192m
            let offset = 0.007m * cos(i * 36deg)
            pieces = pieces.append(polymer(plate, "#5a4536").at(side * (0.886m + offset), 0.434m, z))
        }
    }
    return merge(pieces)
}

pub fn dressHeritage(body: Mesh, details: Mesh) -> Mesh {
    return merge([
        body, sideDetail(-1), sideDetail(1), details, rearAerodynamics(), stoneGuards(),
        rearCluster(-1), rearCluster(1), auxiliaryEye(-1), auxiliaryEye(1)
    ])
}

pub const heritageBody = dressHeritage(rallyBody, cabin())

fn rallyTread() -> Mesh {
    let lug = polymer(roundedBox(0.061m, 0.010m, 0.039m, 0.004m, 2), rubberPaint)
    var bands: List<Mesh> = []
    for i in range(28) {
        for side in [-1, 1] {
            let phase = 360deg * i / 28 + side * 2.15deg
            let row = lug.rotate(0deg, side * 28deg, 0deg).at(side * 0.051m, tireRadius - 0.003m, 0m)
                .rotate(phase, 0deg, 0deg)
            bands = bands.append(row)
        }
    }
    return merge(bands).namedPart("tread")
}

fn hubs() -> Mesh {
    let stud = satin(cylinder(0.012m, 0.017m, 8).rotate(0deg, 0deg, 90deg))
    let valve = satin(box(0.018m, 0.010m, 0.029m)).at(0.114m, tireRadius * 0.67, 0m)
    var nodes: List<Mesh> = [valve]
    for side in [-1, 1] {
        for i in range(5) {
            nodes = nodes.append(stud.at(side * 0.123m, tireRadius * 0.145, 0m).rotate(72deg * i, 0deg, 0deg))
        }
    }
    return merge(nodes)
}

pub const heritageWheel = merge([rallyWheel, rallyTread(), hubs()])
pub const HeritageCar = merge([heritageBody,
    heritageWheel.at(-0.92m, tireRadius, -1.28m).namespaceParts("heritage-front-left"),
    heritageWheel.at(0.92m, tireRadius, -1.28m).namespaceParts("heritage-front-right"),
    heritageWheel.at(-0.92m, tireRadius, 1.28m).namespaceParts("heritage-rear-left"),
    heritageWheel.at(0.92m, tireRadius, 1.28m).namespaceParts("heritage-rear-right")
])
