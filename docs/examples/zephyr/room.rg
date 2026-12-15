use "lib/fan.rg"
use "lib/finishes.rg"
use "lib/book.rg"
use "lib/pencils.rg"
use "lib/plant.rg"
use "mail.rg"

pub fn gate(index: Int) -> Point3 {
    if index == 0 { return point3(-0.477m, 0.337m, 0m) }
    if index == 1 { return point3(0.037m, 0.206m, 0m) }
    return point3(0.565m, 0.344m, 0m)
}

// The signal nests inside the brass until a successful crossing.
pub input Bell: Mesh = torus(0.127m, 0.005m, 72, 8).rotate(0deg, 0deg, 90deg)
    .smooth().paint("#ffc167").material(0.71, 0.23, "#903810", 0.69).namedPart("brass")
input Signal: Mesh = torus(0.127m, 0.0038m, 72, 6).rotate(0deg, 0deg, 90deg)
    .smooth().paint("#0b8e80").material(0.08, 0.25, "#03efb1", 0.93).castsShadow(false)

fn pedestals() -> Mesh {
    let foot = revolve([point2(0m, 0m), point2(0.044m, 0m), point2(0.044m, 0.005m),
        point2(0.042m, 0.007m), point2(0.034m, 0.008m), point2(0m, 0.008m)], 24).smooth(47deg)
    let neck = revolve([point2(0m, 0.008m), point2(0.036m, 0.008m), point2(0.033m, 0.012m),
        point2(0.023m, 0.017m), point2(0.013m, 0.018m), point2(0.009m, 0.022m),
        point2(0.009m, 0.029m), point2(0m, 0.029m)], 20).smooth(52deg)
    let band = enamel(cylinder(0.0445m, 0.003m, 24).smooth().at(0m, 0.004m, 0m), "#183140")
    let mount = cylinder(0.009m, 0.012m, 16).smooth()
    var parts: List<Mesh> = []
    for i in range(3) {
        let pin = gate(i)
        let top = pin.y - 0.127m
        let stem = cylinder(0.0043m, top - 0.029m, 12).smooth().at(0m, (top + 0.029m) / 2, 0m)
        let joint = mount.at(0m, top - 0.008m, 0m)
        parts = parts.append(merge([band, brass(merge([foot, neck, stem, joint]))])
                .at(pin.x, 0m, 0m))
    }
    return merge(parts)
}

// Frosted roof lights cast a wide penumbra. Project the same bars onto
// the varnish and plaster, so a stripe turns naturally at the back edge.
fn window(x: Field, y: Field, z: Field) -> Field {
    let across = x.add(y.scale(1.031)).add(z.scale(-0.18)).scale(1.08, 0.12)
    let along = z.subtract(y.scale(0.932564)).add(x.scale(-0.055))
    let steel = across.fract().scale(1, -0.5).abs().smoothstep(0.018, 0.176)
    let rail = along.scale(1, 1.097).abs().smoothstep(0.012, 0.089)
    return steel.multiply(rail)
}

const u = fieldInput("u")
const v = fieldInput("v")
const wallX = u.scale(5.6, -2.8)
const wallY = v.scale(-1.42, 0.958)
const light = window(wallX, wallY, fieldValue(-0.564))
const lime = noiseField(u.scale(620), v.scale(167), 89).scale(0.065, 0.953)
const plaster = colorField("#214552").mix(colorField("#5f9793"), light)
    .multiply(lime).multiply(wallY.smoothstep(-0.014, 0.45).scale(0.62, 0.38))
input wash: Texture = bakeSurface(surface(plaster), 512)

// A continuous strip of green leather lies flush with the ash on both sides.
// Match the piping and fading beside the two long seams.
fn counter() -> Mesh {
    let frame = ash(box(3.85m, 0.054m, 1.34m), "#8a4a2a").at(0m, -0.0275m, 0.124m)
    let x = fieldInput("x")
    let z = fieldInput("z")
    let bounce = window(x, fieldValue(0), z).scale(0.54, 0.46)
    let back = z.smoothstep(-0.531, -0.35).scale(0.63, 0.37)
    let stain = colorField("#bc7647").multiply(bounce.multiply(back))
    let ledge = sheet(3.85m, 0.356m, 100, 7).at(0m, 0m, -0.368m)
    let front = sheet(3.85m, 0.604m, 100, 8).at(0m, 0m, 0.492m)
    let grain = ash(merge([front, ledge]), "#ffffff").vertexColors(stain)
    let wear = noiseField(x.scale(6), z.scale(9), 47)
    let dye = colorField("#154548").mix(colorField("#216664"), wear).multiply(bounce)
    let pad = sheet(3.85m, 0.38m, 100, 10).vertexColors(dye).material(0, 0.76)
    let binding = sheet(3.85m, 0.005m, 1, 1).row(2, 0.37m, "z").at(0m, 0.00013m, 0m)
    let piping = sheet(3.85m, 0.003m, 1, 1).row(2, 0.342m, "z").at(0m, 0.00013m, 0m)
    let rail = box(3.85m, 0.024m, 0.023m).at(0m, 0.012m, -0.534m)
    let edge = box(3.85m, 0.004m, 0.026m).at(0m, 0.026m, -0.534m)
    return merge([
        frame, grain, pad,
        merge([rail, binding]).paint("#1d3939").material(0, 0.55),
        brass(merge([edge, piping]), "#b87836")
    ])
}

