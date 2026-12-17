// Northbound under the glasshouses. One arch bay is ten metres long.
pub fn plane(index: Int) -> Float {
    return (index + 1) * 40
}
pub fn lane(index: Int) -> Float {
    let line: List<Float> = [-3.9, 3.9, 0.5, -4.75, 4.45, -1.25]
    match line.at(index) {
        Some(x) { return x }
        None { return 0 }
    }
}

fn glow(m: Mesh, hex: String, power: Float) -> Mesh {
    return m.paint(hex).material(0.07, 0.24, hex, power)
}
fn anodized(m: Mesh) -> Mesh {
    return m.paint("#375272").material(0.74, 0.29).clearcoat(0.35, 0.23)
}

// A warm disc over the run-out, seen between the ribs and reflected in the hull.
fn twilight() -> Surface {
    let u = fieldInput("u")
    let h = fieldInput("v").scale(-1, 0.5)
    let day = colorField("#ff5446").mix(colorField("#ff8c56"), h.smoothstep(-0.012, 0.046))
    let space = day.mix(colorField("#a75485"), h.smoothstep(0.045, 0.094))
        .mix(colorField("#144985"), h.smoothstep(0.058, 0.137))
        .mix(colorField("#081137"), h.smoothstep(0.14, 0.296))
    let tide = u.wave().scale(6)
    let cloud = noiseField(tide, h.scale(96), 68).scale(0.76)
        .add(noiseField(tide.scale(5), h.scale(380), 26).scale(0.24))
    let mist = cloud.smoothstep(0.54, 0.81).multiply(h.smoothstep(0.064, 0.2).oneMinus())
    let flare = u.scale(2, -1.025).hypot(h.scale(1, -0.046))
    let sun = space.mix(colorField("#ffac98"), mist.scale(0.71))
        .mix(colorField("#ffe889"), flare.smoothstep(0.012, 0.064).oneMinus().scale(0.63))
        .mix(colorField("#fffeda"), flare.smoothstep(0.022, 0.027).oneMinus())
    return surface(sun.mix(colorField("#232542"), h.scale(-1).smoothstep(0.002, 0.046)))
}
pub input twilightSky: Texture = bakeSurface(twilight(), 512)

