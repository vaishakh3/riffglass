// Runout · a 12-inch side at 33 1/3 rpm. Studio scale is 10:1.
// The turntable lies in XZ. Front is +Z and the playing surface is Y = 0.
const zero = point3(0m, 0m, 0m)
const cue = 2.1s
const length = 12s
const u = fieldInput("u")
const v = fieldInput("v")

// A revolution moves U by one. The top face spans 0.94 / 1.912
// of V. With a repeat of 11.95, 128 periods make a 125 µm spiral.
// The phase puts the contact at a trough in the groove.
const scribe = v.scale(128, 0.10298457).add(u).wave()
const fleck = noiseField(u.scale(520), v.scale(256), 71)
const cut = surface(colorField("#ffffff"))
    .withRoughness(scribe.scale(0.108, 0.152).add(fleck.scale(0.025)))
input spiral: Texture = bakeSurface(cut, 1024, "surface")

// A sawn walnut veneer. Distort both the annual rings and the pores.
const bend = noiseField(u.scale(2.1), v.scale(4.2), 13)
const knots = noiseField(u.scale(5), v.scale(13), 29)
const rings = v.scale(78).add(bend.scale(3.14)).add(knots.scale(0.62))
const bands = noiseField(u.scale(4.5), rings.scale(2.7), 89)
const pores = noiseField(u.scale(93), v.scale(387), 911)
const fibre = bands.scale(0.38).add(bend.scale(0.21)).add(pores.scale(0.13))
    .add(rings.wave().scale(0.2)).smoothstep(0.1, 0.99)
const walnut = surface(colorField("#270e07").mix(colorField("#804629"), fibre))
input veneer: Texture = bakeSurface(walnut, 512)
input grain: Texture = relief(veneer, 0.7)
input stock: Texture = noise(128, 32, 21, "#948f8b", "#f6f2eb", 2)
input ink: Texture = relief(stock, 0.75)

input imprint: Mesh = textMesh("R U N O U T", 0.053m, 0.0015m, tracking = 0.007m, steps = 4)
input side: Mesh = textMesh("01", 0.047m, 0.0015m, tracking = 0.004m)
input logotype: Mesh = textMesh("RIFFGLASS", 0.054m, 0.003m, tracking = 0.011m, steps = 4)
input legend: Mesh = textMesh("STEREO", 0.024m, 0.001m, tracking = 0.005m)
input speed: Mesh = textMesh("33", 0.026m, 0.002m, tracking = 0.005m)
input fast: Mesh = textMesh("45", 0.026m, 0.002m, tracking = 0.005m)

fn nickel(body: Mesh) -> Mesh {
    return body.paint("#d3d1c9").material(0.96, 0.215)
}
fn silk(body: Mesh) -> Mesh {
    return body.paint("#ded6c7").material(0.91, 0.24).brushed(0.59)
}
fn brass(body: Mesh) -> Mesh {
    return body.paint("#f5bf76").material(0.94, 0.24)
}
fn rubber(body: Mesh) -> Mesh {
    return body.paint("#11151b").material(0.07, 0.65)
}
fn carbon(body: Mesh) -> Mesh {
    return body.paint("#14191e").material(0.71, 0.33)
}
fn scarlet(body: Mesh) -> Mesh {
    return body.paint("#dd2917").material(0.29, 0.29).clearcoat(0.29, 0.15)
}
fn paper(body: Mesh) -> Mesh {
    return body.paint("#f2dab0").material(0, 0.72)
}
fn light(body: Mesh) -> Mesh {
    return body.paint("#f57f25").material(0, 0.36, "#ff641d", 4.8)
}
fn post(r: Length, h: Length, y: Length, sides: Int) -> Mesh {
    return cylinder(r, h, sides).smooth().at(0m, y, 0m)
}
fn rim(r: Length, wire: Length, y: Length, sides: Int) -> Mesh {
    return torus(r, wire, sides, 8).smooth(61deg).at(0m, y, 0m)
}
fn lettering(item: Mesh, x: Length, z: Length, y: Length) -> Mesh {
    return item.rotate(-90deg, 0deg, 0deg).at(x, y, z)
}

asset Pressing() -> Mesh {
    let recordFace = revolve([
        point2(1.49m, 0m), point2(0.55m, 0m),
        point2(0.55m, -0.016m), point2(1.49m, -0.016m)
    ], 512).paint("#0c1016").material(0.15, 1).brushed(0.71, 90deg)
        .withSurfaceMap(spiral).placeTexture("surface", scaleV = 11.95, repeat = true)
        .smoothTextures().mirroring(0)
    let edge = revolve([
        point2(1.4899m, -0.016m), point2(1.495m, -0.014m), point2(1.5m, -0.01m),
        point2(1.5m, -0.003m), point2(1.496m, 0.002m), point2(1.49m, 0.0007m)
    ], 384).smooth(48deg)
    let wax = merge([post(0.5501m, 0.016m, -0.008m, 256), edge]).paint("#080b10").material(0.21, 0.155)
    var gaps: List<Mesh> = []
    for r in [0.589m, 0.767m, 0.915m, 1.061m, 1.279m, 1.462m] {
        gaps = gaps.append(revolve([
            point2(r, 0.0004m), point2(r - 0.009m, 0.0004m),
            point2(r - 0.009m, -0.003m), point2(r, -0.003m)
        ], 288))
    }
    return merge([recordFace, wax, merge(gaps).paint("#080b10").material(0.08, 0.136)])
}

