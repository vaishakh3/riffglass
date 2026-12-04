record Vault(map: Tilemap, x: Int, y: Int, guardX: Int, guardY: Int, coins: Int = 0, caught: Bool = false, won: Bool = false)

event CoinTaken(left: Int)
event Escaped(coins: Int)
event Caught(coins: Int)

sound Coin = tone(880, 90ms, endHz = 1320)

const level = tilemap([
    "#############",
    "#..o#.....o.#",
    "#.#.#.###.#.#",
    "#.#...#...#.#",
    "#.###.#.###.#",
    "#...#...#...#",
    "#.#.#####.#.#",
    "#o#.......#D#",
    "###########E#"
], [
        tileKind("#", "#72507a", solid = true),
        tileKind(".", "#2d2845"),
        tileKind("o", "#ffd166"),
        tileKind("D", "#f576aa", solid = true),
        tileKind("E", "#d8ff89")
])

system sneak(state: Vault, input: GridInput) -> Vault {
    if state.caught || state.won { return state }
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
    if state.map.solid(x, y) {
        x = state.x
        y = state.y
    }
    var map = state.map
    var coins = state.coins
    if map.at(x, y) == "o" {
        map = map.withTile(x, y, ".")
        coins = coins + 1
        playSound(Coin, gain = 0.5)
        emit CoinTaken(map.count("o"))
        if map.count("o") == 0 {
            for door in map.find("D") { map = map.withTile(door.x, door.y, ".") }
        }
    }
    if map.at(x, y) == "E" {
        emit Escaped(coins)
        return Vault(map, x, y, state.guardX, state.guardY, coins, false, true)
    }
    var guardX = state.guardX
    var guardY = state.guardY
    if input.tick % 2 == 0 {
        match map.path(guardX, guardY, x, y).at(0) {
            Some(step) {
                guardX = step.x
                guardY = step.y
            }
            None {}
        }
    }
    let caught = guardX == x && guardY == y
    if caught { emit Caught(coins) }
    return Vault(map, x, y, guardX, guardY, coins, caught)
}

fn draw(state: Vault) -> List<Tile> {
    var player = "#caff69"
    if state.caught { player = "#ff5d5d" }
    return state.map.tiles()
        .append(tile(state.guardX, state.guardY, "#ff8f5d"))
        .append(tile(state.x, state.y, player))
}

fn hud(state: Vault) -> List<HudItem> {
    var items = [hudText("Coins " + text(state.coins) + " of 3", 0.03, 0.03, size = 20px)]
    if state.caught { items = items.append(hudText("Caught", 0.5, 0.44, size = 36px, color = "#ff5d5d", align = "center")) }
    if state.won { items = items.append(hudText("Escaped", 0.5, 0.44, size = 36px, color = "#d8ff89", align = "center")) }
    return items
}

game VaultRun {
    width = 13
    height = 9
    tickRate = 6
    instructions = "Take the three gold coins to open the pink door, then reach the green exit. The orange guard follows you."
    initial = Vault(level, 1, 1, 9, 7)
    step = sneak
    draw = draw
    hud = hud
}

export VaultRun to "play/vault-run.html"
