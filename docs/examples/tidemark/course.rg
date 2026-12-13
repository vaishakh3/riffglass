// The tidal station in Caldera Strait. Everything is drawn in meters.
// The ferries, turbines and racing gates use the same enamel and marker lights.
fn enamel(mesh: Mesh) -> Mesh {
    return mesh.paint("#f7dec2")
}

fn carbon(mesh: Mesh) -> Mesh {
    return mesh.paint("#1c3440")
}

fn signal(mesh: Mesh) -> Mesh {
    return mesh.paint("#fe5020").material(0.1, 0.68, "#ac2006")
}

fn mint(mesh: Mesh) -> Mesh {
    return mesh.paint("#1fffee").material(0, 0.3, "#18fff9")
}

fn jetty(x: Length) -> Mesh {
    return merge([
        carbon(cylinder(0.69m, 1.3m, 8)),
        enamel(cylinder(0.55m, 1.06m, 8).at(0m, 0.7m, 0m)),
        signal(cylinder(0.61m, 0.32m, 8).at(0m, 0.75m, 0m)),
        carbon(cylinder(0.53m, 0.2m, 8).at(0m, 1.3m, 0m)),
        mint(cylinder(0.44m, 0.17m, 8).at(0m, 1.49m, 0m))
    ]).at(x, 0m, 0m)
}

pub asset Checkpoint(finish: Bool = false) -> Mesh {
    let hoop = torus(3.66m, 0.18m, 32).rotate(90deg, 0deg, 0deg).at(0m, 0.68m, 0m)
    let strip = torus(3.51m, 0.104m, 32).rotate(90deg, 0deg, 0deg).at(0m, 0.68m, 0.17m)
    let marker = box(0.7m, 0.53m, 0.64m)
    var parts = [jetty(-3.66m), jetty(3.66m), carbon(hoop), mint(strip)]
    for i in range(7) {
        let angle = i * 22.5deg - 67.5deg
        let grip = marker.at(0m, 3.74m, 0m).rotate(0deg, 0deg, angle).at(0m, 0.68m, 0m)
        if finish { parts = parts.append(enamel(grip)) }
        else { parts = parts.append(signal(grip)) }
    }
    if finish {
        parts = parts.append(signal(torus(4.06m, 0.13m, 32).rotate(90deg, 0deg, 0deg).at(0m, 0.68m, 0m)))
    }
    return merge(parts)
}

pub asset Generator() -> Mesh {
    let pedestal = revolve([
        point2(0m, -1m), point2(3.2m, -1m), point2(3.2m, 1.2m),
        point2(2.1m, 1.8m), point2(1.92m, 3m), point2(1.17m, 3.7m),
        point2(0.73m, 6.5m), point2(0.41m, 16.3m), point2(0m, 16.3m)
    ], 16).smooth()
    let housing = loft([
        section(-2.9m, 0.43m, 0.64m, y = 16.48m),
        section(-1.07m, 1.8m, 1.69m, y = 16.2m, exponent = 3.4),
        section(0.42m, 1.62m, 1.59m, y = 16.2m, exponent = 3),
        section(0.83m, 1.32m, 1.32m, y = 16.2m)
    ], 12, 2).smooth()
    return merge([
        enamel(pedestal),
        carbon(cylinder(3.27m, 1.24m, 16).at(0m, 0.24m, 0m)),
        signal(cylinder(2.3m, 0.63m, 16).at(0m, 2.4m, 0m)),
        carbon(cylinder(2.23m, 0.19m, 16).at(0m, 3.05m, 0m)),
        signal(cylinder(0.84m, 0.34m, 16).at(0m, 6.39m, 0m)),
        carbon(housing),
        enamel(housing.scale(1.003, 0.92, 0.78).at(0m, 1.4m, -0.1m)),
        signal(box(0.08m, 1.62m, 0.08m).at(0m, 17.65m, -1.52m))
    ])
}