asset Label() -> Mesh {
    let label = post(0.499m, 0.003m, 0.0015m, 240)
        .paint("#d4441e").withNormalMap(ink, 0.42, 3).smoothTextures().material(0.03, 0.71)
    let sun = paper(post(0.129m, 0.002m, 0.004m, 96)).at(0m, 0m, -0.221m)
    let line = box(0.38m, 0.0015m, 0.009m).at(0m, 0.0055m, -0.205m)
    var waves = [line]
    for i in range(5) {
        let d = i + 1
        waves = waves.append(box(0.38m + 0.065m * d, 0.0015m, 0.009m + 0.001m * d)
            .at(0m, 0.0055m, -0.205m + 0.021m * d))
    }
    let print = merge([merge(waves), lettering(imprint, 0m, 0.265m, 0.004m),
        lettering(side, -0.35m, 0.02m, 0.004m), lettering(legend, 0.324m, 0.02m, 0.004m)])
    let circles = merge([rim(0.479m, 0.003m, 0.003m, 192),
        rim(0.459m, 0.0015m, 0.003m, 192), rim(0.196m, 0.002m, 0.003m, 128)])
    return merge([label, sun, paper(circles), print.paint("#1a161b").material(0, 0.68)])
        .castsShadow(false)
}

asset Platter() -> Mesh {
    let mat = rubber(post(1.493m, 0.041m, -0.0365m, 320))
    let lip = revolve([
        point2(1.448m, -0.353m), point2(1.526m, -0.327m), point2(1.554m, -0.142m),
        point2(1.551m, -0.105m), point2(1.524m, -0.058m), point2(1.425m, -0.058m)
    ], 288).smooth(30deg)
    let seat = carbon(post(1.447m, 0.293m, -0.206m, 256))
    let rails = merge([rim(1.523m, 0.012m, -0.312m, 224), rim(1.551m, 0.012m, -0.145m, 224)])
    let stripe = revolve([point2(1.535m, -0.28m), point2(1.552m, -0.17m),
        point2(1.525m, -0.17m), point2(1.525m, -0.28m)], 240).smooth()
    let mark = box(0.027m, 0.045m, 0.014m).rotate(8deg, 0deg, 0deg).at(0m, -0.209m, 1.549m)
    let lower = box(0.027m, 0.014m, 0.012m).at(0m, -0.258m, 1.54m)
    let pair = merge([mark, lower])
    var ticks: List<Mesh> = []
    for i in range(180) {
        ticks = ticks.append(pair.rotate(0deg, 2deg * i, 0deg))
    }
    return merge([mat, seat, silk(lip), nickel(rails), rubber(stripe), nickel(merge(ticks)).castsShadow(false)])
}
const LP = merge([Pressing(), Label()])
const Wheel = Platter()
export LP to "models/side-a.glb"
export Wheel to "models/platter.glb"

fn wood(item: Mesh) -> Mesh {
    return item.withTexture(veneer).withNormalMap(grain, 0.21)
        .placeTexture("color", 1.3, 2, rotation = 90deg, repeat = true)
        .placeTexture("normal", 1.3, 2, rotation = 90deg, repeat = true)
        .smoothTextures().material(0.06, 0.43).clearcoat(0.22, 0.34)
}
fn screw(r: Length) -> Mesh {
    let head = nickel(post(r, r * 0.31, 0m, 20))
    let slot = box(r * 0.24, r * 0.06, r * 1.6).at(0m, r * 0.18, 0m)
    return merge([head, rubber(slot)])
}

asset Cabinet() -> Mesh {
    let core = wood(roundedBox(4.57m, 0.473m, 3.65m, 0.092m, 5).smooth()).at(0.441m, -0.679m, -0.018m)
    let seat = carbon(roundedBox(4.39m, 0.096m, 3.51m, 0.04m, 3).smooth()).at(0.441m, -0.96m, -0.018m)
    let stripe = brass(roundedBox(4.47m, 0.033m, 3.565m, 0.015m, 2).smooth()).at(0.441m, -0.919m, -0.018m)
    let foot = merge([rubber(post(0.187m, 0.161m, -1.07m, 36)),
        nickel(post(0.189m, 0.043m, -1.048m, 36))])
    let board = silk(roundedBox(0.919m, 0.016m, 3.143m, 0.007m, 2).smooth()).at(2.04m, -0.435m, 0m)
    let trim = carbon(roundedBox(0.94m, 0.024m, 3.169m, 0.011m, 2).smooth()).at(2.04m, -0.445m, 0m)
    let label = brass(logotype).at(-1.24m, -0.645m, 1.81m)
    let insert = carbon(roundedBox(0.78m, 0.159m, 0.018m, 0.008m, 2)).at(-1.24m, -0.645m, 1.80m)
    let bolt = screw(0.022m)
    return merge([core, stripe, seat, board, trim, label, insert, bolt.at(1.64m, -0.425m, 1.513m),
        bolt.rotate(0deg, 34deg, 0deg).at(2.44m, -0.425m, 1.513m),
        bolt.rotate(0deg, 25deg, 0deg).at(1.64m, -0.425m, -1.513m),
        bolt.rotate(0deg, -37deg, 0deg).at(2.44m, -0.425m, -1.513m),
        rubber(post(1.481m, 0.12m, -0.426m, 224)),
        brass(rim(1.482m, 0.012m, -0.401m, 224)),
        foot.at(-1.45m, 0m, 1.4m), foot.at(-1.45m, 0m, -1.4m),
        foot.at(2.32m, 0m, 1.4m), foot.at(2.32m, 0m, -1.4m)])
}

