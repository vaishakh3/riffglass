use "wharf.rg"
use "headland.rg"

// The crossing and the mooring are fixed. Vary the shoreline within a safe band.
pub const Berth = point3(1.61m, 0m, -24.06m)
pub const Crossing = 0m
pub const Bells = [point3(-5.53m, 0m, 13.65m), point3(5.476m, 0m, Crossing),
    point3(-5.53m, 0m, -13.3m)]

const seed: Int = control(625, min = 0, max = 9999, step = 1,
    label = "Island seed", description = "Redistribute the headlands, pines and grass outside the fairway.")
const bridgeRed: String = control("#d43320", label = "Rail colour", description = "Paint for both detail levels.")
const saffron = Lacquer("#ed9637", "#1e3a4c", "#482937", "#fee8c3", "#ff9738")
const jade = Lacquer("#197a80", "#9e291f", "#392237", "#ffcb85", "#ffac34")
pub input Workshop: Mesh = StiltHouse()
pub input Loft: Mesh = StiltHouse(HouseKind.Loft(), 6.285m, saffron)
pub input Tower: Mesh = StiltHouse(HouseKind.Belfry(), 6.69m, jade)
pub input Arch: Mesh = MoonBridge(rail = bridgeRed)
input bakery: Mesh = StiltHouse(detailed = false)
input attic: Mesh = StiltHouse(HouseKind.Loft(), 6.285m, saffron, false)
input hall: Mesh = StiltHouse(HouseKind.Belfry(), 6.69m, jade, false)
input arch: Mesh = MoonBridge(rail = bridgeRed, detailed = false)
input pier: Mesh = Pier(5.66m, 3.86m)
input piles: Mesh = Pier(5.66m, 3.86m, detailed = false)

fn stem() -> Mesh {
    let shade = revolve([
        point2(0m, -0.353m), point2(0.14m, -0.353m), point2(0.241m, -0.301m),
        point2(0.289m, -0.181m), point2(0.289m, 0.179m), point2(0.24m, 0.314m),
        point2(0.14m, 0.366m), point2(0m, 0.366m)
    ], 10).paint("#ff871c").material(0.02, 0.48, "#ff5e14", 3.69)
    let cap = cylinder(0.168m, 0.116m, 10).paint("#3a1e30")
    let ring = cylinder(0.296m, 0.024m, 10).paint("#b02616")
    let knot = cylinder(0.043m, 0.271m, 8).paint("#df3617")
    return merge([shade, cap.at(0m, 0.398m, 0m), cap.at(0m, -0.39m, 0m),
        ring.at(0m, 0.144m, 0m), ring.at(0m, -0.144m, 0m), knot.at(0m, -0.558m, 0m)])
}
input silk: Mesh = stem()

fn post() -> Mesh {
    let spar = box(0.109m, 2.915m, 0.109m).paint("#4b1f29").at(0m, 1.4m, 0m)
    let lintel = box(1.233m, 0.118m, 0.136m).paint("#ec4e20").at(0.381m, 2.579m, 0m)
    let tie = cylinder(0.038m, 0.286m, 7).paint("#311a30").at(0.685m, 2.422m, 0m)
    let cap = box(0.182m, 0.169m, 0.182m).paint("#fdb044").at(0m, 2.918m, 0m)
    let plinth = box(0.276m, 0.458m, 0.276m).paint("#a0311c").at(0m, 0.168m, 0m)
    return merge([spar, lintel, tie, cap, plinth, silk.at(0.685m, 1.859m, 0m)])
}
input standard: Mesh = post()