pub asset Rotor() -> Mesh {
    let blade = extrude([
        point2(-0.14m, 0.38m), point2(-0.53m, 1.72m), point2(-0.6m, 3.17m),
        point2(0.56m, 8.8m), point2(0.72m, 8.83m), point2(0.34m, 1.46m),
        point2(0.13m, 0.42m)
    ], 0.15m).rotate(0deg, -16deg, 0deg)
    let tip = box(0.32m, 0.68m, 0.18m).rotate(0deg, -16deg, -8deg).at(0.533m, 8.33m, 0.142m)
    var vanes = [
        enamel(cylinder(0.73m, 0.4m, 16).rotate(90deg, 0deg, 0deg)),
        signal(cylinder(0.58m, 0.5m, 16).rotate(90deg, 0deg, 0deg).at(0m, 0m, 0.15m))
    ]
    for i in range(3) {
        vanes = vanes.append(enamel(blade.rotate(0deg, 0deg, i * 120deg)))
        vanes = vanes.append(signal(tip.rotate(0deg, 0deg, i * 120deg)))
    }
    return merge(vanes)
}

// The sun cuts across columns of basalt. Cut the tops at different heights.
pub asset Breakwater(seed: Int) -> Mesh {
    var columns = [box(14m, 2.1m, 28m).paint("#7a4f4b")]
    for i in range(28) {
        let x = (seeded(seed, i) - 0.5) * 16m
        let z = (seeded(seed + 51, i) - 0.5) * 39m
        let y = (1.3 + 8.2 * seeded(seed + 42, i)) * 1m
        let r = (1.1 + 3.3 * seeded(seed + 11, i)) * 1m
        let angle = seeded(seed + 81, i) * 34deg
        let block = cylinder(r, y + 1m, 6).rotate(0deg, angle, 0deg)
        let edge = cylinder(r * 1.002, 0.26m, 6).rotate(0deg, angle, 0deg)
        var tint = "#976055"
        if i % 3 == 0 { tint = "#784749" }
        if i % 3 == 2 { tint = "#bc7150" }
        columns = columns.append(block.at(x, (y - 1m) * 0.5, z).paint(tint))
        columns = columns.append(edge.at(x, y - 0.09m, z).paint("#e79858"))
        columns = columns.append(edge.scale(1, 1.16, 1).at(x, y * 0.69, z).paint("#613e48"))
    }
    return merge(columns)
}

// A rail viaduct between the two settlements.
pub asset Viaduct() -> Mesh {
    var pieces = [
        carbon(box(96m, 0.85m, 4.6m).at(0m, 10.5m, 0m)),
        enamel(box(96m, 0.76m, 4.8m).at(0m, 11.23m, 0m)),
        signal(box(96m, 0.15m, 4.9m).at(0m, 11.15m, 0m))
    ]
    for i in range(2) {
        let side = i * 2 - 1
        let beam = extrude([
            point2(14.1m, -1m), point2(16m, -1m), point2(16m, 4m),
            point2(20m, 10.2m), point2(17.8m, 10.2m), point2(15.1m, 6m),
            point2(11.5m, 10.2m), point2(9.6m, 10.2m), point2(14.1m, 4m)
        ], 3.1m).rotate(0deg, i * 180deg, 0deg)
        pieces = pieces.append(enamel(beam))
        pieces = pieces.append(carbon(box(3.7m, 3m, 4.2m).at(side * 15m, 0.4m, 0m)))
        pieces = pieces.append(signal(box(3.7m, 0.5m, 4.3m).at(side * 15m, 1.6m, 0m)))
        pieces = pieces.append(enamel(beam.at(side * 15m, 0m, 0m)))
    }
    for i in range(24) {
        pieces = pieces.append(carbon(box(0.13m, 1.1m, 0.14m).at((i - 12) * 4m, 12.1m, 2.4m)))
    }
    return merge(pieces.append(enamel(box(96m, 0.092m, 0.09m).at(0m, 12.64m, 2.4m))))
}

pub asset Train() -> Mesh {
    let car = loft([
        section(-4.6m, 1.7m, 1.1m),
        section(-4.25m, 2.3m, 2.15m, exponent = 3),
        section(4.25m, 2.3m, 2.15m, exponent = 3),
        section(4.6m, 1.7m, 1.1m)
    ], 12).smooth().rotate(0deg, 90deg, 0deg)
    var units = [carbon(box(46m, 0.36m, 2m).at(0m, -0.98m, 0m))]
    for i in range(5) {
        let x = (i - 2) * 9.4m
        units = units.append(signal(car.at(x, 0m, 0m)))
        units = units.append(carbon(car.scale(1.005, 0.5, 1.016).at(x, 0.16m, 0m)))
        for j in range(5) {
            units = units.append(box(1.33m, 0.49m, 2.369m).at(x + (j - 2) * 1.59m, 0.16m, 0m).paint("#fbd5a6"))
        }
    }
    return merge(units)
}