asset Selector() -> Mesh {
    let collar = carbon(post(0.219m, 0.029m, 0.014m, 96))
    let grip = silk(revolve([
        point2(0.142m, 0.03m), point2(0.161m, 0.03m), point2(0.157m, 0.13m),
        point2(0.142m, 0.146m), point2(0.002m, 0.146m), point2(0.002m, 0.03m)
    ], 96).smooth(26deg))
    let tick = rubber(box(0.011m, 0.002m, 0.071m)).at(0m, 0.147m, -0.104m)
    let mark = box(0.008m, 0.002m, 0.019m).at(0m, 0.029m, -0.194m)
    var dial: List<Mesh> = []
    for i in range(9) {
        dial = dial.append(mark.rotate(0deg, 12deg * i - 48deg, 0deg))
    }
    return merge([grip, collar, paper(merge(dial)),
        brass(rim(0.154m, 0.009m, 0.063m, 96)),
        tick.rotate(0deg, 48deg, 0deg),
        rubber(lettering(speed, -0.207m, -0.186m, 0.002m)),
        rubber(lettering(fast, 0.207m, -0.186m, 0.002m)),
        light(post(0.013m, 0.004m, 0.003m, 16)).at(-0.259m, 0m, -0.18m)])
}

asset Scale() -> Mesh {
    let shell = carbon(roundedBox(0.733m, 0.061m, 0.453m, 0.026m, 4).smooth())
    let rimBand = brass(roundedBox(0.678m, 0.033m, 0.405m, 0.016m, 3)).at(0m, 0.02m, 0m)
    let ivory = roundedBox(0.65m, 0.033m, 0.38m, 0.016m, 3).at(0m, 0.027m, 0m)
        .paint("#edc895").material(0, 0.44, "#ff981f", 0.82)
    let pivot = carbon(post(0.035m, 0.021m, 0.054m, 20)).at(0m, 0m, 0.14m)
    var dial = [rubber(lettering(legend, -0.165m, 0.093m, 0.045m))]
    for i in range(31) {
        var girth = 0.003m
        var span = 0.022m
        if i % 5 == 0 { girth = 0.007m span = 0.047m }
        let mark = box(girth, 0.002m, span).at(0m, 0.045m, -0.284m + span * 0.5)
            .rotate(0deg, 60deg - i * 4deg, 0deg).at(0m, 0m, 0.14m)
        if i < 24 { dial = dial.append(rubber(mark)) }
        else { dial = dial.append(scarlet(mark)) }
    }
    return merge([shell, rimBand, ivory, pivot, merge(dial)])
}

const base = merge([Cabinet(), Selector().at(2.047m, -0.427m, 1.209m),
    Scale().at(2.047m, -0.401m, 0.585m)])
const housing = object3d("housing", base, zero)
// One audio measurement every 30 ms. A damped return spring smooths
// the motion of the needle after each accent.
fn VU(meter: AudioLevels) -> Node3D {
    let pin = point3(2.047m, -0.347m, 0.725m)
    let needle = scarlet(box(0.009m, 0.004m, 0.295m)).at(0m, 0m, -0.138m)
    var poses: List<PoseKey> = []
    var position = 0.0
    var velocity = 0.0
    for i in range(401) {
        let t = 30ms * i
        let target = clamp((meter.db(t) + 38) / 27, 0, 1)
        velocity = 0.46 * velocity + 0.39 * (target - position)
        position = clamp(position + velocity, 0, 1)
        poses = poses.append(poseKey(t, pin, 58deg - 116deg * position))
    }
    return object3d("level", needle, pin).motion(poses)
}
const floorX = fieldInput("x").scale(1, -0.44)
const floorZ = fieldInput("z")
const falloff = floorX.scale(0.32).hypot(floorZ.scale(0.43)).smoothstep(0.54, 1.16)
const backdrop = noiseField(floorX.scale(64), floorZ.scale(64), 771)
    .scale(0.056, 0.89).multiply(falloff)
const stone = surface(colorField("#020204").mix(colorField("#17232f"), backdrop))
const table = object3d("table", box(30m, 0.2m, 30m).material(0.08, 0.75)
    .withSurface(stone).castsShadow(false), point3(0m, -1.25m, 0m))
export base to "models/cabinet.glb"

