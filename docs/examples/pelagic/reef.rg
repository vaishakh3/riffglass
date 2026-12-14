use "coral.rg"

// The lagoon is forty metres across. The water catches the sky eight metres
// above the origin and slopes of pale sand undulate five metres below it.
fn sunlitWater() -> Surface {
    let x = fieldInput("x")
    let z = fieldInput("z")
    let t = fieldInput("time")
    let tide = noiseField(x.scale(0.31).add(t.scale(0.16)), z.scale(0.5), 81)
    let swell = noiseField(x.scale(0.64).subtract(t.scale(0.15)), z.scale(1.4).add(tide), 601)
    let chop = noiseField(x.scale(2.3).add(t.scale(0.18)), z.scale(4).add(swell), 67)
    let depth = tide.scale(0.28).add(swell.scale(0.56)).add(chop.scale(0.16))
    let wash = colorField("#205061").mix(colorField("#26accc"), depth.smoothstep(0.29, 0.67))
    let foam = wash.mix(colorField("#96e6db"), depth.smoothstep(0.57, 0.68))
    let dx = x.scale(0.087, -0.42)
    let dz = z.scale(0.087, 0.68)
    let spot = dx.multiply(dx).add(dz.multiply(dz)).subtract(depth.scale(1.03))
    let sun = colorField("#fff2c6").multiply(spot.smoothstep(-0.56, -0.13).oneMinus().scale(4))
    return surface(colorField("#102d3a")).withEmission(foam.add(sun))
}

fn shoals() -> Surface {
    let x = fieldInput("x")
    let z = fieldInput("z")
    let drift = noiseField(x.scale(0.65), z.scale(0.33), 8)
    let bank = noiseField(x.scale(0.13), z.scale(0.17), 201)
    let stones = noiseField(x.scale(5), z.scale(5), 22)
    let ripple = x.scale(0.78).subtract(z.scale(2.05)).add(drift).add(bank).wave()
    let grit = colorField("#5e4d38").mix(colorField("#d8bd8e"), stones)
    let sand = colorField("#d4a66b").mix(colorField("#fff1ca"), ripple.scale(0.36, 0.46))
    let tint = bank.add(drift.scale(0.39)).add(stones.scale(0.19)).smoothstep(0.85, 1.17)
    return surface(sand.mix(grit, tint)).withRoughness(fieldValue(0.94))
}

fn strata() -> Surface {
    let x = fieldInput("x")
    let y = fieldInput("y")
    let z = fieldInput("z")
    let normal = fieldInput("ny")
    let along = x.add(z.scale(0.79))
    let flow = noiseField(x.scale(0.48), z.scale(0.54), 912)
    let pits = noiseField(along.scale(3.17), y.scale(6.8).subtract(z), 73)
    let crust = noiseField(x.scale(1.12).add(y), z.scale(1.25).subtract(y.scale(0.53)), 104)
    let bands = y.scale(0.82).add(flow.scale(0.6)).add(pits.scale(0.22)).wave()
    let bright = pits.scale(0.35).add(bands.scale(0.28)).add(crust.scale(0.37))
    let stone = colorField("#230f28").mix(colorField("#cf7852"), bright.power(2.4))
    let algae = normal.add(crust.scale(0.66)).smoothstep(0.78, 1.2)
    let turf = colorField("#4d373d").mix(colorField("#d9a45a"), bright.power(2))
    return surface(stone.mix(turf, algae)).withRoughness(fieldValue(0.91))
}

const pool = sheet(160m, 160m, 4, 4).rotate(180deg, 0deg, 0deg)
    .withSurface(sunlitWater()).castsShadow(false)
const dunes = sheet(132m, 132m, 88, 88).raised(1.69m, 24, 22, 5).withSurface(shoals())
const horizon = box(148m, 17m, 1m).paint("#05344a").castsShadow(false)
const limestone = strata()

