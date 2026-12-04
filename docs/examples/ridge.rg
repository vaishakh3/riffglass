record Climb(hiker: Walker, reached: Bool = false)

event BeaconReached(ticks: Int)

sound Chime = tone(660, 0.25s, 990)

const course = collisionWorld(
    rampColliders("ramp", point3(0m, 0.5m, 0m), point3(2m, 0.5m, 1.5m), steps = 16).append(
        boxCollider("floor", point3(0m, -0.5m, 0m), point3(9m, 0.5m, 1.5m))
    ).append(
        boxCollider("west", point3(-9.5m, 3m, 0m), point3(0.5m, 4m, 1.5m))
    ).append(
        boxCollider("east", point3(9.5m, 3m, 0m), point3(0.5m, 4m, 1.5m))
    ).append(
        boxCollider("north", point3(0m, 3m, -2m), point3(10m, 4m, 0.5m))
    ).append(
        boxCollider("south", point3(0m, 3m, 2m), point3(10m, 4m, 0.5m))
    ).append(
        boxCollider("deck", point3(3.25m, 0.5m, 0m), point3(1.25m, 0.5m, 1.5m))
    ).append(
        boxCollider("ledge", point3(7.5m, 0.5m, 0m), point3(1.5m, 0.5m, 1.5m))
    ).append(
        boxCollider("beacon", point3(8m, 1.5m, 0m), point3(0.3m, 0.5m, 0.3m), layer = 2, sensor = true)
    )
)

system climb(state: Climb, input: WorldInput) -> Climb {
    var x = 0
    var z = 0
    if input.right { x = 1 }
    if input.left { x = -1 }
    if input.down { z = 1 }
    if input.up { z = -1 }
    let hiker = course.walk(state.hiker, x, z, input.action, input.dt, mask = 3)
    var reached = state.reached
    if !reached {
        for id in hiker.triggers {
            if id == "beacon" {
                reached = true
                playSound(Chime)
                emit BeaconReached(input.tick)
            }
        }
    }
    return Climb(hiker, reached)
}

const floorMesh = box(18m, 0.2m, 3m).paint("#3a3550")
const rampMesh = extrude([point2(-2m, 0m), point2(2m, 0m), point2(2m, 1m)], 3m).paint("#5b6b8a")
const deckMesh = box(2.5m, 1m, 3m).paint("#5b6b8a")
const ledgeMesh = box(3m, 1m, 3m).paint("#5b6b8a")
const beaconMesh = box(0.3m, 1m, 0.3m).paint("#ffd166").material(emissive = "#ffd166")
const hikerMesh = box(0.6m, 1.6m, 0.6m).paint("#b28af0")
const view = perspective(point3(0m, 5m, 13m), point3(0m, 1m, 0m), fov = 45deg)

fn draw(state: Climb) -> Scene3D {
    return scene3d([
        object3d("floor", floorMesh, point3(0m, -0.1m, 0m)),
        object3d("ramp", rampMesh, point3(0m, 0m, 0m)),
        object3d("deck", deckMesh, point3(3.25m, 0.5m, 0m)),
        object3d("ledge", ledgeMesh, point3(7.5m, 0.5m, 0m)),
        object3d("beacon", beaconMesh, point3(8m, 1.5m, 0m)),
        object3d("hiker", hikerMesh, state.hiker.at)
    ], view, background = "#171121").lit(point3(-3m, 6m, 4m), sunStrength = 2).withShadows()
}

fn hud(state: Climb) -> List<HudItem> {
    if state.reached { return [hudText("Beacon reached", 0.5, 0.06, align = "center", color = "#ffd166")] }
    return [hudText("Climb the ramp and jump the gap", 0.5, 0.06, align = "center")]
}

game Ridge {
    initial = Climb(walker(point3(-6m, 0.8m, 0m), point3(0.3m, 0.8m, 0.3m)))
    step = climb
    draw = draw
    hud = hud
    tickRate = 60
    instructions = "Move with the arrows and jump with Action. Climb the ramp, cross the gap and touch the beacon."
}

export Ridge to "play/ridge.html"
