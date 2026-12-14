use "alpine.rg"

fn dust(i: Int) -> Mesh {
    let r = 0.009m + 0.023m * seeded(23, i)
    return sphere(r, 6).paint("#fff9ef").material(emissive = "#ffebca", emissiveStrength = 0.66)
        .at(seeded(93, i) * 28m - 14m, seeded(71, i) * 4m, seeded(9, i) * 4.67m - 2.33m)
}
input flurry: Mesh = merge(range(21).map(i => dust(i))).castsShadow(false)

pub fn falling(at: Point3, tick: Int) -> List<Node3D> {
    // Rows have fixed identities and descend on independent clocks.
    // Recycle a row above the camera once it is buried beneath the slope.
    var nodes: List<Node3D> = []
    for i in range(72) {
        let z = 151m - 4.25m * i
        if z < at.z + 10m && z > at.z - 35m {
            let phase = i * 34deg + tick * 2deg
            let h = 9.6m - ((i * 83 + tick) % 360) * 0.04m
            let point = snowLine(0m, z).add(point3(1.31m * sin(phase), h, 0.48m * cos(phase)))
            nodes = nodes.append(object3d("mist" + text(i), flurry, point, yaw = 180deg * (i % 2) + sin(phase) * 5deg))
        }
    }
    return nodes
}

fn spray(i: Int) -> Mesh {
    let d = (i % 2) * 2 - 1
    let r = 0.016m + seeded(156, i) * 0.056m
    let x = 0.169m + 0.216m * seeded(192, i)
    return sphere(r, 6).paint("#f3faff").at(x * d, seeded(18, i) * 0.26m, -0.232m + seeded(42, i) * 0.474m)
}
pub input Spray: Mesh = merge(range(14).map(i => spray(i))).castsShadow(false)
