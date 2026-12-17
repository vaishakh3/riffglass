// withInstances game-rendering comparison. One faceted pine, one mesh.
// The benchmark varies Count and Side together before compiling the source.
const Count = 4096
const Side = 64
const pine = merge([
    box(0.26m, 1.18m, 0.26m).at(0m, 0.59m, 0m).paint("#925047"),
    revolve([point2(0m, 0.65m), point2(1.05m, 0.65m), point2(0m, 2.52m)], 9).paint("#186461"),
    revolve([point2(0m, 1.51m), point2(0.85m, 1.51m), point2(0m, 3.1m)], 9).paint("#259383"),
    revolve([point2(0m, 2.21m), point2(0.62m, 2.21m), point2(0m, 3.64m)], 9).paint("#a8db86")
])

fn tree(i: Int) -> Node3D {
    let x = (i % Side) * 3m - (Side - 1) * 1.5m
    let z = ((i - i % Side) / Side) * 3m - (Side - 1) * 1.5m
    return object3d("pine-" + text(i), pine,
        point3(x + (seeded(9, i) - 0.5) * 0.58m, 0m, z + (seeded(11, i) - 0.5) * 0.58m),
        yaw = seeded(5, i) * 360deg)
}

fn grove() -> Scene3D {
    let camera = perspective(point3(0m, Side * 3m, Side * 3m), point3(0m, 1.2m, 0m), 48deg)
    let trees = range(Count - 1).map(i => tree(i + 1))
    return scene3d([tree(0)], camera, "#ffdbab").withInstances(trees)
}

video Grove {
    sequence [sceneShot(grove(), 1s)]
}

export Grove to "grove.mp4" at 30fps