fn rib() -> Mesh {
    let rail = curve3d([
        point3(-11.72m, -4m, 0m), point3(-11.45m, 1.3m, 0m),
        point3(-10.33m, 5.48m, -0.55m), point3(-7.57m, 9.75m, -2.16m),
        point3(-4.49m, 11.43m, -3.55m), point3(0m, 12.45m, -4.29m),
        point3(4.49m, 11.43m, -3.55m), point3(7.57m, 9.75m, -2.16m),
        point3(10.33m, 5.48m, -0.55m), point3(11.45m, 1.3m, 0m), point3(11.72m, -4m, 0m)
    ])
    let span = rail.tube(0.427m, 8, 3).smooth(64deg)
    let trim = rail.tube(0.117m, 6, 3).at(0m, -0.119m, 0.443m)
    return merge([
        anodized(span), glow(trim, "#257fff", 1.71),
        rail.tube(0.126m, 6, 3).at(0m, 0m, -1.03m).paint("#c7806b").material(0.62, 0.26),
        glow(box(2.24m, 0.076m, 0.55m).at(0m, 11.997m, -4.29m), "#ffbe65", 3.7)
    ])
}
const Arc = rib()
const Track = merge([
    box(22m, 0.35m, 10m).at(0m, -0.19m, 0m).paint("#0a1327").material(0.46, 0.452),
    box(8.9m, 0.04m, 10m).at(0m, -0.018m, 0m).paint("#182240").material(0.47, 0.368),
    box(0.103m, 0.046m, 9.94m).at(-4.451m, -0.01m, 0m).paint("#59658c"),
    box(0.103m, 0.046m, 9.94m).at(4.451m, -0.01m, 0m).paint("#59658c"),
    glow(box(0.159m, 0.037m, 3.65m), "#ffeea2", 0.65)
])
const Sill = merge([
    anodized(box(0.54m, 3.12m, 9.996m).at(0m, -0.98m, 0m)),
    glow(box(0.569m, 0.142m, 9.835m).at(0m, 0.431m, 0m), "#00d8f9", 2.9),
    glow(box(0.148m, 0.126m, 9.998m).at(0m, 1.48m, 0m), "#ffa159", 1.17),
    glow(box(0.31m, 0.022m, 8.94m).at(0m, 0.591m, 0m), "#f3844f", 1.31)
])
const Stripe = merge([
    glow(box(0.153m, 0.051m, 4.87m).at(0m, 0.002m, 0m), "#97ccf1", 0.65),
    box(0.572m, 0.013m, 1.32m).at(0m, 0.017m, 0.92m).paint("#ff713b").material(0.32, 0.52, "#ff5400", 0.37)
])
const Signal = merge([
    anodized(box(0.281m, 2.8m, 0.45m)),
    glow(box(0.322m, 1.71m, 0.48m).at(0m, 0.438m, 0m), "#ff5021", 3.38)
])
const Pin = glow(box(0.107m, 0.087m, 0.44m), "#ff9c42", 2.1)
const Tower = merge([
    box(4.8m, 36m, 5.23m).paint("#10192e").material(0.41, 0.4),
    anodized(box(5.08m, 35.8m, 3.91m)),
    box(4.89m, 34.12m, 5.362m).paint("#163454").material(0.71, 0.24),
    box(5.22m, 0.621m, 5.81m).at(0m, 13.18m, 0m).paint("#b59893").material(0.6, 0.26),
    glow(box(5.144m, 0.237m, 5.552m).at(0m, 12.62m, 0m), "#f06f50", 1.42),
    glow(box(0.238m, 18m, 5.39m).at(0.813m, 1.61m, 0m), "#7fd9ff", 0.82)
])
const Balcony = merge([
    anodized(box(3.56m, 0.32m, 4.07m)),
    glow(box(3.71m, 0.202m, 3.09m).at(0m, -0.194m, 0m), "#ff9c5b", 1.81)
])
fn screens(ink: String) -> Mesh {
    return glow(merge([
        box(0.079m, 0.178m, 1.181m).at(0m, 0m, -0.724m),
        box(0.079m, 0.148m, 0.454m).at(0m, 0m, 0.826m),
        box(0.079m, 0.13m, 0.891m).at(0m, 0.289m, -0.17m)
    ]), ink, 1.24)
}
const Cool = screens("#118eff")
const Warm = screens("#ffcf85")
const Crane = merge([
    anodized(box(18m, 1.58m, 1.883m)),
    glow(box(16m, 0.135m, 1.96m).at(0m, -0.46m, 0m), "#d69e6d", 1.54)
])
const Crown = merge([
    anodized(box(0.128m, 4.62m, 0.128m)),
    glow(box(0.194m, 0.369m, 0.194m).at(0m, 2.324m, 0m), "#fa371c", 4.69)
])

// These are light curtains, so a miss is a time penalty. Only the rails are solid.
fn curtain(ink: String) -> Mesh {
    let arch = curve3d([
        point3(-4.21m, 0.023m, 0m), point3(-4.21m, 2.83m, 0m), point3(-3.84m, 4.217m, 0m),
        point3(-2.617m, 5.43m, 0m), point3(0m, 5.661m, 0m),
        point3(2.617m, 5.43m, 0m), point3(3.84m, 4.217m, 0m), point3(4.21m, 2.83m, 0m), point3(4.21m, 0.023m, 0m)
    ])
    let line = glow(arch.tube(0.167m, 8, 3), ink, 3.75)
    var parts = [
        line, glow(arch.tube(0.066m, 6, 3).scale(1.101, 1.088, 1).at(0m, 0m, -0.43m), ink, 1.51),
        glow(box(8.41m, 0.021m, 0.255m).at(0m, 0.036m, 0m), ink, 1.74),
        glow(box(0.18m, 0.031m, 2.77m).at(0m, 0.035m, 1.85m), ink, 2.26)
    ]
    for side in [-1, 1] {
        parts = parts.append(glow(box(1.421m, 0.277m, 0.1m).rotate(0deg, 0deg, side * 31deg)
            .at(side * 0.49m, 5.106m, 0m), "#fff0b9", 4.09))
        for j in range(3) {
            parts = parts.append(glow(box(1.721m, 0.031m, 0.318m).rotate(0deg, side * -28deg, 0deg)
                .at(side * 0.622m, 0.037m, 4.4m + j * 2.19m), ink, 1.59))
        }
    }
    return merge(parts)
}
const Gate = curtain("#00ff93")
const Goal = curtain("#ffab1d")

