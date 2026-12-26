use "car.rg"
use "heritage-car.rg"

// The staggered rear braces clear each other behind the seat backs.
// The roof ends above the braces to expose the sloping rear screen.
fn bar(a: Point3, b: Point3, radius: Length, color: String) -> Mesh {
    return curve3d([a, b]).tube(radius, 8, 1, 1).smooth().paint(color).material(0.28, 0.41)
}

fn cockpit() -> Mesh {
    let trim = "#20252a"
    let cage = "#e5ccaa"
    let frame = "#d65b19"
    var items = [
        roundedBox(1.34m, 0.11m, 1.96m, 0.035m).at(0m, 0.947m, 0.22m).paint(trim),
        bar(point3(-0.61m, 1.024m, 1.506m), point3(0.61m, 1.024m, 1.506m), 0.022m, trim),
        bar(point3(-0.54m, 1.326m, 0.38m), point3(0.54m, 1.326m, 0.38m), 0.024m, cage),
        bar(point3(-0.34m, 1.192m, 1.238m), point3(0.24m, 1.097m, 1.398m), 0.011m, trim),
        bar(point3(-0.17m, 1.024m, 1.52m), point3(-0.05m, 1.149m, 1.324m), 0.014m, trim)
    ]
    for d in [-1, 1] {
        let shoulder = point3(d * 0.546m, 1.326m, 0.38m)
        let roofFront = point3(d * 0.605m, 1.384m, -0.48m)
        let roofRear = point3(d * 0.598m, 1.402m, 0.47m)
        let corner = point3(d * 0.603m, 0.966m, 1.513m)
        items = items.concat([
            bar(shoulder, point3(d * 0.595m, 0.98m, 0.38m), 0.024m, cage),
            bar(shoulder, point3(-d * 0.48m, 0.98m, 0.81m + d * 0.07m), 0.021m, cage),
            bar(shoulder, point3(d * 0.48m, 0.98m, 1.17m), 0.024m, cage),
            sphere(0.041m, 12, 8).smooth().paint(frame).at(d * 0.617m, 1.217m, 1.137m),
            sphere(0.041m, 12, 8).smooth().paint(frame).at(d * 0.598m, 1.402m, 0.47m),
            sphere(0.041m, 12, 8).smooth().paint(frame).at(d * 0.605m, 1.384m, -0.48m),
            bar(roofFront, roofRear, 0.033m, frame),
            bar(roofFront, point3(d * 0.69m, 0.976m, -1.01m), 0.041m, frame),
            bar(roofRear, point3(d * 0.617m, 1.217m, 1.137m), 0.041m, frame),
            bar(point3(d * 0.617m, 1.217m, 1.137m), corner, 0.041m, frame),
            bar(point3(d * 0.708m, 0.976m, -1.01m), point3(d * 0.712m, 0.976m, 0.49m), 0.021m, trim),
            bar(point3(d * 0.712m, 0.976m, 0.49m), corner, 0.022m, trim),
            roundedBox(0.076m, 0.44m, 0.086m, 0.018m).rotate(0deg, 0deg, d * 7deg).at(d * 0.684m, 1.177m, 0.235m).paint(trim),
            roundedBox(0.425m, 0.37m, 0.115m, 0.049m).at(d * 0.306m, 1.004m, 0.178m).paint("#101317"),
            roundedBox(0.226m, 0.174m, 0.142m, 0.047m).at(d * 0.306m, 1.23m, 0.189m).paint(trim),
            box(0.053m, 0.19m, 0.011m).at(d * 0.424m, 1.094m, 0.238m).paint("#e53815")
        ])
    }
    return merge(items).namedPart("cockpit")
}

pub const glazedHeritageBody = dressHeritage(coupeBody(true), heritageCabin(cockpit()))
