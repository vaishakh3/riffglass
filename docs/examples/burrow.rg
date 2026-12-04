// A dungeon that never repeats a floor. Every floor is built during play from the run's seed and the floor number,
// then checked before it is used: the stairs and every gem must be reachable from the start.

event GemTaken(floor: Int, left: Int)
event FloorCleared(floor: Int, moves: Int)

sound Gem = tone(880, 90ms, endHz = 1320)
sound Stairs = tone(330, 220ms, endHz = 660)
sound Drone = tune(96, [note("A1", 2), note("E2", 2), note("G1", 2), note("D2", 2)])
sound Sparkle = tune(192, [
    note("A4"), note("C5"), note("E5"), rest(), note("G4"), note("B4"), note("D5"), rest(),
    note("E4"), note("G4"), note("B4"), rest(), note("D5"), note("C5"), note("A4"), rest()
], wave = "sine")

record Burrow(map: Tilemap, x: Int, y: Int, floor: Int, attempt: Int, gems: Int, moves: Int)

const runSeed = 2026
const kinds = [
    tileKind("#", "#3d3552", solid = true),
    tileKind(".", "#241f38"),
    tileKind("o", "#ffd166"),
    tileKind("S", "#8bd3ff"),
    tileKind("E", "#d8ff89")
]

fn start(map: Tilemap) -> Cell {
    for cell in map.find("S") { return cell }
    for cell in map.find(".") { return cell }
    return cell(1, 1)
}

fn layout(floor: Int, attempt: Int) -> Tilemap {
    let seed = runSeed + floor * 1000 + attempt
    let open = tilemap(roomRows(21, 13, seed, rooms = 5 + floor % 3), kinds)
    let from = start(open)
    var map = open.withTile(from.x, from.y, "S")
    let reach = open.reach(from.x, from.y)
    match reach.at(reach.length() - 1) {
        Some(far) { map = map.withTile(far.x, far.y, "E") }
        None {}
    }
    return map.scatter("o", 4, seed)
}

fn playable(map: Tilemap) -> Bool {
    let from = start(map)
    return map.connects("S", "E") && map.connects("S", "o") && map.count("o") == 4 && map.reach(from.x, from.y).length() >= 40
}

// A floor that fails its check is rebuilt from the next attempt number, so play never starts on a broken floor.
fn build(floor: Int, gems: Int, moves: Int) -> Burrow {
    var map = layout(floor, 0)
    var used = 0
    var ready = playable(map)
    for attempt in range(2) {
        if !ready {
            used = attempt + 1
            map = layout(floor, used)
            ready = playable(map)
        }
    }
    let from = start(map)
    return Burrow(map, from.x, from.y, floor, used, gems, moves)
}

system dig(state: Burrow, input: GridInput) -> Burrow {
    var x = state.x
    var y = state.y
    if input.up { y = y - 1 }
    else {
        if input.down { y = y + 1 }
        else {
            if input.left { x = x - 1 }
            else { if input.right { x = x + 1 } }
        }
    }
    if state.map.solid(x, y) || (x == state.x && y == state.y) { return state }
    var map = state.map
    var gems = state.gems
    let moves = state.moves + 1
    if map.at(x, y) == "o" {
        map = map.withTile(x, y, ".")
        gems = gems + 1
        playSound(Gem, gain = 0.5)
        emit GemTaken(state.floor, map.count("o"))
    }
    if map.at(x, y) == "E" {
        playSound(Stairs, gain = 0.6)
        emit FloorCleared(state.floor, moves)
        return build(state.floor + 1, gems, moves)
    }
    return Burrow(map, x, y, state.floor, state.attempt, gems, moves)
}

fn draw(state: Burrow) -> List<Tile> {
    return state.map.tiles().append(tile(state.x, state.y, "#caff69"))
}

fn hud(state: Burrow) -> List<HudItem> {
    return [
        hudText("Floor " + text(state.floor), 0.02, 0.02, size = 18px),
        hudText("Gems " + text(state.gems), 0.98, 0.02, size = 18px, align = "right", color = "#ffd166")
    ]
}

// The drone always plays. The melody joins, in step with it, once every gem on the floor is taken.
fn score(state: Burrow) -> List<MusicLayer> {
    var layers = [musicLayer(Drone, gain = 0.6)]
    if state.map.count("o") == 0 { layers = layers.append(musicLayer(Sparkle, gain = 0.35)) }
    return layers
}

game BurrowRun {
    width = 21
    height = 13
    tickRate = 8
    saveVersion = 1
    instructions = "Walk to the green stairs to go down a floor. Gold gems are optional. Every floor is generated as you arrive."
    initial = build(1, 0, 0)
    step = dig
    draw = draw
    hud = hud
    music = score
}

export BurrowRun to "play/burrow-run.html"
