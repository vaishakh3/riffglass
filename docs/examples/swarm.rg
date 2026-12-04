// A small arena game built from an entity store. Every moving thing is an entity made of records:
// what it has decides what the systems below do with it.
record Position(x: Int, y: Int)
record Velocity(dx: Int, dy: Int)
record Look(color: String)
record Player(lives: Int, score: Int)
record Drone()
record Gem(frost: Bool)
record Frozen(ticks: Int)
record Fading(ticks: Int)

record Arena(things: Entities, over: Bool)

event GemTaken(score: Int, frost: Bool)
event Caught(lives: Int)

message ScoreLabel(score: Int) = "{score, plural, one {# gem} other {# gems}}"
message LivesLabel(lives: Int) = "{lives, plural, one {# life} other {# lives}}"
message Guide() = "Arrow keys move. Take gems, avoid the red drones. A blue gem freezes them."

const Width = 16
const Height = 12

sound Take = tone(880, 80ms, 1320)
sound Hit = tone(220, 240ms, 110)

fn meet(a: Position, b: Position) -> Bool { return a.x == b.x && a.y == b.y }

fn gemAt(things: Entities, taken: Int) -> Entities {
    // Gems appear on a fixed walk over the arena, so a replay places them the same way.
    let x = 1 + (taken * 7 + 3) % (Width - 2)
    let y = 1 + (taken * 5 + 2) % (Height - 2)
    let frost = taken % 4 == 3
    var color = "#ffd166"
    if frost { color = "#7cc6ff" }
    return things.spawn([Position(x, y), Gem(frost), Look(color)])
}

fn droneAt(things: Entities, x: Int, y: Int, dx: Int, dy: Int) -> Entities {
    return things.spawn([Position(x, y), Velocity(dx, dy), Drone(), Look("#ff5d73")])
}

fn begin() -> Arena {
    var things = entities().spawn([Position(8, 6), Player(3, 0), Look("#caff69")])
    things = droneAt(things, 2, 2, 1, 1)
    things = droneAt(things, 13, 9, -1, 1)
    return Arena(gemAt(things, 0), false)
}

// Moves everything that has a position and a velocity and is not frozen, bouncing off the arena edge.
fn drift(start: Entities) -> Entities {
    var things = start
    for id in things.without<Frozen>(things.with<Position, Velocity>()) {
        let at = things.get<Position>(id)
        var speed = things.get<Velocity>(id)
        if at.x + speed.dx < 0 || at.x + speed.dx >= Width { speed = Velocity(-speed.dx, speed.dy) }
        if at.y + speed.dy < 0 || at.y + speed.dy >= Height { speed = Velocity(speed.dx, -speed.dy) }
        things = things.set(id, speed).set(id, Position(at.x + speed.dx, at.y + speed.dy))
    }
    return things
}

// Counts down every timed part, and removes the part or the entity when it runs out.
fn expire(start: Entities) -> Entities {
    var things = start
    for id in things.with<Frozen>() {
        let left = things.get<Frozen>(id).ticks - 1
        if left <= 0 { things = things.remove<Frozen>(id).set(id, Look("#ff5d73")) }
        else { things = things.set(id, Frozen(left)) }
    }
    for id in things.with<Fading>() {
        let left = things.get<Fading>(id).ticks - 1
        if left <= 0 { things = things.despawn(id) }
        else { things = things.set(id, Fading(left)) }
    }
    return things
}

system play(state: Arena, input: GridInput) -> Arena {
    if state.over { return state }
    var things = state.things
    let hero = things.only<Player>()
    let from = things.get<Position>(hero)
    var x = from.x
    var y = from.y
    if input.up { y = y - 1 }
    if input.down { y = y + 1 }
    if input.left { x = x - 1 }
    if input.right { x = x + 1 }
    if x < 0 || x >= Width { x = from.x }
    if y < 0 || y >= Height { y = from.y }
    let here = Position(x, y)
    things = things.set(hero, here)
    // Drones move every other tick, so the player can outrun them.
    if input.tick % 2 == 0 { things = drift(things) }
    things = expire(things)

    var status = things.get<Player>(hero)
    for id in things.with<Gem, Position>() {
        if meet(things.get<Position>(id), here) {
            let gem = things.get<Gem>(id)
            status = Player(status.lives, status.score + 1)
            things = things.remove<Gem>(id).set(id, Fading(4)).set(id, Look("#ffffff"))
            if gem.frost {
                for drone in things.with<Drone>() { things = things.set(drone, Frozen(24)).set(drone, Look("#7cc6ff")) }
            }
            if status.score % 5 == 0 { things = droneAt(things, 0, 0, 1, 1) }
            things = gemAt(things, status.score)
            playSound(Take, gain = 0.5)
            emit GemTaken(status.score, gem.frost)
        }
    }
    for id in things.without<Frozen>(things.with<Drone, Position>()) {
        if meet(things.get<Position>(id), here) {
            status = Player(status.lives - 1, status.score)
            things = things.set(id, Frozen(12)).set(id, Look("#7cc6ff"))
            playSound(Hit, gain = 0.6)
            emit Caught(status.lives)
        }
    }
    return Arena(things.set(hero, status), status.lives <= 0)
}

fn draw(state: Arena) -> List<Tile> {
    var tiles: List<Tile> = []
    for id in state.things.with<Position, Look>() {
        let at = state.things.get<Position>(id)
        tiles = tiles.append(tile(at.x, at.y, state.things.get<Look>(id).color))
    }
    return tiles
}

fn hud(state: Arena) -> List<HudItem> {
    let status = state.things.get<Player>(state.things.only<Player>())
    var items = [
        hudText(ScoreLabel(status.score), 0.02, 0.02, size = 18px, color = "#ffd166"),
        hudText(LivesLabel(status.lives), 0.98, 0.02, size = 18px, align = "right")
    ]
    if state.over { items = items.append(hudText("Caught", 0.5, 0.45, size = 36px, align = "center", color = "#ff5d73")) }
    return items
}

game Swarm {
    width = 16
    height = 12
    tickRate = 8
    saveVersion = 1
    instructions = Guide()
    initial = begin()
    step = play
    draw = draw
    hud = hud
}

export Swarm to "play/swarm.html"