fn office() -> Mesh {
    let wall = sheet(5.6m, 1.42m, 1, 1).rotate(90deg, 0deg, 0deg).at(0m, 0.248m, -0.564m)
        .withTexture(wash).smoothTextures(2).material(0, 0.85)
    let caps = merge([
        box(5.6m, 0.025m, 0.052m).at(0m, 0.669m, -0.538m),
        box(5.6m, 0.007m, 0.031m).at(0m, 0.635m, -0.5485m)
    ]).paint("#265253").material(0, 0.64)
    let rail = box(5.6m, 0.008m, 0.035m).at(0m, 0.6525m, -0.546m)
    return merge([wall, caps.castsShadow(false), brass(rail).castsShadow(false)])
}

// The mountains on the stamp, enlarged in a print at the far end of the counter.
fn dispatch() -> Mesh {
    let frame = ash(box(0.31m, 0.398m, 0.017m), "#7d3d25")
    let image = sheet(0.29m, 0.376m, 1, 1).rotate(90deg, 0deg, 0deg).at(0m, 0m, 0.009m)
    let sky = sheet(0.253m, 0.337m, 1, 1).rotate(90deg, 0deg, 0deg).at(0m, 0m, 0.0093m)
    let sun = disk(0.071m, 32).rotate(90deg, 0deg, 0deg).at(0.031m, 0.061m, 0.0096m)
    let cloud = sheet(0.079m, 0.008m, 1, 1).rotate(90deg, 0deg, 0deg)
    let peaks = extrude([point2(-0.1265m, -0.106m), point2(-0.1265m, 0.002m),
        point2(-0.071m, 0.082m), point2(-0.029m, 0.017m), point2(-0.011m, 0.034m),
        point2(0.086m, -0.106m)], 0.001m).at(0m, 0m, 0.0104m)
    let shadow = extrude([point2(-0.1265m, -0.106m), point2(-0.1265m, 0.002m),
        point2(-0.071m, 0.082m), point2(-0.077m, -0.015m),
        point2(-0.051m, -0.024m), point2(-0.043m, -0.106m)], 0.001m).at(0m, 0m, 0.0114m)
    let ridge = extrude([point2(-0.093m, -0.106m), point2(0.079m, 0.038m),
        point2(0.1265m, -0.008m), point2(0.1265m, -0.106m)], 0.001m).at(0m, 0m, 0.0124m)
    let lake = sheet(0.253m, 0.063m, 1, 1).rotate(90deg, 0deg, 0deg).at(0m, -0.137m, 0.0131m)
    return merge([
        frame, merge([
            image.paint("#fce2ad"), sky.paint("#1c827d"), sun.paint("#ff9f33"),
            cloud.at(-0.082m, 0.106m, 0.01m).paint("#8fc9ac"),
            cloud.at(0.087m, 0.071m, 0.01m).paint("#f6dfab"),
            peaks.paint("#f6dfab"), shadow.paint("#b9673c"), ridge.paint("#2e5953"),
            lake.paint("#143348"),
            cloud.at(0.026m, -0.122m, 0.0133m).paint("#eda24e"),
            cloud.scale(0.66, 0.61, 1).at(-0.01m, -0.139m, 0.0133m).paint("#ac6035")
        ]).vertexColors().material(0, 0.87)
    ])
}

