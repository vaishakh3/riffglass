// Stucco, tile and cypress on the western promontory.
fn warm(m: Mesh) -> Mesh {
    return m.paint("#a53722").material(0, 0.74, "#d04723", 0.22)
}

fn stone(m: Mesh, color: String) -> Mesh {
    return m.paint(color).material(0, 0.98, color, 0.163)
}

fn shutter(x: Length, y: Length, open: Bool) -> Mesh {
    let frame = box(0.197m, 0.366m, 0.048m).at(x, y, 0.56m)
    if open { return frame.paint("#ffae43").material(0, 1, "#ffb54b", 2.7) }
    return frame.paint("#19455c")
}

fn house(color: String, lit: Bool) -> Mesh {
    let wall = stone(box(1.348m, 3.77m, 1.114m).at(0m, 0.115m, 0m), color)
    let gable = extrude([point2(-0.674m, 0m), point2(0.674m, 0m), point2(0m, 0.357m)], 1.112m)
    let half = warm(box(0.874m, 0.088m, 1.312m)).rotate(0deg, 0deg, -28deg).at(0.369m, 2.187m, 0m)
    let west = shutter(0m, 1.492m, lit).rotate(0deg, 90deg, 0deg).at(0.122m, 0m, 0m)
    return merge([wall, stone(gable.at(0m, 2m, 0m), color),
        half, half.rotate(0deg, 180deg, 0deg),
        stone(box(0.183m, 0.804m, 0.176m), color).at(-0.432m, 2.145m, -0.155m),
        warm(box(0.211m, 0.087m, 0.212m)).at(-0.432m, 2.537m, -0.155m),
        shutter(-0.371m, 1.497m, false), shutter(0m, 1.497m, lit),
        shutter(0.371m, 1.497m, false), shutter(-0.371m, 0.79m, !lit),
        shutter(0.371m, 0.79m, false), shutter(0m, 0.578m, false).scale(1, 1.34, 1),
        stone(box(1.384m, 0.06m, 1.178m).at(0m, 1.165m, 0m), "#f8c286"),
        west, west.rotate(0deg, 180deg, 0deg)]).castsShadow(false)
}

input ochre: Mesh = house("#ff934e", false)
input white: Mesh = house("#ffe3bc", true)
input rose: Mesh = house("#f46c53", true)
input blue: Mesh = house("#759da9", false)
fn villa(i: Int) -> Mesh {
    if i % 4 == 0 { return white }
    if i % 4 == 1 { return ochre }
    if i % 4 == 2 { return rose }
    return blue
}

input cypress: Mesh = merge([
    cylinder(0.071m, 1.69m, 7).paint("#493331").at(0m, 0.811m, 0m),
    sphere(0.256m, 10).scale(0.76, 4.19, 1).at(0m, 1.541m, 0m).smooth().paint("#0c4643"),
    cone(0.148m, 1.523m, 8).at(0m, 2.042m, 0m).smooth(52deg).paint("#104c48")
]).castsShadow(false)

fn drum() -> Mesh {
    let window = box(0.172m, 0.64m, 0.09m).paint("#17344a").at(0m, 2.31m, 0.738m)
    return merge(range(10).map(i => window.rotate(0deg, 36deg * i, 0deg)))
}
input dome: Mesh = merge([
    stone(cylinder(0.73m, 4.97m, 16).at(0m, 0.493m, 0m), "#ffffdb"), drum(),
    stone(cylinder(0.782m, 0.098m, 24).at(0m, 2.886m, 0m), "#fff4c8"),
    warm(cylinder(0.822m, 0.081m, 24)).at(0m, 2.944m, 0m),
    sphere(0.764m, 24).paint("#278b98").smooth().scale(1, 1.185, 1).at(0m, 2.948m, 0m),
    stone(cylinder(0.13m, 0.51m, 12).at(0m, 3.935m, 0m), "#ffdeac"),
    sphere(0.163m, 10).paint("#29414b").at(0m, 4.17m, 0m),
    cylinder(0.022m, 0.43m, 6).paint("#223341").at(0m, 4.422m, 0m),
    sphere(0.055m, 8).paint("#fa9838").at(0m, 4.655m, 0m)
]).castsShadow(false)

input wharf: Mesh = stone(box(15.69m, 1m, 3.629m), "#ae7465").castsShadow(false)
input rise: Mesh = stone(box(14.54m, 2.4m, 8m), "#9e6c61").castsShadow(false)

fn block(i: Int, j: Int) -> List<Node3D> {
    let choice = i + j * 23
    let x = (i * 1.424 - 10.86 - 2.412 * j) * 1m
    let z = -10m - j * 3.7m + 0.7m * seeded(72, choice)
    let high = (10 - i) * 0.073 + 0.14 * j
    let h = 0.515 + 0.321 * seeded(118, choice) + high * 0.3
    let elevation = -1.104m + 1.095m * j + high * 0.6m
    let n = text(choice)
    let homes = [object3d("home" + n, villa((i * 3 + j) % 4),
        point3(x, elevation, z), scale = h, yaw = -22deg + 47deg * seeded(74, choice))]
    if choice % 3 == 1 { return homes }
    return homes.append(object3d("cedar" + n, cypress, point3(x - 0.63m, elevation - 0.35m, z + 0.28m),
        scale = 0.69 + seeded(887, choice) * 0.57))
}
input fender: Mesh = merge([
    cylinder(0.078m, 0.943m, 8).paint("#5a3730"),
    cylinder(0.098m, 0.099m, 8).at(0m, 0.369m, 0m).paint("#edd1a6"),
    box(0.971m, 0.065m, 0.242m).at(-0.477m, 0.166m, 0m).paint("#e09052"),
    torus(0.127m, 0.036m, 12, 6).rotate(90deg, 0deg, 0deg)
        .at(-0.455m, -0.051m, 0.052m).paint("#263040")
]).castsShadow(false)
input hollow: Mesh = merge([
    cylinder(0.273m, 0.055m, 12).rotate(90deg, 0deg, 0deg).paint("#292238"),
    box(0.537m, 0.73m, 0.054m).at(0m, -0.38m, 0m).paint("#292238")
]).castsShadow(false)
pub fn coast() -> List<Node3D> {
    var village = [
        object3d("pier", wharf, point3(-8.231m, -0.894m, -10.019m)),
        object3d("hill", rise, point3(-10.712m, -0.716m, -15.934m)),
        object3d("cupola", dome, point3(-6.067m, 0.264m, -11.823m), yaw = 12deg),
        object3d("grove01", cypress, point3(-5.02m, -0.412m, -11.07m), scale = 1.195),
        object3d("grove02", cypress, point3(-4.617m, -0.515m, -11.383m), scale = 0.969)
    ]
    for i in range(8) {
        village = village.concat(block(i, 0)).concat(block(i, 1))
    }
    for i in range(12) {
        village = village.append(object3d("post" + text(i), fender, point3(-0.394m - i * 0.939m, -0.582m, -8.119m)))
    }
    for i in range(9) {
        village = village.append(object3d("arch" + text(i), hollow, point3(-3.79m - i * 1.324m, 0.064m, -11.93m)))
    }
    return village
}