// Alternate open sky with clusters of offset ribs. Staggered facade lights
// belong to the same buildings regardless of which camera saw them first.
fn bay(i: Int) -> List<Node3D> {
    var props: List<Node3D> = []
    let z = 26m - i * 10m
    let id = text(i)
    props = props.append(object3d("deck-" + id, Track, point3(0m, 0m, z)))
    if i % 5 != 4 && i % 5 != 2 {
        props = props.append(object3d("arch-" + id, Arc, point3(0m, 0m, z + 1.27m)))
    }
    if i % 5 == 1 {
        props = props.append(object3d("tram-" + id, Crane, point3(0m, 15.82m, z + 2.19m)))
    }
    for side in [-1, 1] {
        let code = id + "-" + text(side)
        props = props.append(object3d("rail-" + code, Sill, point3(side * 10.79m, 0m, z)))
        props = props.append(object3d("dash-" + code, Stripe, point3(side * 8.59m, 0m, z + 0.38m)))
        props = props.append(object3d("post-" + code, Signal, point3(side * 10.81m, 1.373m, z + 3.71m)))
        props = props.append(object3d("stud-" + code, Pin, point3(side * 10.37m, 0.315m, z)))
        let high = seeded(186 + side, i) * 16
        let at = point3(side * 15.43m, high * 1m - 4m, z)
        props = props.append(object3d("atrium-" + code, Tower, at))
        props = props.append(object3d("antenna-" + code, Crown, at.add(point3(0m, 20.263m, 0m))))
        props = props.append(object3d("skyline-" + code, Tower,
            point3(side * 25.14m, 9m - high * 0.46m, z - 4.66m), scale = 1.56))
        props = props.append(object3d("landing-" + code, Balcony,
            point3(side * 11.53m, 7m + high * 0.49m, z + 0.86m)))
        for j in range(6) {
            var signs = Cool
            if (j + i) % 3 == 0 { signs = Warm }
            let light = point3(side * 12.875m, j * 2.272m + high * 0.164m, z + 0.98m * sin(j * 83deg))
            props = props.append(object3d("window-" + code + "-" + text(j), signs, light))
        }
    }
    return props
}

// Beyond each end of the viaduct, terraced roofs break the horizon.
// The central valley leaves a line of sight to the setting sun.
const Needle = merge([
    box(5.73m, 38m, 6.72m).at(0m, -18.9m, 0m).paint("#28324e"),
    box(4.37m, 1.78m, 5.35m).at(0m, 0.87m, 0m).paint("#35426d"),
    glow(box(5.99m, 0.47m, 6.99m).at(0m, -0.49m, 0m), "#ffb465", 1.91),
    glow(box(1.22m, 0.72m, 1.22m).at(0m, 2.04m, 0m), "#ff283b", 3.66)
])

fn harbour(end: Int) -> List<Node3D> {
    var roofs: List<Node3D> = []
    for j in range(19) {
        let x = j - 9
        let stagger = seeded(401 + end, j)
        let height = (stagger - 0.42) * 7 + 1.87 * abs(x)
        let z = (120 + (221 + 32 * seeded(784, j)) * end) * -1m
        let code = text(end) + "-" + text(j)
        roofs = roofs.append(object3d("roof-" + code, Needle, point3(x * 6.32m, height * 1m, z)))
        let far = point3(x * 13.2m + 6m, (height * 2.61 + 2.24) * 1m, z - end * 112m)
        roofs = roofs.append(object3d("isle-" + code, Needle, far, scale = 2.44))
    }
    return roofs
}

fn buildDistrict() -> List<Node3D> {
    var props: List<Node3D> = []
    for i in range(32) { props = props.concat(bay(i)) }
    for checkpoint in range(6) {
        var halo = Gate
        if checkpoint == 5 { halo = Goal }
        props = props.append(object3d("thread-" + text(checkpoint + 1), halo,
            point3(lane(checkpoint) * 1m, 0m, plane(checkpoint) * -1m)))
    }
    return props.concat(harbour(-1)).concat(harbour(1))
}
pub const district = buildDistrict()
