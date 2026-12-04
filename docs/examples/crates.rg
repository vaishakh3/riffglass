record Yard(bodies: List<Body>, delivered: Bool = false)

event CrateDelivered(crate: String)

const half = point3(0.4m, 0.4m, 0.4m)
const ground = collisionWorld([
    boxCollider("floor", point3(0m, -0.5m, 0m), point3(8m, 0.5m, 4m)),
    boxCollider("west", point3(-8.5m, 2m, 0m), point3(0.5m, 3m, 4m)),
    boxCollider("east", point3(8.5m, 2m, 0m), point3(0.5m, 3m, 4m)),
    boxCollider("north", point3(0m, 2m, -4.5m), point3(9m, 3m, 0.5m)),
    boxCollider("south", point3(0m, 2m, 4.5m), point3(9m, 3m, 0.5m)),
    boxCollider("pad", point3(6m, 0.3m, 0m), point3(0.2m, 0.3m, 0.2m), layer = 2, sensor = true)
])

fn start() -> List<Body> {
    var bodies = [body("player", point3(-5m, 0.4m, 0m), half, mass = 2, friction = 1)]
    for level in range(3) {
        bodies = bodies.append(body("crate-" + text(level), point3(0m, 0.4m + level * 0.8m, 0m), half, friction = 0.6))
    }
    return bodies
}

system push(state: Yard, input: WorldInput) -> Yard {
    var steered: List<Body> = []
    for item in state.bodies {
        if item.id == "player" {
            var x = 0m
            var z = 0m
            if input.right { x = 3m }
            if input.left { x = -3m }
            if input.down { z = 3m }
            if input.up { z = -3m }
            var y = item.velocity.y
            if input.action && item.grounded { y = 5m }
            steered = steered.append(item.withVelocity(point3(x, y, z)))
        } else {
            steered = steered.append(item)
        }
    }
    let moved = ground.simulate(steered, input.dt, mask = 3)
    var delivered = state.delivered
    for item in moved {
        if item.id != "player" && !delivered {
            for id in item.triggers {
                if id == "pad" {
                    delivered = true
                    emit CrateDelivered(item.id)
                }
            }
        }
    }
    return Yard(moved, delivered)
}

const floorMesh = box(16m, 0.2m, 8m).paint("#3a3550")
const padMesh = box(1m, 0.04m, 1m).paint("#70efe2")
const crateMesh = box(0.8m, 0.8m, 0.8m).paint("#f0a35b")
const playerMesh = box(0.8m, 0.8m, 0.8m).paint("#b28af0")
const view = perspective(point3(0m, 7m, 11m), point3(0m, 0.5m, 0m), fov = 45deg)

fn draw(state: Yard) -> Scene3D {
    var nodes = [
        object3d("floor", floorMesh, point3(0m, -0.1m, 0m)),
        object3d("pad", padMesh, point3(6m, 0.02m, 0m))
    ]
    for item in state.bodies {
        var mesh = crateMesh
        if item.id == "player" { mesh = playerMesh }
        nodes = nodes.append(object3d(item.id, mesh, item.at))
    }
    return scene3d(nodes, view, background = "#171121").lit(point3(-3m, 6m, 4m), sunStrength = 2).withShadows()
}

fn hud(state: Yard) -> List<HudItem> {
    if state.delivered { return [hudText("Crate delivered", 0.5, 0.06, align = "center", color = "#70efe2")] }
    return [hudText("Push a crate onto the pad", 0.5, 0.06, align = "center")]
}

game CrateYard {
    initial = Yard(start())
    step = push
    draw = draw
    hud = hud
    tickRate = 60
    instructions = "Move with the arrows, jump with Action, and push a crate onto the turquoise pad."
}

export CrateYard to "play/crate-yard.html"