pub asset Port() -> Mesh {
    var buildings = [
        carbon(cylinder(20m, 4m, 24)),
        enamel(cylinder(20.15m, 0.66m, 24).at(0m, 2.21m, 0m)),
        signal(cylinder(20.1m, 0.38m, 24).at(0m, 1.62m, 0m))
    ]
    for i in range(19) {
        let a = 137.508deg * i
        let x = sqrt(i) * 3.61m * cos(a)
        let z = sqrt(i) * 3.61m * sin(a)
        let h = 3m + 15m * seeded(64, i)
        let r = 1.61m + 1.41m * seeded(15, i)
        let tower = cylinder(r, h, 10)
        buildings = buildings.append(carbon(tower.at(x, 2m + h * 0.5, z)))
        for j in range(6) {
            let rim = cylinder(r * 1.13, h * 0.08, 10)
            buildings = buildings.append(enamel(rim.at(x, 2m + h * (1 - 0.18 * j), z)))
        }
        if i % 4 == 0 {
            buildings = buildings.append(signal(cylinder(0.11m, 5m, 6).at(x, 4m + h, z)))
        }
    }
    return merge(buildings)
}

const islands = Breakwater(3)
const shore = Breakwater(29)
const basalt = sheet(130m, 410m, 20, 54).raised(48m, 9, 302, 4, true).paint("#9f6862")
const outcrop = sheet(130m, 410m, 24, 51).raised(58m, 8, 34, 4, true).paint("#634455")
const terminal = Port()
const bridge = Viaduct()
const express = Train()

pub fn coast(tick: Int) -> List<Node3D> {
    return [
        object3d("viaduct", bridge, point3(0m, 0m, -91m)),
        object3d("train", express, point3(sin(0.36deg * tick - 85deg) * 69m, 12.83m, -91m)),
        object3d("port", terminal, point3(39m, 0m, -89m), yaw = 107deg),
        object3d("harbour", terminal, point3(-41m, 0m, -195m), scale = 1.17),
        object3d("bay", terminal, point3(-42m, 0m, 34m), yaw = 17deg),
        object3d("ferry", terminal, point3(3m, 0m, -331m), yaw = 58deg),
        object3d("coast", basalt, point3(-103m, -19m, -142m)),
        object3d("rim", outcrop, point3(103m, -22m, -123m)),
        object3d("ridge", outcrop, point3(0m, -22m, -426m), yaw = 90deg),
        object3d("hill", basalt, point3(0m, -18m, 126m), yaw = 90deg),
        object3d("knoll", shore, point3(25m, 0m, 28m), yaw = 12deg),
        object3d("breakwater", islands, point3(-25m, 0m, -9m)),
        object3d("point", shore, point3(27m, 0m, -41m), yaw = -18deg),
        object3d("western", islands, point3(-28m, 0m, -90m), yaw = 17deg, scale = 1.14),
        object3d("eastern", islands, point3(27m, 0m, -141m), yaw = 14deg),
        object3d("peninsula", shore, point3(-25m, 0m, -155m), yaw = -6deg),
        object3d("spit", islands, point3(26m, 0m, -206m)),
        object3d("delta", shore, point3(-27m, 0m, -256m), yaw = 12deg),
        object3d("beach", islands, point3(25m, 0m, -281m), yaw = -14deg)
    ]
}

const Wisp = loft([
    section(-0.5m, 0.073m, 0.13m),
    section(-0.23m, 0.62m, 0.81m, 0.09m),
    section(-0.03m, 1m, 1m, -0.06m),
    section(0.5m, 0.041m, 0.1m)
], 4)