// Local origin of the cartridge is the tip of the stone.
// Its mounting plate is turned 24 degrees across the arm.
asset Pickup() -> Mesh {
    let stoneTip = cone(0.0039m, 0.012m, 16).smooth().rotate(180deg, 0deg, 0deg)
        .paint("#bdeaff").material(0.35, 0.17, "#91dae9", 0.32).at(0m, 0.006m, 0m)
    let shank = brass(curve3d([point3(0m, 0.01m, 0m), point3(0m, 0.03m, -0.037m),
        point3(0m, 0.05m, -0.075m)]).tube(0.0041m, 12, 1, 2).smooth())
    let boot = rubber(roundedBox(0.071m, 0.028m, 0.055m, 0.012m).smooth()).at(0m, 0.053m, -0.072m)
    let case = scarlet(loft([
        section(-0.139m, 0.089m, 0.04m, y = 0.086m, exponent = 4),
        section(-0.104m, 0.114m, 0.062m, y = 0.081m, exponent = 4),
        section(0.022m, 0.113m, 0.066m, y = 0.08m, exponent = 5),
        section(0.047m, 0.084m, 0.038m, y = 0.09m, exponent = 5)
    ], 20).smooth(44deg))
    let badge = brass(box(0.058m, 0.007m, 0.003m)).at(0m, 0.09m, 0.047m)
    let bed = rubber(roundedBox(0.143m, 0.02m, 0.182m, 0.006m).smooth()).at(0m, 0.12m, -0.046m)
    let plate = silk(roundedBox(0.182m, 0.026m, 0.251m, 0.009m, 2).smooth()).at(0m, 0.14m, -0.062m)
    let rail = roundedBox(0.044m, 0.033m, 0.179m, 0.008m, 2).smooth()
    let mask = merge([rail.at(0m, 0.161m, -0.043m), rail.at(-0.065m, 0.161m, -0.043m),
        rail.at(0.065m, 0.161m, -0.043m), roundedBox(0.172m, 0.05m, 0.077m, 0.016m, 2)
        .smooth().at(0m, 0.169m, -0.154m)])
    let bolt = screw(0.018m)
    let lift = curve3d([point3(0.055m, 0.161m, -0.131m), point3(0.125m, 0.162m, -0.131m),
        point3(0.167m, 0.23m, -0.134m), point3(0.253m, 0.252m, -0.138m)])
        .tube(0.025m, 14, 4, 1.17, 0.23).smooth()
    let grip = carbon(roundedBox(0.1m, 0.017m, 0.056m, 0.008m).smooth()).at(0.242m, 0.251m, -0.138m)
    let stem = silk(post(0.043m, 0.178m, 0m, 42).rotate(90deg, 0deg, 0deg)).at(0m, 0.185m, -0.244m)
    let lock = brass(post(0.049m, 0.028m, 0m, 48).rotate(90deg, 0deg, 0deg)).at(0m, 0.185m, -0.273m)
    let line = rubber(post(0.046m, 0.008m, 0m, 48).rotate(90deg, 0deg, 0deg)).at(0m, 0.185m, -0.255m)
    let dot = brass(post(0.019m, 0.005m, 0.178m, 24)).at(0m, 0m, 0.012m)
    return merge([stoneTip, shank, boot, case, badge, bed, plate, carbon(mask),
        bolt.at(-0.063m, 0.179m, 0m), bolt.rotate(0deg, 71deg, 0deg).at(0.063m, 0.179m, 0m),
        brass(lift), grip, stem, lock, line, dot])
}

asset Pivot() -> Mesh {
    let flange = nickel(post(0.236m, 0.04m, -0.406m, 96))
    let foot = carbon(post(0.211m, 0.219m, -0.295m, 96))
    let adjust = silk(post(0.187m, 0.169m, -0.108m, 80))
    let dial = brass(rim(0.185m, 0.011m, -0.076m, 80))
    let trim = rubber(post(0.185m, 0.032m, -0.019m, 80))
    let pole = nickel(post(0.109m, 0.13m, 0.058m, 64))
    return merge([foot, flange, adjust, dial, trim, pole])
}
asset Hinge() -> Mesh {
    let axle = nickel(post(0.089m, 0.338m, 0m, 52).rotate(0deg, 0deg, 90deg))
    let top = brass(rim(0.172m, 0.029m, 0m, 84).rotate(90deg, 0deg, 0deg))
    let fork = carbon(roundedBox(0.33m, 0.085m, 0.145m, 0.036m, 3).smooth().at(0m, -0.102m, 0m))
    let cap = merge([carbon(post(0.068m, 0.044m, 0.173m, 36)),
        brass(post(0.039m, 0.023m, 0.205m, 32)), screw(0.026m).at(0m, 0.22m, 0m)])
    return merge([axle, top, fork, cap.rotate(0deg, 0deg, 90deg), cap.rotate(0deg, 0deg, -90deg)])
}

