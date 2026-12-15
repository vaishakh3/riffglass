use "brief.rg"
use "lib/fan.rg"
use "lib/finishes.rg"
use "lib/plant.rg"

// One revolution per minute adds six degrees per second. The mesh and
// photograph show the rotor 37 milliseconds after it starts from rest.
const spin = 6deg * speed
const phase = 12deg + spin * 0.037
input Stand: Mesh = FanStand(rise, casing)
input Head: Mesh = FanHead(casing)
input Rotor: Mesh = FanRotor(vane = "#ffe4a1")
input Planter: Mesh = DeskPlant(pot = glaze)
const wheel = Rotor.rotate(0deg, 0deg, phase).at(0m, 0m, 0.081m)
const assembly = merge([Head, wheel]).rotate(-tilt, 0deg, 0deg)
input Fan: Mesh = merge([Stand, assembly.at(0m, rise, 0m)])

// A porcelain turntable with a thin brass reveal. The camera stays still.
const axle = point3(0.139m, 0.018m, 0m)
const dais = merge([
    stoneware(cylinder(0.132m, 0.013m, 80).smooth().at(0m, -0.0065m, 0m), "#f6e6bd"),
    brass(cylinder(0.128m, 0.005m, 80).smooth().at(0m, -0.0155m, 0m))
])
fn turntable(span: Time, moving: Bool) -> List<Node3D> {
    var mount = object3d("fan", Stand, axle, yaw = -26deg)
    let motor = object3d("head", Head, point3(0m, rise, 0m), "fan", pitch = -tilt)
    var rotor = object3d("rotor", Rotor, point3(0m, 0m, 0.081m), "head", roll = phase)
    if moving {
        mount = mount.motion([poseKey(0s, axle, -26deg), poseKey(span, axle, 334deg)], rotation = "unwrapped")
        rotor = rotor.tumbling(0deg, spin)
    }
    return [mount, motor, rotor, object3d("platter", dais.at(0m, -0.078m, 0m), point3(0m, 0.078m, 0m), "fan")]
}

// A painted sun behind the enamel cage and a ribbed plaster screen.
const top = ash(box(1.7m, 0.045m, 1.05m), surface)
const plaster = colorField("#dc8859").mix(colorField("#fff8d7"), fieldInput("y").smoothstep(-0.6, 0.6))
const wall = box(1.8m, 1.2m, 0.025m).vertexColors(plaster).material(0, 0.82)
const sunset = colorField("#a83620").mix(colorField("#ffa655"), fieldInput("y").smoothstep(-0.32, 0.32))
const sun = cylinder(0.302m, 0.006m, 100).smooth().rotate(90deg, 0deg, 0deg)
    .vertexColors(sunset).material(0, 0.8)
const flutes = merge(range(16).map(i => cylinder(0.012m, 0.86m, 12).smooth().at(i * 0.025m, 0m, 0m)))
    .paint("#d79567").material(0, 0.84)
input sign: Mesh = textMesh(logo, 0.023m, 0.005m, tracking = 0.0027m, steps = 3)
const letters = sign.paint("#11453d").material(0.3, 0.4)
// Echo the star on the hub in the lettering's brass rule.
const star = extrude([
    point2(0m, 0.012m), point2(0.0024m, 0.0024m), point2(0.012m, 0m), point2(0.0024m, -0.0024m),
    point2(0m, -0.012m), point2(-0.0024m, -0.0024m), point2(-0.012m, 0m), point2(-0.0024m, 0.0024m)
], 0.003m)
const rule = brass(merge([star, box(0.069m, 0.003m, 0.003m).row(2, 0.111m)]), "#c08142")
const display = [
    object3d("rule", rule, point3(-0.307m, 0.286m, -0.281m)),
    object3d("title", letters, point3(-0.307m, 0.326m, -0.28m)),
    object3d("planter", Planter.at(0m, -0.05m, 0m), point3(-0.205m, 0.046m, 0.04m), yaw = 18deg, scale = 0.92),
    object3d("desk", top, point3(0m, -0.0225m, 0.255m)),
    object3d("wall", wall, point3(0m, 0.55m, -0.295m)),
    object3d("sun", sun, point3(0.193m, 0.145m, -0.2795m)),
    object3d("flutes", flutes, point3(0.446m, 0.43m, -0.264m))
]

fn exhibition(span: Time, moving: Bool) -> Clip {
    let center = point3(0m, rise * 0.52 + 0.065m, 0m)
    let eye = point3(0.06m, rise * 0.52 + 0.328m, 1.218m + (rise - 0.242m) * 2.4)
    let view = perspective(eye, center, 24deg)
    var room = scene3d(turntable(span, moving).concat(display), view, "#f1d6ad")
        .lit(point3(-0.68m, 0.82m, 0.69m), "#fff0d8", 2.31, "#bacfff", 0.39)
        .withPanel(point3(-0.37m, 0.52m, 0.4m), center, 0.36m, 0.54m, "#ffe6ce", 2.9)
        .withPanel(point3(0.51m, 0.4m, 0.2m), center, 0.26m, 0.56m, "#ceeaff", fill * 8.5)
        .withGround("#c88549").graded(0.53, "aces")
    if cast {
        room = room.withShadows(0.82).withShadowMaps(1024, 1)
            .withShadowSphere("planter", 0.056m, 0.97)
            .withShadowSphere("platter", 0.118m, 0.8)
            .withShadowSphere("head", 0.061m, 0.74)
    }
    return sceneShot(room, span)
}

video Breeze { sequence [exhibition(time, true)] }
video Still { sequence [exhibition(1s / 24, false)] }
export Breeze to "breeze.mp4" at 24fps
export Fan to "fan.glb"
export Planter to "planter.glb"
export Still to "still.mp4" at 24fps
