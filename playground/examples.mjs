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
  ['A game to play', `// A game is a state, a step that reads the keys, and a picture of the state.
record Run(x: Length, z: Length, found: Int = 0)

const goals = [point3(3m, 0m, -2m), point3(-3m, 0m, -1m), point3(0m, 0m, 3m)]
const half = point3(0.3m, 0.3m, 0.3m)
const walls = collisionWorld([
    boxCollider("west", point3(-4.5m, 0.5m, 0m), point3(0.25m, 0.5m, 4.5m)),
    boxCollider("east", point3(4.5m, 0.5m, 0m), point3(0.25m, 0.5m, 4.5m)),
    boxCollider("north", point3(0m, 0.5m, -4.5m), point3(4.5m, 0.5m, 0.25m)),
    boxCollider("south", point3(0m, 0.5m, 4.5m), point3(4.5m, 0.5m, 0.25m)),
    boxCollider("block", point3(0m, 0.5m, 0m), point3(0.6m, 0.5m, 0.6m))
])

fn goalAt(index: Int) -> Point3 {
    match goals.at(index) {
        None { return point3(0m, 0m, 0m) }
        Some(goal) { return goal }
    }
}

fn within(gap: Length) -> Bool {
    return gap < 0.5m && gap > -0.5m
}

event Found(count: Int)
sound Chime = tone(520, 180ms, endHz = 880)

system move(run: Run, input: WorldInput) -> Run {
    if run.found == 3 { return run }
    var dx = 0m
    var dz = 0m
    if input.left { dx = -0.25m }
    if input.right { dx = 0.25m }
    if input.up { dz = -0.25m }
    if input.down { dz = 0.25m }
    let at = walls.moveBox(point3(run.x, 0.3m, run.z), half, point3(dx, 0m, dz)).at
    let goal = goalAt(run.found)
    var found = run.found
    if within(at.x - goal.x) && within(at.z - goal.z) {
        found = found + 1
        emit Found(found)
        playSound(Chime)
    }
    return Run(at.x, at.z, found)
}

const view = perspective(point3(0m, 9m, 9m), point3(0m, 0m, 0.5m), fov = 45deg)
const floor = box(9m, 0.2m, 9m).at(0m, -0.1m, 0m).paint("#2a3038")
const block = box(1.2m, 1m, 1.2m).at(0m, 0.5m, 0m).paint("#5b6472")
const rover = merge([
    box(0.6m, 0.3m, 0.6m).at(0m, 0.25m, 0m).paint("#ffcb7d"),
    sphere(0.2m).at(0m, 0.55m, 0m).paint("#f9ecd2")
])
const marker = cone(0.3m, 0.8m).at(0m, 0.4m, 0m).paint("#68f5db").material(0, 0.4, "#2fa893")

fn draw(run: Run) -> Scene3D {
    var things = [
        object3d("floor", floor, point3(0m, 0m, 0m)),
        object3d("block", block, point3(0m, 0m, 0m)),
        object3d("rover", rover, point3(run.x, 0m, run.z))
    ]
    if run.found < 3 { things = things.append(object3d("goal", marker, goalAt(run.found))) }
    return scene3d(things, view, background = "#10141c")
        .lit(point3(2m, 3m, 1m), sun = "#fff1dc", sunStrength = 2.5, sky = "#8fb4ff", skyStrength = 0.5)
        .withShadows()
}

game Collect {
    initial = Run(-3m, 3m)
    step = move
    draw = draw
    tickRate = 30
    instructions = "Drive to each marker with the arrow keys. There are three."
}

export Collect to "collect.html"
`],
];
