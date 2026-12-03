// Deterministic scattering: every rock comes from the seed and its index,
// so the same seed always places, turns and sizes the rocks the same way.
fn rock(seed: Int, index: Int) -> Mesh {
    let size = lerp(0.6, 1.4, seeded(seed, index * 4))
    let x = lerp(-10, 10, seeded(seed, index * 4 + 1)) * 1m
    let z = lerp(-10, 10, seeded(seed, index * 4 + 2)) * 1m
    let turn = seeded(seed, index * 4 + 3) * 360deg
    return revolve([
        point2(0m, 0m), point2(0.5m, 0m), point2(0.6m, 0.25m),
        point2(0.35m, 0.55m), point2(0m, 0.6m)
    ], 7)
        .scale(size, size * 0.8, size)
        .rotate(0deg, turn, 0deg)
        .at(x, 0m, z)
        .paint("#7d8590")
}

asset rockField(count: Int, seed: Int) -> Mesh {
    var rocks: List<Mesh> = []
    for index in range(count) {
        rocks = rocks.append(rock(seed, index))
    }
    return merge(rocks).namedPart("rocks")
}

const fieldSeed: Int = control(7, min = 0, max = 9999, step = 1, label = "Field seed")
const RockField = rockField(24, fieldSeed)

export RockField to "assets/rock-field.glb"