// Layered pinnacles and low shelves share the same outcrop silhouette.
fn ridge(seed: Int, radius: Length, height: Length) -> Mesh {
    var levels = [section(-0.54m, radius * 1.86, radius * 1.48, exponent = 2.75)]
    for i in range(8) {
        let t = i / 7.0
        let r = radius * (1.72 + 0.61 * seeded(seed, i) - 0.65 * t)
        let x = radius * (0.19 * seeded(seed + 27, i) - 0.05 + 0.36 * t)
        let z = radius * (0.29 * seeded(seed + 16, i) - 0.19)
        levels = levels.append(section(t * height, r, 0.85 * r, x, z, 1.9 + seeded(seed + 2, i) * 1.6))
    }
    let cap = section(height + 0.19m, 0.78 * radius, 0.63 * radius, 0.36 * radius, exponent = 2.7)
    return loft(levels.append(cap), 15).rotate(-90deg, 0deg, 0deg)
}

fn weather(mesh: Mesh, depth: Length, divide: Int = 0) -> Mesh {
    let x = fieldInput("x")
    let y = fieldInput("y")
    let z = fieldInput("z")
    let base = noiseField(x.scale(0.7).add(z.scale(0.35)), y.scale(1.83).subtract(z), 152)
    let tooth = noiseField(x.scale(1.82).add(y), z.scale(2.1).subtract(y.scale(2.78)), 54)
    let bump = base.scale(1.1, -0.77).add(tooth.scale(0.77))
    return mesh.displaced(depth, bump, divide).smooth(53deg).withSurface(limestone)
}

const bluff = weather(merge([
    ridge(71, 3.8m, 10.88m),
    ridge(39, 2.8m, 7.3m).at(-2.5m, 0m, -0.4m).rotate(0deg, 38deg, 0deg),
    ridge(159, 2.6m, 3.82m).at(-1m, 0m, -3.7m),
    ridge(17, 2.01m, 5.81m).at(2.31m, 0m, -2.56m)
]), 0.96m)
const shoal = merge([
    ridge(1, 1.44m, 1.04m),
    ridge(18, 1.2m, 0.66m).at(-0.97m, 0m, 0.68m),
    ridge(37, 0.68m, 0.54m).at(0.91m, 0m, 0.76m)
])
const shelf = weather(shoal, 0.32m, 1)
const bank = weather(shoal, 0.32m)

fn gateway() -> Mesh {
    let arc = curve3d([
        point3(-8m, 0m, 0m), point3(-7.1m, 5.7m, 0.6m), point3(-5.76m, 8.1m, 0m),
        point3(-2.31m, 10.31m, -1.05m), point3(0.5m, 10.72m, -0.84m),
        point3(3.9m, 9.81m, 0.31m), point3(6.27m, 8m, 0m), point3(7.4m, 3m, 0m),
        point3(8.69m, 0m, -1.64m)
    ])
    var rocks = [arc.tube(1.31m, 11, 5, twist = 32deg)]
    for i in range(17) {
        let p = arc.pointAt(i / 16.0)
        let stone = ridge(94 + i, 1.2m + seeded(84, i) * 0.95m, 2.23m + seeded(25, i) * 0.68m)
        rocks = rocks.append(stone.rotate(4deg, i * 57deg, 9deg).at(p.x, p.y - 1.15m, p.z))
    }
    return weather(merge(rocks), 0.46m, 1)
}

const arch = gateway()

pub input TableCoral: Mesh = Tables()
pub input Grass: Mesh = Eelgrass()
input short: Mesh = Eelgrass(blades = 10, steps = 1)
input rim: Mesh = Tables(9)
pub input Fan: Mesh = SeaFan()
pub input Violet: Mesh = Sponges()
input sprig: Mesh = SeaFan(light = true)
input pots: Mesh = Sponges(sides = 6)

