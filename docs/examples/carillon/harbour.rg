// A sunset seen from the open bell chamber. The horizon, the far headland
// and the roofs are at different depths, so they separate under a moving eye.
// Allow the camera to look up inside a bell. Keep the horizon and the
// reflection under the sun fixed when we extend the stage for those shots.
const u = fieldInput("u").scale(1.5, -0.25)
const v = fieldInput("v").scale(3, -1)
const vapor = noiseField(u.scale(11), v.scale(24), 391)
const threads = noiseField(u.scale(52), v.scale(150), 77)
const bands = vapor.add(threads.scale(0.22)).smoothstep(0.578, 0.76)
    .multiply(v.smoothstep(0.2, 0.53)).scale(0.55)
const air = colorField("#0a2853").mix(colorField("#3da4b6"), v.smoothstep(0.205, 0.477))
    .mix(colorField("#ffcc98"), v.smoothstep(0.381, 0.518))
    .mix(colorField("#fe7336"), v.smoothstep(0.468, 0.556))
    .mix(colorField("#ffefc0"), bands)
const distance = u.scale(2.565, -1.535).hypot(v.scale(1, -0.537))
const evening = air.mix(colorField("#ffae58"), distance.smoothstep(0.016, 0.19).oneMinus().scale(0.77))
input sky: Texture = bakeSurface(surface(evening), 512)
input backdrop: Mesh = box(265.5m, 207m, 0.16m).paint("#000000")
    .material(0, 1, "#ffffff", 0.905).withGlowMap(sky).smoothTextures(1, "linear").castsShadow(false)
input sun: Mesh = cylinder(1.637m, 0.06m, 84).rotate(90deg, 0deg, 0deg)
    .paint("#ffeebf").material(0, 1, "#ffbb51", 5.9).castsShadow(false)

fn mountain(j: Int, k: Int) -> Point2 {
    let x = j / 60
    let angle = j * 24deg + k * 111deg
    let west = clamp(1 - x * 1.56, 0, 1)
    let east = clamp(x * 2.9 - 2.15, 0, 1)
    let coast = (sin(angle) * 0.36 + sin(angle * 0.367) * 0.69 + seeded(22 + k, j) * 0.27)
    let mass = west * (14 - k * 3.3) + east * (16 - k * 5)
    return point2(74m * (x - 0.5), 1.3m + 0.97m * k + mass * 1m + coast * 1.6m)
}

fn crest(i: Int, ink: String) -> Mesh {
    let ridge = range(181).map(j => mountain(j - 60, i))
    let line = ridge.append(point2(111m, -4m)).append(point2(-111m, -4m))
    return extrude(line, 0.46m).paint(ink).material(0, 1, ink, 0.82).castsShadow(false)
}

input headland: Mesh = crest(0, "#a47482")
input cliff: Mesh = crest(1, "#55466e")
input crag: Mesh = crest(2, "#1e3955")

const waterU = fieldInput("u").scale(3, -1)
const waterV = fieldInput("v")
const ripples = noiseField(waterU.scale(22), waterV.scale(240), 771)
const swell = noiseField(waterU.scale(75), waterV.scale(278), 548)
const glint = waterU.scale(1, -0.611).abs().smoothstep(0.002, 0.059).oneMinus()
    .multiply(ripples.add(swell.scale(0.4)).smoothstep(0.63, 0.85))
const tide = colorField("#063252").mix(colorField("#4eacba"), ripples.scale(0.65).add(swell.scale(0.14)))
    .mix(colorField("#ffe089"), glint)
input water: Texture = bakeSurface(surface(tide), 512)
input sea: Mesh = sheet(240m, 68m, 4, 4).withTexture(water).withGlowMap(water)
    .smoothTextures(3, "linear").material(0.2, 0.42, "#b0c4fa", 0.28).castsShadow(false)

fn yacht(ink: String) -> Mesh {
    let hull = extrude([point2(-1.7m, 0.312m), point2(-1.177m, -0.103m),
        point2(1.14m, -0.103m), point2(1.64m, 0.316m)], 0.625m)
    let canvas = extrude([point2(-1.297m, 0.548m), point2(-0.074m, 0.456m),
        point2(-0.15m, 2.886m)], 0.031m)
    let jib = extrude([point2(0.027m, 0.451m), point2(1.339m, 0.533m),
        point2(0.027m, 2.311m), point2(-0.089m, 2.663m)], 0.028m)
    return merge([hull.paint("#162c48"), box(3.361m, 0.055m, 0.689m).at(0m, 0.309m, 0m).paint(ink),
        canvas.paint("#fff4d4").material(0.01, 0.92, "#ffd171", 0.61),
        jib.paint(ink).material(0.01, 0.92, ink, 0.352),
        cylinder(0.03m, 2.896m, 6).at(-0.05m, 1.779m, 0m).paint("#502d32"),
        extrude([point2(-0.034m, 3.226m), point2(0.644m, 3.057m), point2(-0.034m, 2.961m)], 0.035m)
            .paint(ink)]).castsShadow(false)
}
input corallo: Mesh = yacht("#f23d25")
input azzurro: Mesh = yacht("#49c8d4")
input keel: Mesh = sphere(1m, 12).scale(1.911, 0.009, 0.705).paint("#14586c").castsShadow(false)
pub fn harbour(t: Time) -> List<Node3D> {
    let sunward = point3(5.92m + sin(6deg * (t / 1s)) * 0.377m, -0.762m, -13.4m)
    let breeze = sin(129deg * (t / 1s))
    let home = point3(6.337m, -0.784m, -23m)
    return [
        object3d("evening", backdrop, point3(0m, 2.534m, -54m)),
        object3d("sun", sun, point3(16.52m, -0.023m, -48m)),
        object3d("reef", headland, point3(-1.2m, -3.14m, -44m)),
        object3d("cliff", cliff, point3(2.14m, -5.04m, -38m)),
        object3d("crag", crag, point3(-2.2m, -6.75m, -29m)),
        object3d("coral", corallo, sunward, scale = 0.672, roll = 3deg * breeze, yaw = 24deg),
        object3d("wake", keel, sunward, scale = 0.672, yaw = 24deg),
        object3d("cloud", azzurro, home, scale = 0.536, roll = -4deg * breeze, yaw = -37deg),
        object3d("lee", keel, home, scale = 0.536, yaw = -37deg),
        object3d("sea", sea, point3(0m, -0.806m, -22m))
    ]
}
