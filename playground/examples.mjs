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
  ['A tree that grows itself', `// A function can call itself. Each branch carries three smaller copies of the whole tree.
fn tree(levels: Int, length: Length) -> Mesh {
    let trunk = cylinder(length * 0.06, length).at(0m, length / 2, 0m).paint("#6b4a2f")
    if levels == 0 {
        return merge([trunk, sphere(length * 0.45).at(0m, length, 0m).paint("#4f9a4a")])
    }
    let twig = tree(levels - 1, length * 0.68)
    return merge([
        trunk,
        twig.rotate(0deg, 0deg, 32deg).at(0m, length, 0m),
        twig.rotate(0deg, 120deg, 0deg).rotate(0deg, 0deg, 32deg).rotate(0deg, 120deg, 0deg).at(0m, length, 0m),
        twig.rotate(0deg, 240deg, 0deg).rotate(0deg, 0deg, 32deg).rotate(0deg, 240deg, 0deg).at(0m, length, 0m)
    ])
}

// Change 4 to 2 or 5 and watch it regrow.
const Tree = tree(4, 1.2m)
export Tree to "tree.glb"
`],
  ['A camera that moves', `// The camera flies a curved path past three keys and keeps looking at the cart, a little behind it.
const Cart = merge([
    box(0.9m, 0.3m, 0.5m).at(0m, 0.3m, 0m).paint("#e0503a"),
    box(0.4m, 0.25m, 0.45m).at(-0.1m, 0.55m, 0m).paint("#f3ead8"),
    cylinder(0.14m, 0.56m).rotate(90deg, 0deg, 0deg).at(0.28m, 0.14m, 0m).paint("#20242a"),
    cylinder(0.14m, 0.56m).rotate(90deg, 0deg, 0deg).at(-0.28m, 0.14m, 0m).paint("#20242a")
])
const Post = cylinder(0.12m, 1.6m).at(0m, 0.8m, 0m).paint("#c9a45c")

const cart = object3d("cart", Cart, point3(-4m, 0m, 0m)).motion([
    poseKey(0s, at = point3(-4m, 0m, 0m)),
    poseKey(1s, at = point3(-4m, 0m, 0m)),
    poseKey(3s, at = point3(4m, 0m, 0m)),
    poseKey(4s, at = point3(4m, 0m, 0m))
], "smooth")

fn from(x: Length, y: Length, z: Length) -> View3D {
    return perspective(point3(x, y, z), point3(0m, 0.4m, 0m), 38deg)
}

const world = scene3d([
    object3d("ground", box(14m, 0.1m, 8m).paint("#31403a"), point3(0m, -0.05m, 0m)),
    object3d("post-a", Post, point3(-2m, 0m, -1.2m)),
    object3d("post-b", Post, point3(0m, 0m, 1.2m)),
    object3d("post-c", Post, point3(2m, 0m, -1.2m)),
    cart
], from(-6m, 1.2m, 4m), background = "#9fc0e4")
    .lit(point3(-2m, 3m, 1.5m), sun = "#fff2dc", sunStrength = 2.4, sky = "#9fc0e4", skyStrength = 0.6)
    .withShadows()

// Try "straight" instead of "curved", or a lag of 0s.
video Flyby {
    sequence [
        sceneShot(world, 4s)
            .withViews([
                viewKey(0s, from(-6m, 1.2m, 4m)),
                viewKey(2s, from(0m, 3.5m, 6.5m), "inOut"),
                viewKey(4s, from(6.5m, 1m, 3m), "inOut")
            ], "curved")
            .aimedAt("cart", 0.3m, 250ms)
    ]
}

export Flyby to "flyby.mp4" at 30fps
`],
  ['Images from code', `// Pattern images are made by code, so a textured scene needs no files.
input wall: Texture = bricks(128, 8)
input wallBumps: Texture = relief(wall, -3)
input tiles: Texture = checker(64, 2, "#e8e0d0", "#3a5a78")
input stone: Texture = noise(128, 4, 3, "#5a4632", "#c8a878", 4)
input stoneBumps: Texture = relief(stone, 6)

const Wall = box(2m, 2m, 0.2m).paint("#ffffff").withTexture(wall).withNormalMap(wallBumps).smoothTextures()
const Floor = box(8m, 0.1m, 8m).paint("#ffffff").withTexture(tiles).repeatTextures(4).smoothTextures()
const Rock = sphere(0.8m).paint("#ffffff").smooth().withTexture(stone).withNormalMap(stoneBumps).smoothTextures()

video Yard {
    sequence [
        sceneShot(scene3d([
            object3d("floor", Floor, point3(0m, -0.05m, 0m)),
            object3d("wall", Wall, point3(-1.6m, 1m, 0m), yaw = 25deg),
            object3d("rock", Rock, point3(0.8m, 0.8m, 0.4m))
        ], perspective(point3(1m, 2.2m, 6m), point3(0.2m, 0.8m, 0m), 40deg), background = "#9fc4ff")
            .lit(point3(1m, 2m, 1.5m), sun = "#fff4e0", sunStrength = 2.2, sky = "#bcd4ff", skyStrength = 0.5)
            .withShadows(), 2s)
    ]
}

export Yard to "yard.mp4" at 30fps
export Rock to "rock.glb"
`],
  ['Night lights', `// A spot that casts shadows, a lamp, and glow around what shines.
const post = merge([
    cylinder(0.08m, 2.4m).at(0m, 1.2m, 0m).paint("#4a5060"),
    sphere(0.2m).at(0m, 2.5m, 0m).paint("#ffffff").material(0, 0.5, "#ffd9a0")
])
const crate = box(0.8m, 0.8m, 0.8m).paint("#b06a3c")
const drum = cylinder(0.35m, 1m).paint("#3c7ab0").material(1, 0.4)
const camera = perspective(point3(4.5m, 3m, 5.5m), point3(0m, 0.6m, 0m), 38deg)

video Night {
    sequence [
        sceneShot(scene3d([
            object3d("ground", box(12m, 0.1m, 12m).paint("#6a7078"), point3(0m, -0.05m, 0m)),
            object3d("post", post, point3(-2.2m, 0m, -1.6m)),
            object3d("crate", crate, point3(-0.6m, 0.4m, 0.2m), yaw = 25deg),
            object3d("drum", drum, point3(0.9m, 0.5m, -0.5m))
        ], camera, background = "#070a12")
            .lit(point3(-1m, 3m, 2m), sun = "#8090c0", sunStrength = 0.1, sky = "#203050", skyStrength = 0.25)
            .withLamp(point3(-2.2m, 2.5m, -1.6m), "#ffd9a0", 3, 7m)
            .withSpot(point3(-3.5m, 4.5m, 3.5m), point3(0m, 0.3m, -0.2m), "#ffffff", 50, 14m, 26deg, 0.3, shadows = 1)
            .withBloom(0.6, 1)
            .graded(1.2, "aces"), 2s)
    ]
}

export Night to "night.mp4" at 30fps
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
  ['Rover Rally', `// Rover Rally: one rover recipe, driven in 3D and from above.
// The installed template also films the race from a recorded take.
// A high or low detail Scout comes from the same dimensions and materials.
asset scout(radius: Length = 0.29m, sides: Int = 24) -> Mesh {
    let tire = wheel(radius, 0.24m, sides).paint("#393044")
    let hub = wheel(radius * 0.52, 0.08m, sides).paint("#ffb47c")
    let chassis = box(1.18m, 0.28m, 1.77m).paint("#b9fa55")
    let cabin = box(0.76m, 0.31m, 0.72m).paint("#5ce7cd")
    let light = box(0.21m, 0.11m, 0.06m).paint("#ff6996")
    let rail = box(0.97m, 0.08m, 0.14m).paint("#f9efe1")
    return merge([
        chassis.at(0m, radius + 0.05m, 0m),
        cabin.at(0m, radius + 0.34m, 0.12m),
        rail.at(0m, radius + 0.2m, -0.52m),
        light.at(-0.37m, radius + 0.08m, -0.9m),
        light.at(0.37m, radius + 0.08m, -0.9m),
        tire.at(-0.65m, radius, -0.59m),
        tire.at(0.65m, radius, -0.59m),
        tire.at(-0.65m, radius, 0.59m),
        tire.at(0.65m, radius, 0.59m),
        hub.at(-0.75m, radius, -0.59m),
        hub.at(0.75m, radius, -0.59m),
        hub.at(-0.75m, radius, 0.59m),
        hub.at(0.75m, radius, 0.59m)
    ])
}

asset arch(opening: Length, height: Length) -> Mesh {
    let post = 0.15m
    let offset = (opening + post) / 2
    let upright = box(width = post, height = height, depth = post)
    let beam = box(width = opening + 2 * post, height = post, depth = post)
    return merge([
        upright.at(-offset, height / 2, 0m),
        upright.at(offset, height / 2, 0m),
        beam.at(0m, height + post / 2, 0m)
    ])
}

const wheelRadius: Length = control(0.29m, min = 0.20m, max = 0.45m, step = 0.01m,
    label = "Wheel radius", description = "Sets the wheel size shared by the rover assets, play builds, and authored shots.")
const roadWidth = 5.8m
const Scout = scout(radius = wheelRadius)
const ScoutGame = scout(radius = wheelRadius, sides = 8)
const ScoutRig = rigidRig("scout", [socket3d("roof", point3(0m, 0.62m, 0.12m))])
const Gate = arch(roadWidth, 2.1m)
const Sunset = track(gates = [3m, 6m, 9m, 15m, 21m], width = roadWidth, finish = 24m, seed = 718)

event CheckpointPassed(racer: EntityId, number: Int)

record GateCrossing(entered: Int, expected: Int)
enum GateDecision { Ignore, Count(number: Int) }

fn decide(crossing: GateCrossing) -> GateDecision {
    if crossing.entered == crossing.expected {
        return GateDecision.Count(crossing.entered)
    }
    return GateDecision.Ignore()
}

on EnterTrigger(racer: EntityId, number: Int, next: Int) {
    match decide(GateCrossing(number, next)) {
        Ignore {}
        Count(passed) { emit CheckpointPassed(racer, passed) }
    }
}

game TimeTrial3D = rally(Scout, Sunset, EnterTrigger, gameMesh = ScoutGame, arch = Gate).withRig(ScoutRig)
game TimeTrial2D = rally(Scout, Sunset, EnterTrigger, view = "top", gameMesh = ScoutGame, arch = Gate).withRig(ScoutRig)

export TimeTrial3D to "play/rally-3d.html"
export TimeTrial2D to "play/rally-2d.html"
export Scout to "assets/scout.glb"
`],
];
