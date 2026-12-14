use "alpine.rg"
use "hare.rg"

// Irregular snow skirts. Each tier has a dark lip visible from downhill.
fn bough(width: Length, depth: Length, h: Length, angle: Angle) -> Mesh {
    let needles = loft([
        section(0m, width * 0.93, depth * 0.96),
        section(0.115m, width, depth),
        section(1.64m, 0.06m, 0.06m)
    ], 9, 1).rotate(-90deg, angle, 0deg).paint("#12505b")
    let top = loft([
        section(0.24m, width * 0.91, depth * 0.938),
        section(0.376m, width * 0.862, depth * 0.901),
        section(1.06m, width * 0.43, depth * 0.414),
        section(1.71m, 0.096m, 0.102m)
    ], 9, 1).rotate(-90deg, angle, 0deg).paint("#c8e4ff")
    return merge([needles, top]).at(0m, h, 0m)
}

input spruce: Mesh = merge([
    cylinder(0.169m, 2.88m, 7).paint("#592f2b").at(0m, 0.296m, 0m),
    bough(2.59m, 2.23m, 0.48m, 0deg),
    bough(2.18m, 1.97m, 1.36m, 71deg),
    bough(1.59m, 1.41m, 2.21m, 173deg),
    bough(1.17m, 1.003m, 3.04m, 51deg)
])
input pine: Mesh = merge([
    cone(1.34m, 3.12m, 7).paint("#134854").at(0m, 2.096m, 0m),
    cone(1.196m, 3m, 7).paint("#b1d4fe").at(0m, 2.51m, 0m),
    cone(0.93m, 2.33m, 7).paint("#1d5462").at(0m, 3.21m, 0m),
    cone(0.847m, 2.373m, 7).paint("#dbedff").at(0m, 3.559m, 0m)
])

fn forest(i: Int) -> Node3D {
    let side = (i % 2) * 2 - 1
    let z = 152m - 1.08m * i + seeded(344, i) * 7m
    let row = round((121m - z) / 23m)
    var d = 13.4m + seeded(123, i) * 19m
    if abs((121m - z - row * 23m) / 1m) < 6.65 && (side == 1 - 2 * (row % 2)) {
        d = max(21, d / 1m) * 1m
    }
    let size = seeded(36, i) * 1.17 + 0.66
    return object3d("spruce" + text(i), spruce, snowLine(side * d, z),
        yaw = seeded(53, i) * 360deg, scale = size, roll = (seeded(101, i) - 0.5) * 8deg)
        .withDetail(41m, pine)
}

// Timber sorting houses. Positive Z faces the arriving skier.
fn window() -> Mesh {
    let timber = box(1.078m, 1.57m, 0.25m).paint("#582831")
    let pane = box(0.847m, 1.271m, 0.092m).paint("#ffbd39")
        .material(emissive = "#ffb02b", emissiveStrength = 2.2).at(0m, 0m, 0.107m)
    let mullion = box(0.074m, 1.361m, 0.103m).paint("#833827").at(0m, 0m, 0.136m)
    let crossing = box(0.958m, 0.065m, 0.102m).paint("#822825").at(0m, 0.115m, 0.142m)
    let sill = box(1.23m, 0.178m, 0.42m).paint("#381d30").at(0m, -0.826m, 0.036m)
    let snow = box(1.27m, 0.119m, 0.38m).paint("#fff8fb").at(0m, -0.736m, 0.142m)
    return merge([timber, pane, mullion, crossing, sill, snow])
}
input pane: Mesh = window()

fn siding() -> Mesh {
    let panels = range(8).map(i =>
        box(5.95m, 0.054m, 5.075m).paint("#6b3129").at(0m, 0.665m + i * 0.364m, 0m))
    let end = pane.at(1.898m, 1.94m, 2.53m)
    let side = pane.rotate(0deg, 90deg, 0deg).at(2.97m, 1.931m, 1.327m)
    let pillar = box(0.273m, 5.1m, 0.272m).paint("#47252a").at(2.874m, 1.054m, 2.453m)
    let brace = merge([pillar, pillar.at(0m, 0m, -4.906m), end, end.at(-3.796m, 0m, 0m), side, side.at(0m, 0m, -2.654m)])
    let base = box(6.086m, 2.21m, 5.18m).paint("#43364c").at(0m, -0.711m, 0m)
    let fill = box(5.86m, 3.22m, 5m).paint("#ad542e").at(0m, 1.964m, 0m)
    let frame = box(1.42m, 2.81m, 0.33m).paint("#4f2727").at(0m, 1.539m, 2.5m)
    let door = box(1.16m, 2.58m, 0.166m).paint("#bc2023").at(0m, 1.501m, 2.633m)
    let light = pane.scale(0.81, 0.6, 1).at(0m, 2.13m, 2.667m)
    let step = box(2.13m, 0.91m, 0.918m).paint("#522632").at(0m, -0.196m, 2.976m)
    return merge([base, fill, merge(panels), brace, brace.rotate(0deg, 180deg, 0deg), frame, door, light, step])
}

fn roof() -> Mesh {
    let side = box(4.215m, 0.308m, 6.37m).paint("#742630").at(2.01m, 0m, 0m)
    let cap = box(4.346m, 0.448m, 6.602m).paint("#f9f7f7").at(1.892m, 0.342m, 0m)
    let edge = box(0.24m, 0.42m, 6.45m).paint("#ce3920").at(4.104m, -0.029m, 0m)
    let eave = merge([side, cap, edge]).rotate(0deg, 0deg, -29deg)
    let attic = extrude([point2(-2.97m, -0.122m), point2(2.97m, -0.122m), point2(0m, 1.65m)], 5.025m).paint("#63302b")
    let chimney = box(0.9m, 2.21m, 1.093m).paint("#943a2a").at(1.94m, 4.99m, -1.055m)
    let rim = box(1.061m, 0.361m, 1.24m).paint("#46212b").at(1.94m, 6.077m, -1.055m)
    let crown = box(1.18m, 0.193m, 1.36m).paint("#fffafa").at(1.94m, 6.321m, -1.055m)
    let sign = letter().scale(5.2, 5.2, 5.2).at(0m, 4.058m, 2.514m)
    return merge([eave.at(0m, 5.127m, 0m), eave.rotate(0deg, 180deg, 0deg).at(0m, 5.127m, 0m),
        attic.at(0m, 3.471m, 0m), chimney, rim, crown, sign])
}

pub input Chalet: Mesh = merge([siding(), roof()])

fn lodge(i: Int) -> Node3D {
    let side = 1 - 2 * (i % 2)
    let size = 0.83 + 0.23 * seeded(27, i)
    let base = snowLine(side * 13.674m, 121m - i * 23m)
    return object3d("post" + text(i), Chalet, base,
        scale = size, yaw = -side * (32deg + 24deg * seeded(734, i)))
}

const lodges = objectGrid(range(12).map(i => lodge(i)), 16m)
const woods = objectGrid(range(284).map(i => forest(i)), 24m)
pub fn village(at: Point3) -> List<Node3D> {
    let down = at.add(point3(0m, -10m, -47m))
    return woods.along(at, down, 44m).concat(lodges.along(at, down, 41m))
}