asset Arm() -> Mesh {
    let sweep = curve3d([
        point3(0m, 0m, -0.615m), point3(0m, 0m, -0.13m), point3(0m, 0m, 0.071m),
        point3(0m, -0.004m, 0.981m), point3(0.023m, -0.013m, 1.518m),
        point3(0.131m, -0.017m, 1.852m), point3(0.143m, -0.017m, 1.953m),
        point3(0.118m, -0.017m, 2.035m)
    ]).tube(0.038m, 24, 7).smooth()
    let barrel = carbon(post(0.081m, 0.451m, 0m, 52)).rotate(90deg, 0deg, 0deg)
    let collar = brass(post(0.065m, 0.032m, 0m, 40)).rotate(90deg, 0deg, 0deg).at(0m, 0m, 0.242m)
    let mass = silk(post(0.156m, 0.234m, 0m, 72)).rotate(90deg, 0deg, 0deg).at(0m, 0m, -0.442m)
    let stop = rubber(post(0.152m, 0.043m, 0m, 64)).rotate(90deg, 0deg, 0deg).at(0m, 0m, -0.31m)
    let ring = brass(rim(0.153m, 0.006m, 0m, 72)).rotate(90deg, 0deg, 0deg)
    let ridge = merge([ring.at(0m, 0m, -0.45m), ring.at(0m, 0m, -0.491m)])
    var marks: List<Mesh> = []
    for i in range(48) {
        let dash = box(0.006m, 0.014m, 0.028m).at(0m, 0.15m, -0.31m)
        marks = marks.append(dash.rotate(0deg, 0deg, 7.5deg * i))
    }
    let stud = brass(post(0.05m, 0.019m, 0m, 32)).rotate(90deg, 0deg, 0deg).at(0m, 0m, -0.614m)
    return merge([nickel(sweep), barrel, collar, mass, stop, ridge, stud, paper(merge(marks))])
}

// The pivot to stylus length is 230 mm. The first swivel clears the
// platter. A second track carries the tip 125 µm inward on each turn.
const axle = point3(1.84m, 0.202m, -1.08m)
const home = -21.918537475deg
const touch = point3(0m, -0.202m, 2.3m)
const tower = object3d("bearing", Pivot(), point3(1.84m, 0m, -1.08m))
const swivel = group3d("swivel", axle).motion([
    poseKey(0s, axle, -4deg), poseKey(1.32s, axle, home)
], "smooth")
const bearing = object3d("pivot", Hinge(), zero, "swivel")
const glide = group3d("glide", zero, "swivel").motion([
    poseKey(cue, zero), poseKey(length, zero, -0.189089656deg)
])
const lift = group3d("lift", zero, "glide").motion([
    poseKey(1.31s, zero, pitch = -1.56deg), poseKey(cue, zero, pitch = 0deg)
], "smooth")
const wand = Arm()
const cart = Pickup()
const tonearm = object3d("arm", wand, zero, "lift")
const pickup = object3d("cartridge", cart, touch, "lift", yaw = -24deg)
export wand to "models/arm.glb"
export cart to "models/pickup.glb"

const spindle = nickel(merge([post(0.036m, 0.104m, 0.041m, 56),
    sphere(0.036m, 40, 12).smooth().scale(1, 0.32, 1).at(0m, 0.093m, 0m)]))
const motor = group3d("drive", zero).motion([
    poseKey(0s, zero), poseKey(length, zero, -2400deg)
], rotation = "unwrapped")
const vinyl = object3d("disc", LP, zero, "drive")
const platter = object3d("platter", Wheel, zero, "drive")
const pin = object3d("pin", spindle, zero)
const origin = point3(0.35m, -0.66m, 0.52m)
const wide = perspective(point3(-1.72m, 4.96m, 6.79m), origin, 29.9deg).rolled(-6deg)
const slide = perspective(point3(-1.45m, 0.58m, 2.05m), point3(0m, 0m, 0.49m), 24deg)
const close = perspective(point3(1.09m, 0.254m, 1.63m), point3(0.98m, 0.028m, 1.05m), 21deg)
fn Turntable(meter: AudioLevels) -> Scene3D {
    return scene3d([motor, vinyl, platter, pin, housing, VU(meter), table,
        tower, swivel, bearing, glide, lift, tonearm, pickup], wide, "#0f1924")
        .lit(point3(-1.3m, 3.79m, 2.72m), "#ffecd4", 1.5, "#d6e0ff", 0.21)
        .withGround("#854a32").withShadows()
        .withPanel(point3(-2.7m, 2.2m, -3.2m), zero, 2.6m, 0.54m, "#ffce8f", 6, 18deg)
        .withPanel(point3(2.2m, 1.9m, -2.4m), zero, 0.65m, 3m, "#accdff", 5.1, 32deg)
        .withPanel(point3(-2.4m, 1.2m, 2.93m), zero, 1.21m, 2.8m, "#fff1d0", 3.1, 12deg)
        .withBloom(0.095, 1.5)
        .graded(0.92, "aces")
}

// Each cut advances the same transport. A new view and its softbox
// start at the cut, while the platter, arm and VU keep the master clock.
fn move(master: Clip, first: Int, last: Int, a: View3D, b: View3D, aperture: Length) -> Clip {
    let start = seconds(first, 24fps)
    let end = seconds(last, 24fps)
    let shot = master.trim(start, end)
        .withViews([viewKey(0s, a), viewKey(end - start, b, "linear")])
    if aperture > 0m {
        return shot.withLens(aperture, samples = 8, blades = 7, sampling = "joint")
    }
    return shot
}

fn swing(master: Clip) -> Clip {
    let a = perspective(point3(2.16m, 5.91m, 2.25m), point3(0.56m, -0.53m, 0.21m), 40deg).rolled(-27deg)
    let b = perspective(point3(1.53m, 5.58m, 1.93m), point3(0.59m, -0.48m, 0.19m), 38deg).rolled(-23deg)
    return move(master, 0, 32, a, b, 0m).shot("swing")
}