// The counter mark echoes the rose on the folded paper and the fan.
fn postmark() -> Mesh {
    let rim = cylinder(0.049m, 0.011m, 36).smooth().rotate(90deg, 0deg, 0deg)
    let seal = cylinder(0.043m, 0.002m, 36).smooth().rotate(90deg, 0deg, 0deg)
        .at(0m, 0m, 0.0065m)
    let star = extrude([point2(-0.029m, 0m), point2(-0.007m, 0.007m),
        point2(0m, 0.035m), point2(0.007m, 0.007m), point2(0.029m, 0m),
        point2(0.007m, -0.007m), point2(0m, -0.035m), point2(-0.007m, -0.007m)], 0.003m)
    var wings: List<Mesh> = []
    for i in range(3) {
        let span = 0.158m - 0.021m * i
        let height = 0.017m * (1 - i)
        let vane = extrude([point2(0.048m, 0m), point2(span - 0.016m, 0m),
            point2(span, 0.012m), point2(0.048m, 0.012m)], 0.007m)
        let pair = merge([vane, vane.rotate(0deg, 180deg, 0deg)])
        wings = wings.append(pair.at(0m, height - 0.006m, -0.002m))
    }
    let metal = merge(wings.concat([rim, star.at(0m, 0m, 0.009m)]))
    return merge([metal.paint("#c8934f").material(0.72, 0.47), enamel(seal, "#15474a")])
}

input Crest: Mesh = postmark()
input Print: Mesh = dispatch()
input Board: Mesh = counter()
input Trim: Mesh = office()
input Supports: Mesh = pedestals()
input Stand: Mesh = FanStand(0.242m, fine = false)
input Head: Mesh = FanHead(fine = false)
input Rotor: Mesh = FanRotor(fine = false)
input Rack: Mesh = MailRack(fine = false)
input Scale: Mesh = PostalScale(fine = false)
input Mark: Mesh = InkStamp(fine = false)
input Packet: Mesh = AirLetter().rotate(-90deg, 0deg, 0deg).at(0m, 0.0006972m, 0.0535m)
input Book: Mesh = Sketchbook(fine = false)
input Sticks: Mesh = PencilCup(color = "#253d65", fine = false, grouped = true)
input Cedar: Mesh = CedarPencil(color = "#254156").rotate(90deg, 0deg, 0deg)
    .at(0m, 0.0045m * cos(30deg), -0.0885m)
input Jade: Mesh = DeskPlant(fine = false, pot = "#be5a2e")
const centre = point3(0m, 0m, 0m)
const set = [
    object3d("desk", Board, centre),
    object3d("office", Trim, centre),
    object3d("print", Print, point3(1.62m, 0.278m, -0.5555m)),
    object3d("crest", Crest, point3(0.166m, 0.37m, -0.55949m), scale = 0.82),
    object3d("feet", Supports, centre),
    object3d("jade", Jade, point3(-1.71m, 0m, -0.342m), yaw = 17deg, scale = 1.17),
    object3d("outbox", Rack, point3(1.287m, 0m, -0.334m), yaw = -7deg),
    object3d("letterhead", Packet, point3(-0.71m, 0m, -0.329m), yaw = -24deg),
    object3d("journal", Book, point3(0.272m, 0m, -0.345m), yaw = -14deg),
    object3d("pencil", Cedar, point3(0.311m, 0.019m, -0.34m), yaw = -7deg),
    object3d("pencils", Sticks, point3(0.449m, 0m, -0.404m), yaw = 14deg),
    object3d("stamp", Mark, point3(-0.292m, 0m, -0.262m), yaw = 12deg),
    object3d("balance", Scale, point3(-0.474m, 0m, -0.24m), yaw = -12deg, scale = 0.84),
    object3d("sprout", Jade, point3(0.618m, 0m, -0.331m), yaw = 104deg, scale = 0.865)
]

pub fn workshop(letter: Node3D, camera: View3D, phase: Angle, count: Int, age: Int) -> Scene3D {
    let drive = fanNodes("breeze", Stand, Head, Rotor, point3(-1.124m, 0m, 0m), 0.242m,
        tilt = 2deg, phase = phase, yaw = 90deg)
    var nodes = set.concat(drive)
    for i in range(3) {
        let pin = gate(i)
        var size = 1.0
        if count > i { size = 1.052 }
        if count == i + 1 { size = size + 0.063 * sin(180deg * clamp(age / 13, 0, 1)) }
        nodes = nodes.concat([object3d("bell" + text(i), Bell, pin),
            object3d("signal" + text(i), Signal, pin, scale = size)])
    }
    return scene3d(nodes.append(letter), camera, "#d6b790")
        .lit(point3(-0.68m, 0.78m, 0.69m), "#ffedc6", 2.52, "#c8eaff", 0.42)
        .withPanel(point3(0m, 1.19m, 0.55m), point3(0m, 0.23m, 0m), 3.1m, 0.63m, "#ffecdb", 1.92)
        .withPanel(point3(0.15m, 0.26m, -0.375m), point3(0m, 0.22m, 0m), 2.7m, 0.227m, "#daebff", 2.01)
        .withShadows(0.91).withShadowMaps(2048, 1).withGround("#ba754e").graded(0.62, "aces")
}