fn festoon() -> Mesh {
    let wire = range(9).map(i => point3(-4m + i * 1m, -0.864m * sin(22.5deg * i), 0m))
    let cord = curve3d(wire).tube(0.022m, 4, 4).paint("#512133")
    let support = box(0.107m, 3.55m, 0.107m).paint("#4e293e").at(0m, -1.68m, 0m)
    var flags = [cord, support.at(-4m, 0m, 0m), support.at(4m, 0m, 0m)]
    for i in range(13) {
        var tint = "#ea4324"
        if i % 3 == 1 { tint = "#ffdc6c" }
        if i % 3 == 2 { tint = "#218c90" }
        let flag = extrude([point2(-0.22m, 0.056m), point2(0.217m, 0.056m),
            point2(-0.036m, -0.566m)], 0.034m).paint(tint)
        let phase = 180deg * ((i + 1) / 14)
        let yaw = seeded(382, i) * 35deg - 15deg
        flags = flags.append(flag.rotate(11deg, yaw, -18deg * cos(phase))
                .at(-4m + (i + 1) * (8m / 14), -0.864m * sin(phase), 0m))
    }
    return merge(flags)
}
input line: Mesh = festoon()

fn crate() -> Mesh {
    let stave = box(0.705m, 0.799m, 0.74m).paint("#975332")
    let brace = box(0.796m, 0.081m, 0.819m).paint("#e49950")
    let stay = box(0.058m, 0.739m, 0.807m).paint("#e49950")
    let rim = merge([brace.at(0m, 0.364m, 0m), brace.at(0m, -0.364m, 0m),
        stay.at(0.346m, 0m, 0m), stay.at(-0.346m, 0m, 0m)])
    let belt = box(0.898m, 0.089m, 0.791m).paint("#d78847").rotate(0deg, 0deg, 45deg)
    return merge([stave, rim, belt]).at(0m, 0.412m, 0m)
}
input cargo: Mesh = crate()

fn cask() -> Mesh {
    let wood = revolve([
        point2(0m, 0m), point2(0.297m, 0m), point2(0.392m, 0.455m),
        point2(0.311m, 0.899m), point2(0m, 0.899m)
    ], 12).paint("#a16438")
    let ring = torus(0.334m, 0.037m, 12, 6).paint("#4f323a").material(0.33, 0.58)
    let belt = cylinder(0.397m, 0.083m, 12).paint("#342232").at(0m, 0.445m, 0m)
    return merge([wood, belt, ring.at(0m, 0.109m, 0m), ring.at(0m, 0.769m, 0m)])
}
input barrel: Mesh = cask()

fn dock() -> List<Node3D> {
    var houses = [
        object3d("bridge", Arch, point3(0m, 0m, Crossing)).withDetail(24m, arch),
        object3d("workshop", Workshop, point3(-10.523m, 0m, 6.328m), yaw = 65deg).withDetail(28m, bakery),
        object3d("loft", Loft, point3(10.661m, 0m, -6.296m), yaw = -65deg).withDetail(28m, attic),
        object3d("tower", Tower, point3(0.861m, 0m, -29.846m)).withDetail(31m, hall),
        object3d("first", pier, point3(-11.883m, 0m, Crossing)).withDetail(25m, piles),
        object3d("second", pier, point3(11.883m, 0m, Crossing)).withDetail(25m, piles),
        object3d("landing", pier, point3(-5.289m, 0m, -26.697m), yaw = 90deg).withDetail(25m, piles),
        object3d("jetty", pier, point3(7.058m, 0m, -26.555m), yaw = 90deg).withDetail(25m, piles),
        object3d("flags", line, point3(-7.726m, 4.437m, 7.575m), yaw = 65deg, scale = 0.904),
        object3d("festival", line, point3(7.772m, 4.437m, -5.042m), yaw = -65deg, scale = 0.936),
        object3d("port", standard, point3(-1.388m, 1.4m, -26.714m)),
        object3d("starboard", standard, point3(4.621m, 1.4m, -26.714m), yaw = 180deg),
        object3d("vat1", barrel, point3(-7.245m, 1.4m, 5.284m)),
        object3d("vat2", barrel, point3(-7.436m, 1.4m, 4.44m), scale = 0.87),
        object3d("vat3", barrel, point3(8.535m, 1.4m, -8.951m)),
        object3d("vat4", barrel, point3(3.479m, 1.4m, -27.011m), scale = 0.822),
        object3d("vat5", barrel, point3(6.982m, 1.4m, -24.488m)),
        object3d("cargo", cargo, point3(-2.543m, 1.4m, -26.968m), yaw = -9deg),
        object3d("pack", cargo, point3(-2.492m, 2.218m, -26.947m), yaw = 6deg, scale = 0.766),
        object3d("pack2", cargo, point3(-3.652m, 1.4m, -26.717m), yaw = 7deg),
        object3d("parcel", cargo, point3(5.824m, 1.4m, -24.231m), yaw = -16deg)
    ]
    for sign in [-1, 1] {
        let side = text(sign + 1)
        let x = sign * 5.4m
        let h = 1.4m + 3.44m * 0.64
        houses = houses.concat([
            object3d("archLamp" + side, standard, point3(x, h, 1.122m), yaw = 90deg * (sign + 1)),
            object3d("gateLamp" + side, standard, point3(sign * 9.072m, 1.4m, 1.546m), yaw = -90deg),
            object3d("dockLamp" + side, standard, point3(0.95m + sign * 7.238m, 1.4m, -24.175m), yaw = -90deg),
            object3d("box" + side, cargo, point3(sign * 10.271m, 1.4m, 1.072m), yaw = sign * 3deg)
        ])
    }
    return houses
}