fn landing(master: Clip) -> Clip {
    let nib = point3(0.981m, 0m, 1.054m)
    let a = perspective(point3(0.534m, 0.134m, 1.533m), nib, 19deg)
    let b = perspective(point3(0.668m, 0.069m, 1.38m), nib, 16deg)
    return move(master, 32, 72, a, b, 0.009m)
        .aimedAt("cartridge", 0.017m).focusedOn("cartridge", 0.003m)
        .withPanelTrack([
            panelKey(0s, point3(2.49m, 0.43m, -0.513m), nib, 0.28m, 0.8m, "#ffedcb", 1, 27deg),
            panelKey(1.57s, point3(2.8m, 0.57m, -0.234m), nib, 0.243m, 0.78m, "#ffcc9c", 1.25, 31deg, "linear")
        ]).shot("contact")
}

fn spindleWalk(master: Clip) -> Clip {
    let a = perspective(point3(-0.52m, 0.48m, 2.36m), point3(0m, 0m, 0.446m), 23deg)
    return move(master, 72, 108, a, slide, 0.059m)
        .focusedOn("pin", 0.028m)
        .withPanelTrack([
            panelKey(0s, point3(-0.26m, 0.95m, -2.51m), zero, 0.292m, 2.65m, "#ffd39c", 3.3, -31deg),
            panelKey(1.5s, point3(2.48m, 1.34m, -1.8m), zero, 0.43m, 1.76m, "#ffe9c4", 4.3, 28deg, "linear")
        ]).shot("spindle")
}

fn dance(master: Clip) -> Clip {
    let face = point3(2.047m, -0.349m, 0.641m)
    let a = perspective(point3(2.702m, 0.539m, 1.417m), face, 30deg).rolled(5deg)
    let b = perspective(point3(2.115m, 0.558m, 1.251m), point3(2.047m, -0.349m, 0.583m), 28deg).rolled(-5deg)
    return move(master, 108, 144, a, b, 0.043m).shot("meter")
}

fn strobe(master: Clip) -> Clip {
    let a = perspective(point3(-0.61m, -0.136m, 2.86m), point3(-0.23m, -0.219m, 1.49m), 22deg)
    let b = perspective(point3(0.19m, 0.13m, 2.78m), point3(0.09m, -0.192m, 1.52m), 25deg)
    let target = point3(0m, -0.19m, 1.51m)
    return move(master, 144, 177, a, b, 0.053m)
        .withPanelTrack([
            panelKey(0s, point3(-1.024m, -0.052m, 2.16m), target, 0.49m, 1.12m, "#b4d5ff", 3.2, 8deg),
            panelKey(1.375s, point3(0.85m, -0.144m, 2.31m), target, 0.81m, 0.98m, "#ffe6c1", 4.1, 42deg, "linear")
        ]).shot("strobe")
}

fn engraving(master: Clip) -> Clip {
    let a = perspective(point3(1.25m, 0.387m, 1.946m), point3(0.984m, 0.062m, 1.022m), 21deg)
    let nib = point3(0.981m, 0m, 1.054m)
    return move(master, 177, 210, a, close, 0.011m)
        .focusedOn("cartridge", 0.014m)
        .withPanelTrack([
            panelKey(0s, point3(-0.23m, 0.849m, -0.713m), nib, 0.38m, 1.21m, "#fff2c9", 2.2, 22deg),
            panelKey(1.375s, point3(1.13m, 0.691m, -0.63m), nib, 0.4m, 1.34m, "#ffb15e", 4.2, 36deg, "linear")
        ]).shot("diamond")
}

// Lock the title in place while the rest of the world turns.
fn locked(master: Clip) -> Clip {
    let read = perspective(point3(0m, 2.47m, 0.781m), zero, 32deg)
    return master.trim(8.75s, 10s).mountedOn("disc").withView(read).shot("label")
}

fn reveal(master: Clip) -> Clip {
    let b = perspective(point3(-0.68m, 5.41m, 7.18m), point3(0.45m, -0.57m, 0.58m), 28.4deg).rolled(-3deg)
    return move(master, 240, 288, wide, b, 0m).shot("side-a")
}

// The groove turns once per bar. At 100 bpm each quarter lasts 600 ms.
// Felt, tines and a little pitch beating give the keys their attack and tail.
fn tine(pitch: String) -> Sound {
    return resonate(pitch, 1650ms, [
        overtone(1, 1, 446ms), overtone(1.0047, 0.31, 537ms),
        overtone(2.012, 0.24, 174ms), overtone(3.006, 0.062, 119ms),
        overtone(5.09, 0.091, 83ms), overtone(7.33, 0.087, 41ms),
        overtone(12.13, 0.043, 8ms)
    ], attack = 6ms, release = 271ms)
}
fn upright(pitch: String) -> Sound {
    return resonate(pitch, 831ms, [
        overtone(1, 0.89, 203ms), overtone(2.0004, 1, 141ms),
        overtone(3.0021, 0.257, 103ms), overtone(4.001, 0.243, 77ms),
        overtone(6.04, 0.104, 46ms), overtone(14.47, 0.179, 18ms)
    ], attack = 9ms, release = 203ms)
}
fn solo(pitch: String) -> Sound {
    return resonate(pitch, 1460ms, [
        overtone(1, 1, 368ms), overtone(0.9968, 0.37, 302ms),
        overtone(2.005, 0.248, 123ms), overtone(3.001, 0.116, 66ms),
        overtone(4.017, 0.101, 147ms), overtone(8.63, 0.044, 39ms)
    ], attack = 11ms, release = 338ms)
}
fn cymbal() -> Sound {
    return resonate("G5", 655ms, [
        overtone(1, 0.23, 56ms), overtone(2.26, 0.51, 111ms),
        overtone(3.49, 0.72, 85ms), overtone(4.94, 0.26, 89ms),
        overtone(6.97, 0.6, 81ms), overtone(7.69, 0.5, 117ms),
        overtone(9.51, 0.47, 125ms), overtone(11.77, 0.94, 138ms),
        overtone(14.53, 0.91, 86ms)
    ], attack = 2ms, release = 158ms)
}

