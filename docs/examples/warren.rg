// A 3D maze generated at build time from one seed. The same tilemap gives the walls drawn, the walls collided with,
// and the goal, which is placed on the open cell farthest from the start.

record Run(hiker: Walker, found: Bool = false)

event LanternFound(ticks: Int)

sound Chime = tone(660, 0.25s, 990)

const seed = 7
const size = 2m
const maze = tilemap(mazeRows(11, 9, seed), [tileKind("#", "#5b6b8a", solid = true), tileKind(".", "")])

fn goal() -> Cell {
    let reach = maze.reach(1, 1)
    match reach.at(reach.length() - 1) {
        Some(far) { return far }
        None { return cell(1, 1) }
    }
}

fn center(at: Cell, y: Length) -> Point3 {
    return point3((at.x + 0.5) * size, y, (at.y + 0.5) * size)
}

const lantern = goal()
const course = collisionWorld(
    maze.colliders("wall", cell = size, height = 2m).append(
        boxCollider("floor", point3(11m, -0.5m, 9m), point3(11m, 0.5m, 9m))
    ).append(
        boxCollider("lantern", center(lantern, 0.8m), point3(0.4m, 0.8m, 0.4m), layer = 2, sensor = true)
    )
)

system explore(state: Run, input: WorldInput) -> Run {
    var x = 0
    var z = 0
    if input.right { x = 1 }
    if input.left { x = -1 }
    if input.down { z = 1 }
    if input.up { z = -1 }
    let hiker = course.walk(state.hiker, x, z, input.action, input.dt, mask = 3)
    var found = state.found
    if !found {
        for id in hiker.triggers {
            if id == "lantern" {
                found = true
                playSound(Chime)
                emit LanternFound(input.tick)
            }
        }
    }
    return Run(hiker, found)
}

const wallMesh = box(size, 2m, size).paint("#5b6b8a")
const floorMesh = box(22m, 0.2m, 18m).paint("#2d2845")
const lanternMesh = box(0.4m, 1m, 0.4m).paint("#ffd166").material(emissive = "#ffd166")
const hikerMesh = box(0.6m, 1.6m, 0.6m).paint("#caff69")

fn walls() -> List<Node3D> {
    var items = [object3d("floor", floorMesh, point3(11m, -0.1m, 9m))]
    for at in maze.find("#") {
        items = items.append(object3d("wall-" + text(at.x) + "-" + text(at.y), wallMesh, center(at, 1m)))
    }
    return items
}

const scenery = walls()

fn draw(state: Run) -> Scene3D {
    let at = state.hiker.at
    return scene3d(
        scenery.append(object3d("lantern", lanternMesh, center(lantern, 0.5m))).append(object3d("hiker", hikerMesh, at)),
        perspective(point3(at.x, 15m, at.z + 9m), point3(at.x, 0m, at.z), fov = 45deg),
        background = "#171121"
    ).lit(point3(-3m, 8m, 4m), sunStrength = 2).withShadows().withLamp(center(lantern, 1.6m), color = "#ffd166", strength = 3, reach = 8m)
}

fn hud(state: Run) -> List<HudItem> {
    if state.found { return [hudText("Lantern found", 0.5, 0.06, align = "center", color = "#ffd166")] }
    return [hudText("Find the lantern", 0.5, 0.06, align = "center")]
}

game Warren {
    initial = Run(walker(point3(3m, 0.8m, 3m), point3(0.3m, 0.8m, 0.3m)))
    step = explore
    draw = draw
    hud = hud
    tickRate = 60
    instructions = "Move with the arrows. The maze is generated from a seed; change it in the source for a new one."
}

export Warren to "play/warren.html"
