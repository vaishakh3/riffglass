// The Kestrel. The keel lies on the waterline. Its bow points down the negative Z axis.
fn vermilion(m: Mesh) -> Mesh {
    return m.paint("#ee3516").material(0.37, 0.29).clearcoat(0.9, 0.18)
}

fn porcelain(m: Mesh) -> Mesh {
    return m.paint("#fff4d4").material(0.19, 0.33).clearcoat(0.55, 0.24)
}

fn graphite(m: Mesh) -> Mesh {
    return m.paint("#182338").material(0.79, 0.26)
}

fn copper(m: Mesh) -> Mesh {
    return m.paint("#ffac4d").material(0.87, 0.25)
}

fn plasma(m: Mesh) -> Mesh {
    return m.paint("#b3faff").material(0.12, 0.22, "#35fafa")
}

// Build the main hull in one piece. The raised cockpit fits between the two chine rails.
fn fuselage(detail: Int, steps: Int) -> Mesh {
    let shell = loft([
        section(-2.7m, 0.04m, 0.055m, y = 0.34m),
        section(-2.45m, 0.24m, 0.13m, y = 0.33m, exponent = 2.4),
        section(-1.4m, 0.77m, 0.36m, y = 0.32m, exponent = 3.1),
        section(-0.36m, 1.17m, 0.54m, y = 0.36m, exponent = 3.7),
        section(0.54m, 1.33m, 0.65m, y = 0.39m, exponent = 3.4),
        section(1.17m, 1.16m, 0.54m, y = 0.4m, exponent = 3),
        section(1.58m, 0.75m, 0.36m, y = 0.36m, exponent = 3),
        section(1.64m, 0.64m, 0.3m, y = 0.36m)
    ], detail, steps).smooth(64deg)
    let screen = loft([
        section(-1.2m, 0.08m, 0.12m, y = 0.495m),
        section(-0.96m, 0.43m, 0.31m, y = 0.53m),
        section(-0.32m, 0.81m, 0.67m, y = 0.625m),
        section(0.23m, 0.82m, 0.87m, y = 0.67m),
        section(0.48m, 0.78m, 0.84m, y = 0.68m),
        section(0.89m, 0.52m, 0.44m, y = 0.64m),
        section(1.14m, 0.23m, 0.17m, y = 0.625m)
    ], detail, steps).smooth(72deg)
    let crown = torus(0.43m, 0.028m, detail).smooth().scale(0.96, 1.3, 1.02)
        .rotate(90deg, 0deg, 0deg).at(0m, 0.67m, 0.43m)
    let spine = loft([
        section(0.32m, 0.14m, 0.1m, y = 1.065m),
        section(0.57m, 0.16m, 0.16m, y = 1.03m),
        section(1.07m, 0.17m, 0.66m, y = 0.82m),
        section(1.58m, 0.09m, 0.26m, y = 0.565m)
    ], 8, steps).smooth()
    let stripe = loft([
        section(-2.66m, 0.026m, 0.022m, y = 0.368m),
        section(-2.43m, 0.06m, 0.04m, y = 0.39m),
        section(-1.84m, 0.13m, 0.064m, y = 0.46m),
        section(-1.4m, 0.16m, 0.06m, y = 0.49m),
        section(-1.07m, 0.18m, 0.06m, y = 0.525m)
    ], 8, steps)
    return merge([
        vermilion(shell).namedPart("hull"),
        graphite(shell.scale(1.002, 0.62, 1.002).at(0m, 0.01m, 0m)),
        screen.paint("#06202f").material(0.73, 0.135).clearcoat(1, 0.12).namedPart("canopy"),
        copper(crown),
        graphite(spine),
        porcelain(stripe),
        graphite(cylinder(0.18m, 0.41m, detail).smooth().rotate(90deg, 0deg, 0deg).at(0m, 0.345m, 1.61m)),
        plasma(torus(0.127m, 0.018m, detail).smooth().rotate(90deg, 0deg, 0deg).at(0m, 0.345m, 1.82m))
    ])
}

