use "alpine.rg"
use "hare.rg"

// Two continuous cables climb northeast at the same grade as the mountainside.
fn gondola() -> Mesh {
    let hull = roundedBox(2.194m, 1.97m, 1.92m, 0.315m, 2).paint("#d52723")
    let skirt = roundedBox(2.013m, 0.381m, 1.756m, 0.19m, 2).paint("#2f3046").at(0m, -0.853m, 0m)
    let glass = roundedBox(2.243m, 0.907m, 1.964m, 0.24m, 2)
        .paint("#143d5a").material(0.21, 0.246).at(0m, 0.199m, 0m)
    let hat = roundedBox(2.336m, 0.234m, 2.021m, 0.104m, 2).paint("#fff6e6").at(0m, 0.99m, 0m)
    let stripe = roundedBox(2.242m, 0.115m, 1.961m, 0.056m, 1).paint("#ffae14").at(0m, -0.26m, 0m)
    let frame = box(0.116m, 1.3m, 1.984m).paint("#9b1923")
    let doors = merge([frame.at(-0.52m, 0.302m, 0m), frame.at(0.52m, 0.302m, 0m)])
    let side = box(2.27m, 1.029m, 0.086m).paint("#cb2325").at(0m, 0.25m, 0m)
    let tag = letter().scale(2.12, 2.12, 2.12).at(0m, -0.559m, 0.968m)
    let pole = box(0.119m, 1.61m, 0.15m).paint("#142639").at(0m, 1.762m, 0m)
    let grip = box(0.67m, 0.199m, 0.21m).paint("#3c3b4c").at(0m, 2.539m, 0m)
    return merge([hull, skirt, glass, hat, stripe, doors, side, tag, pole, grip])
}
pub input Car: Mesh = gondola()

fn point(x: Float, side: Int) -> Point3 {
    return point3(x * 1m, 8.94m + x * x * 0.0043m + x * 0.067m, x * 0.32m + side * 1.471m)
}

fn cable(side: Int) -> Mesh {
    let knots = range(21).map(i => point(i * 4 - 40, side))
    return curve3d(knots).tube(0.041m, 6, 2).paint("#25364b")
}

fn tower(x: Float) -> Mesh {
    let pillar = cylinder(0.232m, 17m, 9).paint("#28364b").at(0m, -8.33m, 0m)
    let beam = box(0.35m, 0.332m, 4.16m).paint("#972431").at(0m, 0.068m, 0m)
    let cap = box(0.38m, 0.121m, 4.19m).paint("#fff7e7").at(0m, 0.284m, 0m)
    let ring = cylinder(0.331m, 0.911m, 9).paint("#e44324")
    let top = point(x, 0)
    return merge([pillar, beam, cap, ring.at(0m, -6.11m, 0m), ring.at(0m, -7.94m, 0m)])
        .at(top.x, top.y, top.z)
}
input span: Mesh = merge([cable(1), cable(-1), tower(-24), tower(24)])

pub fn lifts(at: Point3, tick: Int) -> List<Node3D> {
    var nodes: List<Node3D> = []
    for i in range(3) {
        let z = 107m - i * 94m
        if z > at.z - 92m && z < at.z + 21m {
            let home = snowLine(0m, z)
            nodes = nodes.append(object3d("cable" + text(i), span, home))
            for j in range(4) {
                let dir = 2 * (j % 2) - 1
                let dist = (tick * 103 + i * 19263 + j * 20000 + 42137) % 80000 - 40000
                let x = dir * dist / 1000
                let anchor = home.add(point(x, dir))
                nodes = nodes.append(object3d("car" + text(i * 4 + j), Car, anchor.subtract(point3(0m, 2.541m, 0m)),
                    yaw = -17.74deg, roll = 2.4deg * sin(tick * 5deg + j * 74deg)))
            }
        }
    }
    return nodes
}