fn garden(tag: String, x: Length, y: Length, z: Length, yaw: Angle, size: Float) -> List<Node3D> {
    let origin = point3(x, y, z)
    let foot = point3(x + 0.26m * size * sin(yaw), y + 0.97m * size, z + 0.26m * size * cos(yaw))
    let left = point3(x - 0.86m * size * cos(yaw), y + 0.76m * size, z + 0.86m * size * sin(yaw))
    let offset = point3(x + 1.36m * size * cos(yaw), y + 0.29m * size, z - 1.36m * size * sin(yaw))
    let right = point3(x + 0.86m * size * sin(yaw), y + 0.42m * size, z + 0.86m * size * cos(yaw))
    return [
        object3d("rock" + tag, shelf, origin, yaw = yaw, scale = size).withDetail(13m, bank),
        object3d("fan" + tag, Fan, foot, yaw = yaw, scale = size * 0.93, roll = -11deg).withDetail(13m, sprig),
        object3d("plates" + tag, TableCoral, offset, yaw = yaw, scale = size * 0.84).withDetail(11m, rim),
        object3d("grass" + tag, Grass, right, yaw = yaw - 28deg, scale = 0.74 * size)
            .withDetail(15m, short).playing("sway", -55ms * round(size * 61)),
        object3d("pots" + tag, Violet, left, yaw = yaw, scale = size * 0.9).withDetail(11m, pots)
    ]
}

fn bed() -> List<Node3D> {
    var nodes = [
        object3d("surface", pool, point3(0m, 8m, 0m)),
        object3d("sand", dunes, point3(0m, -5.81m, 0m)),
        object3d("arch", arch, point3(0m, -5m, -19m))
    ]
    for i in range(4) {
        let d = i * 90deg
        nodes = nodes.append(object3d("deep" + text(i), horizon, point3(70m * sin(d), 0m, 70m * cos(d)), yaw = d))
    }
    for i in range(33) {
        let d = (i - 16) * 10deg
        let r = 31m + 6m * seeded(12, i)
        nodes = nodes.append(object3d("bluff" + text(i), bluff,
            point3(sin(d) * r, -5.4m, cos(d) * r), yaw = d + seeded(7, i) * 45deg,
            scale = 0.76 + seeded(1, i) * 0.87))
    }
    for i in range(26) {
        let d = (i - 12) * 12deg
        let r = 22m + 3.3m * seeded(18, i)
        nodes = nodes.append(object3d("edge" + text(i), bluff,
            point3(sin(d) * r, -6.4m, cos(d) * r), yaw = d + seeded(22, i) * 80deg,
            scale = 0.26 + seeded(81, i) * 0.41))
    }
    for i in range(21) {
        let d = (i - 10) * 14deg
        let r = 13.8m + 6.6m * seeded(297, i)
        nodes = nodes.concat(garden(text(i), r * sin(d), -5.34m, r * cos(d), d + seeded(4, i) * 61deg,
            0.89 + seeded(19, i) * 0.69))
    }
    return nodes.concat(garden("Cove", -4.34m, -5.18m, 11.72m, -26deg, 1.25))
        .concat(garden("Trail", 5.16m, -5.18m, 9.25m, 6deg, 1.14))
        .concat(garden("West", -5.61m, -5.23m, -3.72m, 71deg, 1.04))
        .concat(garden("East", 7.27m, -5.15m, -1.74m, 145deg, 0.86))
        .concat(garden("North", -1.32m, -5.35m, -9.2m, 14deg, 0.87))
        .concat(garden("Rise", 4.53m, -5.29m, -14.65m, 94deg, 1.23))
        .concat(garden("Ledge", -6.39m, -0.29m, -17.5m, 13deg, 1.39))
        .concat(garden("Shelf", 6.43m, 1.1m, -17.92m, 27deg, 1.01))
}
const floor = bed()
pub fn habitat() -> List<Node3D> { return floor }

pub fn lagoon(objects: List<Node3D>, view: View3D) -> Scene3D {
    return scene3d(objects, view, "#055772")
        .lit(point3(1.87m, 3m, -1.73m), "#ffebbb", 3.37, "#90d6f2", 0.37)
        .withGround("#529aae")
        .underwater(8m, 22m, "#044966", 0.67, 0.64, 6.25m, 0.82)
        .withShadows(0.88)
        .graded(0.92, "aces")
        .withBloom(0.07, 1.3)
}