const keysBus = audioBus("tines")
const bassBus = audioBus("upright")
const kitBus = audioBus("brushes")
const headBus = audioBus("lead")
const waxBus = audioBus("surface")
const liftBus = audioBus("mechanics")
record Change(at: Time, root: String, other: String, third: String, seventh: String, top: String)

fn trio(tape: Clip) -> Clip {
    var mix = tape
    let ride = cymbal()
    let kick = tone(122, 195ms, 34)
    let changes = [
        Change(2.4s, "E2", "B1", "G3", "D4", "F#4"),
        Change(4.2s, "A1", "E2", "G3", "C#4", "F#4"),
        Change(6s, "D2", "A1", "F#3", "C#4", "E4"),
        Change(7.8s, "G1", "A1", "F#3", "B3", "D4"),
        Change(9.6s, "D2", "A1", "F#3", "B3", "E4")
    ]
    var seed = 81
    for bar in changes {
        let t = bar.at
        mix = mix.score(upright(bar.root), t + 3ms, 0.494, -0.052, bassBus)
            .score(kick, t, 0.27, 0, kitBus)
            .score(noiseBand(1407, 68ms, 284, seed = seed), t + 2ms, 0.051, -0.16, bassBus)
            .score(tine(bar.third), t + 14ms, 0.216, -0.423, keysBus)
            .score(tine(bar.seventh), t + 29ms, 0.194, 0.289, keysBus)
            .score(tine(bar.top), t + 43ms, 0.188, 0.517, keysBus)
            .score(noiseBand(6140, 430ms, 4298, seed = seed + 1, attack = 3ms, release = 422ms),
                t + 11ms, 0.078, -0.435, kitBus)
            .score(ride, t + 9ms, 0.119, -0.411, kitBus)
        if t < 9.6s {
            mix = mix.score(noiseBand(1022, 462ms, 3517, q = 0.66, seed = seed + 2,
                attack = 303ms, release = 155ms), t + 289ms, 0.046, 0.388, kitBus)
                .score(tone(214, 117ms, 161), t + 622ms, 0.111, 0.228, kitBus)
                .score(noiseBand(4896, 251ms, 1054, q = 0.52, seed = seed + 3, release = 179ms),
                    t + 616ms, 0.094, 0.33, kitBus)
                .score(ride, t + 994ms, 0.053, -0.33, kitBus)
                .score(tine(bar.seventh), t + 1009ms, 0.112, -0.178, keysBus)
                .score(upright(bar.other), t + 1192ms, 0.345, 0, bassBus)
                .score(noiseBand(7566, 151ms, 3920, seed = seed + 4), t + 1184ms, 0.069, -0.48, kitBus)
                .score(ride, t + 1190ms, 0.096, -0.341, kitBus)
        }
        seed = seed + 17
    }
    return mix.score(upright("C#2"), 5.819s, 0.238, 0, bassBus)
        .score(tine("G3"), 9.003s, 0.221, -0.32, keysBus)
        .score(tine("C#4"), 9.015s, 0.203, 0.25, keysBus)
        .score(tine("A#4"), 9.027s, 0.162, 0.36, keysBus)
        .score(tine("A3"), 9.717s, 0.143, -0.31, keysBus)
        .score(upright("D3"), 10.793s, 0.151, 0.19, bassBus)
}

record Phrase(at: Time, note: String, gain: Float)
fn theme(tape: Clip) -> Clip {
    let head = [
        Phrase(2.386s, "B4", 0.289), Phrase(2.809s, "D5", 0.254),
        Phrase(3.008s, "E5", 0.317), Phrase(3.581s, "F#5", 0.251),
        Phrase(3.996s, "E5", 0.173), Phrase(4.211s, "C#5", 0.27),
        Phrase(4.805s, "B4", 0.242), Phrase(5.216s, "A4", 0.231),
        Phrase(5.403s, "G4", 0.192), Phrase(6.012s, "F#4", 0.268),
        Phrase(6.597s, "A4", 0.225), Phrase(7.013s, "C#5", 0.199),
        Phrase(7.198s, "E5", 0.23), Phrase(7.811s, "D5", 0.293),
        Phrase(8.435s, "B4", 0.237), Phrase(8.797s, "A4", 0.209),
        Phrase(9.013s, "G4", 0.187), Phrase(9.409s, "E4", 0.172),
        Phrase(9.618s, "F#4", 0.244), Phrase(9.814s, "A4", 0.203),
        Phrase(10.013s, "D5", 0.212), Phrase(10.231s, "E5", 0.153)
    ]
    var mix = tape
    for hit in head {
        let voice = solo(hit.note)
        mix = mix.score(voice, hit.at, hit.gain, 0.137, headBus)
            .score(voice, hit.at + 43ms, hit.gain * 0.213, -0.671, headBus)
            .score(voice, hit.at + 395ms, hit.gain * 0.108, 0.593, headBus)
    }
    return mix
}