pub input Tree: Mesh = ShorePine()
input tree: Mesh = ShorePine(detailed = false)
const red = Foliage("#412435", "#5e133d", "#d03623", "#ffad34")
input flame: Mesh = ShorePine(61, 4.418m, red)
input rust: Mesh = ShorePine(61, 4.418m, red, false)
pub input Basalt: Mesh = Stack()
input low: Mesh = Stack(detailed = false)
input cliff: Mesh = Stack(93, 9.21m, 8.43m, "#434764", "#517955")
input ridge: Mesh = Stack(93, 9.21m, 8.43m, "#434764", "#517955", false)
pub input Grass: Mesh = Sedge()
pub input Summit: Mesh = Headland()
input ridgePair: Mesh = Headland(91, 8.767m)
input rush: Mesh = Sedge(detailed = false)

// Share two sets of meshes between banks. Plant crowns follow the stone's
// local scale. The salt line, wet side and summit remain separate placements.
fn crop(i: Int, at: Point3, yaw: Angle, size: Float, seed: Int) -> List<Node3D> {
    let key = text(i)
    let outcrop = object3d("rock" + key, Basalt, at, yaw = yaw, scale = size).withDetail(25m, low)
    let crown = at.add(point3(0m, 2.19m * size, 0m))
    let gust = seeded(seed + 44, i) * 70deg - 35deg
    let scale = (0.752 + 0.383 * seeded(seed + 9, i)) * size
    var trunk = object3d("pine" + key, Tree, crown, yaw = gust, scale = scale).withDetail(27m, tree)
    if i % 4 == 1 {
        trunk = object3d("pine" + key, flame, crown, yaw = gust, scale = scale).withDetail(27m, rust)
    }
    let tuft = at.add(point3(1.303m * size, 2.071m * size, 0.277m * size).rotated(yaw))
    let reed = object3d("grass" + key, Grass, tuft, yaw = gust, scale = size).withDetail(21m, rush)
    let boulder = at.add(point3(-1.893m * size, -0.321m, 2.629m * size).rotated(yaw))
    let rock = object3d("shingle" + key, low, boulder, yaw = gust, scale = size * 0.587)
    return [outcrop, trunk, reed, rock]
}