// Each sponson has a hollow-looking turbine, a winglet and a submerged foil.
fn outrigger(side: Float, detail: Int, steps: Int) -> Mesh {
    let pontoon = loft([
        section(-1.61m, 0.028m, 0.035m, y = 0.25m),
        section(-1.19m, 0.21m, 0.23m, y = 0.175m),
        section(-0.55m, 0.29m, 0.275m, y = 0.14m, exponent = 3),
        section(0.61m, 0.35m, 0.39m, y = 0.155m, exponent = 3),
        section(1.28m, 0.42m, 0.4m, y = 0.17m, exponent = 3),
        section(1.98m, 0.21m, 0.17m, y = 0.12m, exponent = 3)
    ], detail, steps).smooth(70deg)
    let pod = loft([
        section(0.04m, 0.16m, 0.18m, y = 0.31m),
        section(0.65m, 0.46m, 0.39m, y = 0.43m),
        section(1.28m, 0.54m, 0.51m, y = 0.48m),
        section(1.71m, 0.44m, 0.42m, y = 0.5m)
    ], detail, steps).smooth(61deg)
    let fin = extrude([
        point2(0.36m, 1.37m), point2(0.26m, 1.96m), point2(0.96m, 1.81m),
        point2(1.25m, 1.66m), point2(1.25m, 1.54m), point2(0.73m, 1.21m)
    ], 0.052m).rotate(90deg, 0deg, 90deg - side * 12deg).at(side * 0.092m, 0m, 0m)
    let ring = torus(0.185m, 0.036m, detail).smooth().rotate(90deg, 0deg, 0deg)
    let hub = cylinder(0.181m, 0.165m, detail).smooth().rotate(90deg, 0deg, 0deg)
    return merge([
        porcelain(pontoon), graphite(pontoon.scale(1.03, 0.69, 0.91).at(0m, -0.026m, 0.11m)),
        vermilion(pod), graphite(fin), vermilion(fin.scale(1, 0.94, 0.80).at(side * 0.018m, 0.067m, 0.328m)),
        copper(ring.at(0m, 0.5m, 1.697m)),
        graphite(hub.at(0m, 0.5m, 1.72m)),
        plasma(ring.scale(0.76, 0.76, 0.48).at(0m, 0.5m, 1.805m)),
        graphite(hub.scale(0.45, 0.45, 0.9).at(0m, 0.5m, 1.79m)),
        plasma(box(0.018m, 0.029m, 0.96m).at(side * 0.164m, 0.2m, 0.59m)),
        graphite(box(0.08m, 0.48m, 0.28m).at(0m, -0.19m, 0.41m)),
        copper(box(0.59m, 0.038m, 0.19m).at(0m, -0.43m, 0.41m))
    ]).at(side * 1.165m, 0m, 0m)
}

fn chines(side: Float, steps: Int) -> Mesh {
    let spar = loft([
        section(-0.93m, 0.09m, 0.045m, x = side * 0.33m, y = 0.4m),
        section(-0.22m, 0.73m, 0.1m, x = side * 0.71m, y = 0.36m, exponent = 4),
        section(0.28m, 0.78m, 0.104m, x = side * 0.815m, y = 0.33m, exponent = 3),
        section(0.57m, 0.25m, 0.07m, x = side * 1.05m, y = 0.31m)
    ], 8, steps).smooth(55deg)
    var parts = [
        porcelain(spar),
        graphite(box(0.95m, 0.07m, 0.33m).rotate(0deg, side * -12deg, 0deg).at(side * 0.82m, 0.305m, 1.11m)),
        copper(box(0.75m, 0.052m, 0.064m).rotate(0deg, side * -12deg, 0deg).at(side * 0.81m, 0.345m, 1m)),
        graphite(box(0.88m, 0.068m, 0.04m).rotate(0deg, side * -28deg, 0deg).at(side * 0.82m, 0.11m, -0.56m)),
        plasma(box(0.041m, 0.046m, 0.62m).rotate(0deg, side * 11deg, 0deg).at(side * 0.46m, 0.365m, -1.12m))
    ]
    if steps == 1 { return merge(parts) }
    for i in range(5) {
        let vent = box(0.19m, 0.054m, 0.042m).rotate(0deg, side * 14deg, 0deg)
        parts = parts.append(graphite(vent.at(side * 0.36m, 0.68m - 0.016m * i, 0.715m + 0.096m * i)))
    }
    return merge(parts)
}

pub asset Kestrel(detail: Int = 24, steps: Int = 3) -> Mesh {
    return merge([fuselage(detail, steps), chines(-1, steps), chines(1, steps), outrigger(-1, detail, steps), outrigger(1, detail, steps)])
}