// The motor and lift are outside the programme. Surface noise starts
// with the diamond, a short pickup before the first downbeat.
fn wax(tape: Clip) -> Clip {
    let grainA = noiseBand(2232, 3651ms, 1400, q = 0.72, seed = 302, release = 469ms)
    let grainB = noiseBand(926, 3651ms, 2641, q = 0.63, seed = 498, release = 624ms)
    let click = noiseBand(5431, 13ms, 761, q = 1.3, seed = 13, attack = 1ms, release = 11ms)
    var sideA = tape.score(noiseBand(1121, 37ms, 136, seed = 811, attack = 1ms), cue, 0.42, 0.211, waxBus)
        .score(tone(121, 192ms, 34), cue, 0.485, 0, waxBus)
        .score(tone(814, 31ms, 464), cue + 4ms, 0.09, 0.113, waxBus)
        .score(click, cue + 118ms, 0.114, -0.37, waxBus)
    for i in range(3) {
        let start = cue + 3271ms * i
        sideA = sideA.score(grainA, start, 0.014, -0.62, waxBus)
            .score(grainB, start, 0.017, 0.62, waxBus)
    }
    for i in range(6) {
        let tick = cue + 194ms + 1800ms * i
        sideA = sideA.score(click, tick, 0.117, -0.432, waxBus)
            .score(click, tick + 54ms, 0.043, 0.256, waxBus)
    }
    return sideA.audioGain(1, 0s, 530ms)
}

fn room(tape: Clip) -> Clip {
    let grease = noiseBand(288, 1275ms, 878, q = 0.89, seed = 48, attack = 469ms, release = 653ms)
    let oil = noiseBand(591, 812ms, 172, q = 1.63, seed = 93, attack = 76ms, release = 496ms)
    let catch = noiseBand(1965, 63ms, 623, q = 0.89, seed = 91, attack = 1ms, release = 47ms)
    let whirr = noiseBand(92, 4350ms, 91, q = 3, seed = 387, attack = 212ms, release = 320ms)
    var soundbed = tape.score(grease, 14ms, 0.04, 0.408, liftBus)
        .score(catch, 48ms, 0.238, 0.468, liftBus)
        .score(tone(621, 76ms, 481), 53ms, 0.094, 0.37, liftBus)
        .score(catch, 1.294s, 0.157, 0.362, liftBus)
        .score(tone(339, 88ms, 177), 1.306s, 0.147, 0.231, liftBus)
        .score(oil, 1.322s, 0.061, 0.293, liftBus)
    for i in range(3) {
        soundbed = soundbed.score(whirr, 4s * i, 0.027, -0.283, liftBus)
    }
    return soundbed.audioGain(1, 0s, 306ms)
}

video Runout {
    let song = wax(theme(trio(card("", "", length))))
    let meter = audioLevels(song, attack = 34ms, release = 101ms, lowHz = 44, highHz = 10300)
    let master = sceneShot(Turntable(meter), length)
    let picture = compose([
        swing(master), landing(master), spindleWalk(master), dance(master),
        strobe(master), engraving(master), locked(master), reveal(master)
    ])
    sequence [room(picture.overlay(song, 0s, opacity = 0, sound = true))]
}
export Runout to "runout.mp4" at 24fps

// Watch the lettering on three consecutive revolutions. Frames 0, 54
// and 108 begin with identical geometry under the same light.
video Slip {
    let eye = perspective(point3(0m, 2.71m, 0.83m), point3(0m, 0m, 0.066m), 24.6deg)
    let stage = scene3d([motor, vinyl, pin], eye, "#070a15")
        .lit(point3(-1.3m, 3.79m, 2.72m), "#ffecd4", 1.5, "#d6e0ff", 0.21)
        .withPanel(point3(-2.7m, 2.2m, -1.2m), zero, 2.6m, 0.54m, "#ffce8f", 6, 18deg)
        .withPanel(point3(1.7m, 2.3m, -0.9m), zero, 0.65m, 3m, "#accdff", 5.1, 32deg)
        .withPanel(point3(-2.4m, 1.2m, 2.93m), zero, 1.21m, 2.8m, "#fff1d0", 3.1, 12deg)
        .withBloom(0.095, 1.5).graded(0.93, "aces")
    let study = sceneShot(stage, 5.4s).withShutterTrack([
        shutterKey(0s, 0deg),
        shutterKey(1.8s, 180deg, "linear"),
        shutterKey(3.6s, 360deg, "linear"),
        shutterKey(5.2s, 0deg)
    ])
    sequence [study]
}
export Slip to "slip.mp4" at 30fps
