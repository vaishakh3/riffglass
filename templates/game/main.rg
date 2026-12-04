record Yard(x: Int, y: Int, north: Bool = false, south: Bool = false, moves: Int = 0, done: Bool = false)

event GateOpened(moves: Int)
event PuzzleSolved(moves: Int)
sound Relay = tone(380, 130ms, endHz = 600)
sound GateMotor = tone(220, 290ms, endHz = 155)
sound YardClear = tone(550, 360ms, endHz = 905)

system advance(state: Yard, input: GridInput) -> Yard {
    if state.done { return state }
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
    let moved = x != state.x || y != state.y
    if !moved && !input.action { return state }
    if x < 1 || x > 9 || y < 1 || y > 7 { return state }
    if x == 5 && (y != 4 || !(state.north && state.south)) { return state }
    let north = state.north || (input.action && x == 2 && y == 2)
    let south = state.south || (input.action && x == 2 && y == 6)
    var moves = state.moves
    if moved { moves = moves + 1 }
    let done = x == 8 && y == 4
    if north && !state.north { playSound(Relay, gain = 0.5, pan = -0.45) }
    if south && !state.south { playSound(Relay, gain = 0.5, pan = 0.45) }
    if north && south && !(state.north && state.south) {
        emit GateOpened(moves)
        playSound(GateMotor, gain = 0.75)
    }
    if done {
        emit PuzzleSolved(moves)
        playSound(YardClear, gain = 0.85)
    }
    return Yard(x, y, north, south, moves, done)
}

fn floor(x: Int, y: Int) -> Tile {
    if (x + y) % 2 == 0 { return tile(x, y, "#2d2845") }
    return tile(x, y, "#362b4f")
}

fn drawYard(state: Yard) -> List<Tile> {
    var tiles: List<Tile> = []
    for row in range(9) {
        for column in range(11) {
            if row == 0 || row == 8 || column == 0 || column == 10 || (column == 5 && row != 4) {
                tiles = tiles.append(tile(column, row, "#72507a"))
            }
            else { tiles = tiles.append(floor(column, row)) }
        }
    }
    var gateColor = "#f576aa"
    var northColor = "#886b9f"
    var southColor = "#886b9f"
    var exitColor = "#e6b86f"
    if state.north { northColor = "#62e2cb" }
    if state.south { southColor = "#62e2cb" }
    if state.north && state.south { gateColor = "#62e2cb" }
    if state.done { exitColor = "#d8ff89" }
    return tiles.append(tile(2, 2, northColor))
                .append(tile(2, 6, southColor))
                .append(tile(5, 4, gateColor))
                .append(tile(8, 4, exitColor))
                .append(tile(state.x, state.y, "#caff69"))
}

fn yardHud(state: Yard) -> List<HudItem> {
    var switches = 0
    if state.north { switches = switches + 1 }
    if state.south { switches = switches + 1 }
    var items = [
        hudText("Moves " + text(state.moves), 0.03, 0.03, size = 20px),
        hudBar(switches / 2, 0.72, 0.04, 0.25, 0.03, color = "#b28af0")
    ]
    if state.done { items = items.append(hudText("Yard clear", 0.5, 0.44, size = 36px, color = "#ffd166", align = "center")) }
    return items
}

game Switchyard {
    width = 11
    height = 9
    tickRate = 8
    saveVersion = 1
    instructions = "Stand on each violet switch and press Action. The pink gate opens when both switches are on. Reach the gold exit."
    initial = Yard(2, 4)
    step = advance
    draw = drawYard
    hud = yardHud
}

export Switchyard to "play/switchyard.html"

input puzzle = takeFile("takes/final.take")

video GateCut {
    let gate = puzzle.events<GateOpened>().exactlyOne()
    sequence [puzzle.window(gate.time - 500ms, gate.time + 1500ms).withCaption("SWITCHYARD")]
}

export GateCut to "film/gate-cut.mp4" at 30fps
