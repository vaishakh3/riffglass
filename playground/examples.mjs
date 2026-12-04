// Starting points for the playground. Each compiles on its own, with no files beside it.
export const examples = [
  ['Turning beacon', `// A model and a film of it, from the same code.
const Beacon = merge([
    cylinder(0.5m, 0.3m).paint("#39424e"),
    cone(0.35m, 1.2m).at(0m, 0.75m, 0m).paint("#e8843c"),
    sphere(0.22m).at(0m, 1.45m, 0m).paint("#ffe9a8").material(0, 0.4, "#ffd060")
])

const camera = perspective(point3(3m, 2.2m, 4m), point3(0m, 0.7m, 0m), 35deg)

fn stage(turn: Angle) -> Scene3D {
    return scene3d([
        object3d("ground", box(8m, 0.1m, 8m).paint("#2a3038"), point3(0m, -0.2m, 0m)),
        object3d("beacon", Beacon, point3(0m, 0m, 0m), yaw = turn)
    ], camera, background = "#10141c")
        .lit(point3(2m, 3m, 1m), sun = "#fff1dc", sunStrength = 2.5, sky = "#8fb4ff", skyStrength = 0.5)
        .withShadows()
}

video Turn {
    sequence [
        sceneShot(stage(0deg), 1s),
        sceneShot(stage(45deg), 1s),
        sceneShot(stage(90deg), 1s)
    ]
}

export Turn to "turn.mp4" at 30fps
export Beacon to "beacon.glb"
`],
  ['Cut and smooth', `// Boolean cuts keep a solid closed. Drag the picture to look around.
const Block = box(1.6m, 1m, 1m).paint("#4f8cc9")
const Hole = cylinder(0.3m, 2m).rotate(90deg, 0deg, 0deg)
const Bracket = Block
    .subtract(Hole)
    .subtract(sphere(0.55m).at(0.8m, 0.5m, 0m))
    .smooth(40deg)

export Bracket to "bracket.glb"
`],
  ['A shape that moves', `// A named shape is the same mesh with its points moved; a scene keys it over time.
const Ball = sphere(0.6m).smooth().paint("#d9507a")
    .withShape("tall", sphere(0.6m).scale(0.7, 1.8, 0.7))

const camera = perspective(point3(0m, 1m, 5m), point3(0m, 0.2m, 0m), 35deg)

video Stretch {
    sequence [
        sceneShot(scene3d([
            object3d("ball", Ball, point3(0m, 0m, 0m))
                .shaping("tall", [shapeKey(0s, 0), shapeKey(1s, 1), shapeKey(2s, 0)], "smooth")
        ], camera, background = "#141018").lit(point3(1m, 2m, 2m), sky = "#ffffff", skyStrength = 0.4), 2s)
    ]
}

export Stretch to "stretch.mp4" at 30fps
`],
];
