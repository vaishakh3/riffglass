use "alpine.rg"
use "hare.rg"

// The first delivery is straight ahead. The next two are a sweeping left.
const line: List<Float> = [0, -4.3, -5.8, 2.7, 5.7, -3.3, -6, 2.6, 5.4]
pub const end = -118m
pub const start = snowLine(0m, 138m)

pub fn east(i: Int) -> Length {
    match line.at(i) {
        Some(x) { return x * 1m }
        None { return 0m }
    }
}
pub fn hillZ(i: Int) -> Length {
    if i >= 9 { return end }
    return 118m - i * 27m
}
pub fn air(i: Int) -> Bool {
    return i < 9 && i % 3 == 2
}

fn pole(side: Int, color: String, ink: String) -> Mesh {
    let foot = cylinder(0.119m, 1.476m, 8).paint("#193959").at(0m, -0.333m, 0m)
    let mast = cylinder(0.061m, 2.83m, 8).paint("#743128").at(0m, 1.443m, 0m)
    let band = cylinder(0.073m, 0.396m, 8).paint(color)
    let cap = sphere(0.136m, 10).paint("#ffad37").material(emissive = "#ff9014").at(0m, 2.883m, 0m)
    let flag = extrude([
        point2(-0.384m, -0.86m), point2(0.384m, -0.86m), point2(0.384m, 0.752m),
        point2(0.312m, 0.85m), point2(-0.312m, 0.85m), point2(-0.384m, 0.752m)
    ], 0.051m).paint(color)
    let edge = box(0.776m, 0.084m, 0.065m).paint(ink).at(0m, -0.646m, 0m)
    let cue = box(0.478m, 0.159m, 0.066m).paint(ink)
    let upper = cue.rotate(0deg, 0deg, side * 39deg).at(0m, 0.245m, 0m)
    let lower = cue.rotate(0deg, 0deg, -side * 39deg).at(0m, -0.012m, 0m)
    let banner = merge([flag, edge, upper, lower]).at(0.421m * side, 1.91m, 0m)
    return merge([foot, mast, band.at(0m, 0.734m, 0m), band.at(0m, 1.617m, 0m), band.at(0m, 2.429m, 0m), cap, banner])
}

pub input Gate: Mesh = merge([pole(-1, "#0e7996", "#c7fffa").at(-2.17m, 0m, 0m),
    pole(1, "#0e7996", "#c7fffa").at(2.17m, 0m, 0m)])
pub input AirGate: Mesh = merge([pole(-1, "#ec3225", "#fff196").at(-2.17m, 0m, 0m),
    pole(1, "#ec3225", "#fff196").at(2.17m, 0m, 0m)])
const gold = torus(0.811m, 0.073m, 32, 7).rotate(90deg, 0deg, 0deg)
    .paint("#ff9821").material(0.33, 0.32, "#ff9903", 1.31)
const border = torus(0.884m, 0.091m, 32, 7).rotate(90deg, 0deg, 0deg).paint("#bb3723").at(0m, 0m, -0.103m)
pub input Parcel: Mesh = merge([gold, border, letter().scale(4.44, 4.44, 4.44)])

fn plume(side: Int) -> Mesh {
    let bar = roundedBox(0.82m, 0.22m, 0.138m, 0.062m, 1).paint("#ffcb28")
        .material(emissive = "#ffad13", emissiveStrength = 0.866)
    return merge([bar.at(side * 1.245m, 0.068m, 0m), bar.scale(0.8, 1, 1).at(side * 1.051m, -0.191m, 0m),
        bar.scale(0.61, 1, 1).at(side * 0.886m, -0.45m, 0m)]).rotate(0deg, 0deg, side * 17deg)
}
pub input Wing: Mesh = merge([Parcel, plume(-1), plume(1)])

fn crossbar() -> Mesh {
    let sign = box(19.4m, 1.48m, 0.264m).paint("#9a1925").at(0m, 5.35m, 0m)
    let lettering = textMesh("RIMEPOST", 0.81m, 0.039m, tracking = 0.17m).paint("#ffe4af").at(0m, 5.35m, 0.143m)
    let pipe = cylinder(0.224m, 7.1m, 10).paint("#203d61").at(9.545m, 2.345m, 0m)
    let ice = box(19.54m, 0.237m, 0.405m).paint("#fff8ea").at(0m, 6.101m, 0m)
    let flag = box(0.945m, 0.931m, 0.129m).rotate(0deg, 0deg, 45deg).paint("#ffa118").at(6.21m, 5.35m, 0.1m)
    return merge([sign, lettering, pipe, pipe.at(-19.09m, 0m, 0m), ice, flag, flag.at(-12.42m, 0m, 0m)])
}
pub input Finish: Mesh = crossbar()

pub fn posts(at: Point3, next: Int, tick: Int) -> List<Node3D> {
    var nodes: List<Node3D> = []
    for i in range(9) {
        let z = hillZ(i)
        if z < at.z + 12m && z > at.z - 87m {
            let site = snowLine(east(i), z)
            let phase = tick * 6deg + i * 67deg
            var pole = Gate
            var packet = Parcel
            var level = 1.19m
            if air(i) {
                pole = AirGate
                packet = Wing
                level = 2.31m
            }
            nodes = nodes.append(object3d("gate" + text(i), pole, site))
            if i >= next {
                // Fold the letter into Pip's hand in the last metres of a delivery.
                let gap = (at.z - z) / 1m
                var fold = 0.0
                if gap < 2.35 && abs((at.x - site.x) / 1m) < 2.17 && (!air(i) || at.y - site.y > 0.32m) {
                    let t = clamp(1 - gap / 2.35, 0, 1)
                    fold = t * t * (3 - 2 * t)
                }
                let from = site.add(point3(0m, level + 0.092m * sin(phase), 0m))
                let center = from.mix(at.add(point3(0.427m, 0.767m, -0.15m)), fold)
                nodes = nodes.append(object3d("delivery" + text(i), packet, center,
                    yaw = 18deg * sin(phase) + fold * 114deg, pitch = -9deg, scale = 1 - fold * 0.819))
            }
        }
    }
    if at.z - end < 101m { nodes = nodes.append(object3d("finish", Finish, snowLine(0m, end))) }
    return nodes
}