// Tapered sheets in the spray fan break into small, uneven streaks.
pub asset Spindrift(seed: Int) -> Mesh {
    let froth = loft([
        section(1.75m, 1.98m, 0.017m),
        section(2.3m, 2.53m, 0.011m),
        section(3.6m, 0.13m, 0.014m)
    ], 8).at(0m, 0.023m, 0m)
    var spray = [froth.paint("#57edec").opacity(0.19)]
    for i in range(2) {
        let side = i * 2 - 1
        let rail = loft([
            section(1.21m, 0.19m, 0.026m, y = 0.056m),
            section(2.1m, 0.39m, 0.08m, x = side * 0.16m, y = 0.085m),
            section(3.36m, 0.056m, 0.053m, x = side * 0.46m, y = 0.025m)
        ], 6, 2).at(side * 1.16m, 0m, 0m)
        spray = spray.append(rail.paint("#aafff9").material(0, 0.6, "#4ea3a2").opacity(0.6))
        for j in range(24) {
            let k = i * 29 + j
            let q = seeded(seed, k)
            let v = seeded(seed + 59, k)
            let x = side * (1.03m + q * (0.37m + 0.82m * v))
            let streak = Wisp.scale(0.022 + v * 0.069, 0.014 + 0.04 * q, 0.21 + 0.81 * v)
            let h = 0.053m + (0.072 - v * 0.11) * 1m
            let seam = streak.rotate(0deg, side * (5deg + v * 11deg), 0deg).at(x, h, 1.51m + 1.57m * q)
            spray = spray.append(seam.paint("#abfffe").material(0, 0.5, "#6ba4a4").opacity(0.73))
            let drop = Wisp.scale(0.021, 0.032, 0.088).rotate((v - 0.5) * 57deg, side * 19deg, 26deg)
            let bead = drop.at(x, 0.11m + v * 0.45m, 1.63m + q * 1.73m)
            spray = spray.append(bead.paint("#dcfffc").material(0, 0.2, "#95cece"))
        }
    }
    return merge(spray)
}

pub asset Wash(seed: Int, alpha: Float) -> Mesh {
    var pieces = [Wisp.scale(1.83, 0.008, 1.2).paint("#6cf7ea").opacity(alpha * 0.27)]
    for i in range(2) {
        let side = i * 2 - 1
        let froth = loft([
            section(-0.4m, 0.084m, 0.012m),
            section(0.1m, 0.29m, 0.067m, x = side * 0.06m),
            section(0.7m, 0.089m, 0.027m, x = side * 0.14m)
        ], 5).at(side * 1.13m, 0.029m, 0.1m)
        pieces = pieces.append(froth.paint("#aafff9").material(0, 0.7, "#63a4a4").opacity(alpha))
        for j in range(6) {
            let q = seeded(seed, i * 6 + j)
            let v = seeded(seed + 157, i * 6 + j)
            let x = side * (0.55m + q * 0.85m)
            let fleck = Wisp.scale(0.029 + v * 0.074, 0.01 + 0.024 * q, 0.21 + 0.77 * q)
                .rotate(2deg, side * (3deg + 11deg * v), 0deg).at(x, 0.027m + q * 0.019m, v * 0.75m - 0.22m)
            pieces = pieces.append(fleck.paint("#d3fffc").material(0, 0.7, "#a1c5c5").opacity(alpha * 1.19))
        }
    }
    return merge(pieces)
}

pub asset Afterglow() -> Mesh {
    let shape = loft([
        section(0m, 0.19m, 0.19m),
        section(0.14m, 0.18m, 0.18m),
        section(0.42m, 0.086m, 0.086m),
        section(0.61m, 0.056m, 0.056m),
        section(0.88m, 0.008m, 0.008m)
    ], 8)
    let burn = merge([
        shape.paint("#bdf9ff").material(0, 0.2, "#bdf9ff"),
        shape.scale(1.65, 1.65, 1.32).paint("#00deff").material(0, 0.2, "#00efff").opacity(0.49),
        shape.scale(2.37, 2.37, 1.67).paint("#00bbff").material(0, 0.2, "#00beff").opacity(0.18)
    ])
    return merge([
        burn.at(-1.165m, 0.5m, 1.816m),
        burn.at(1.165m, 0.5m, 1.816m),
        burn.scale(1.22, 1.22, 1.18).at(0m, 0.345m, 1.831m)
    ])
}
