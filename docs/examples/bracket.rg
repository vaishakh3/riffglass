// A drilled mounting bracket made with Boolean operations.
// Each part keeps its key and paint; faces opened by a cut take the paint of the part they cut.
fn bolt(x: Length, y: Length) -> Mesh {
    return revolve([point2(0m, -0.2m), point2(0.04m, -0.2m), point2(0.04m, 0.2m), point2(0m, 0.2m)], 16)
        .rotate(90deg, 0deg, 0deg)
        .at(x, y, 0m)
}

asset bracket() -> Mesh {
    let plate = extrude([
        point2(0m, 0m), point2(0.4m, 0m), point2(0.4m, 0.08m),
        point2(0.08m, 0.08m), point2(0.08m, 0.4m), point2(0m, 0.4m)
    ], 0.2m).paint("#8a929c").namedPart("plate")
    let gusset = extrude([point2(0.08m, 0.08m), point2(0.3m, 0.08m), point2(0.08m, 0.3m)], 0.04m)
        .paint("#8a929c")
    let holes = merge([bolt(0.3m, 0.04m), bolt(0.04m, 0.3m).rotate(0deg, 0deg, 0deg)])
    return plate.union(gusset).subtract(holes).material(1, 0.4)
}

const Bracket = bracket()

export Bracket to "assets/bracket.glb"