fn island(seed: Int) -> List<Node3D> {
    var nodes: List<Node3D> = []
    for i in range(22) {
        let side = i % 2 * 2 - 1
        let row = roundDown(i / 2)
        let z = 31m - row * 6.656m + seeded(seed, i) * 1.648m
        var x = 11.826m + seeded(seed + 19, i) * 3.705m
        if (side < 0 && abs((z - 6m) / 1m) < 9) || (side > 0 && abs((z + 6m) / 1m) < 9) {
            x = x + 5.892m
        }
        let size = 0.734 + seeded(seed + 15, i) * 0.537
        let yaw = 180deg * seeded(seed + 4, i) - 90deg * side
        nodes = nodes.concat(crop(i, point3(side * x, -0.133m, z), yaw, size, seed))
    }
    for i in range(22) {
        let side = i % 2 * 2 - 1
        let z = 31m - roundDown(i / 2) * 7.12m
        let x = side * (23m + seeded(seed + 65, i) * 6m)
        let size = 0.719 + seeded(seed + 7, i) * 0.925
        let yaw = seeded(seed + 2, i) * 271deg
        nodes = nodes.append(object3d("cliff" + text(i), cliff, point3(x, 0m, z), yaw = yaw, scale = size)
                .withDetail(38m, ridge))
        let summit = point3(x, 8.152m * size, z)
        nodes = nodes.append(object3d("summit" + text(i), tree, summit, yaw = yaw, scale = 1.291 * size))
    }
    // Islets recede into gaps between the nearer headlands.
    for i in range(27) {
        let angle = i * 360deg / 27
        let distance = 59m + seeded(seed + 37, i) * 29m
        let x = distance * cos(angle)
        let z = distance * sin(angle)
        let size = 1.416 + seeded(seed + 12, i) * 2.536
        var rock = Summit
        if i % 2 == 1 { rock = ridgePair }
        nodes = nodes.append(object3d("islet" + text(i), rock, point3(x, -1.627m, z),
            yaw = 153deg * i, scale = size))
    }
    return nodes
}

input surf: Texture = ripples(256, 122, 0.771)
const sea = sheet(550m, 550m, 5, 5).paint("#075776")
    .material(0.09, 0.094).mirroring(1.72).drifting(surf, 0.784, "#ffeabe")
pub const Village = [object3d("sea", sea, point3(0m, 0m, 0m))].concat(island(seed)).concat(dock())

// Equirectangular sky with a warm opening to the north-west. Periodic
// longitude keeps the two ends of the sky matched, including in reflections.
fn evening() -> Surface {
    let u = fieldInput("u")
    let h = fieldInput("v").scale(-1, 0.5)
    let azimuth = u.wave().scale(0.428, 0.5)
    let haze = colorField("#ffe4a9").mix(colorField("#f78a5b"), h.smoothstep(0.004, 0.081))
    let upper = colorField("#9a6e9c").mix(colorField("#183e6a"), h.smoothstep(0.123, 0.288))
    let day = haze.mix(upper, h.smoothstep(0.048, 0.144))
    let fold = noiseField(azimuth.scale(17), h.scale(93), 153)
    let feather = noiseField(azimuth.scale(54), h.scale(139), 343)
    let cloud = fold.add(feather.scale(0.488)).smoothstep(0.746, 1.109)
    let rim = day.mix(colorField("#ffc58c"), cloud.multiply(h.smoothstep(0.101, 0.21).oneMinus()))
    let radius = u.scale(2, -0.866).hypot(h.scale(1, -0.114))
    let flare = rim.mix(colorField("#ffbb62"), radius.smoothstep(0.021, 0.156).oneMinus())
    let disk = flare.mix(colorField("#fffecd"), radius.smoothstep(0.022, 0.024).oneMinus())
    return surface(disk.mix(colorField("#ffd3bb"), h.scale(-1).smoothstep(0, 0.236)))
}
input sunset: Texture = bakeSurface(evening(), 1024)

pub fn dusk(nodes: List<Node3D>, view: View3D) -> Scene3D {
    return scene3d(nodes, view, "#ffbd8d")
        .lit(point3(-0.459m, 0.438m, -1m), "#ffc186", 2.792, "#afd5ff", 0.801)
        .withSkyImage(sunset, 1.49, true, shownAt = 2.054)
        .withLamp(point3(0.413m, 2.226m, -25.649m), "#ff8243", 6.53, 5.229m)
        .withLamp(point3(-6.23m, 2.703m, 7.854m), "#ff793c", 7.048, 5.721m)
        .withLamp(point3(6.249m, 2.705m, -4.549m), "#ff7940", 6.957, 5.711m)
        .withShadows(0.925).withShadowMaps(1024, 2)
        .withHaze("#dda2ae", 0.017, "srgb")
        .graded(0.941, "aces")
}
