use "flip.rg"

// Six controls travel with the clock into both films.
const finish: String = control("#34514e", label = "Case enamel", aliases = ["Shell color", "Paint"],
    format = "hex6", choices = [choice("Fern", "#4a6641"), choice("Saffron", "#ffb535")])
const paper: String = control("#eee3cd", label = "Card color", aliases = ["Flap ink", "Paint"],
    format = "hex6", choices = [choice("Cream", "#f5ead4"), choice("Charcoal", "#312f30")])
const caseWidth: Length = control(0.32m, min = 0.25m, max = 0.48m, step = 0.01m, label = "Case width", aliases = ["Body width"])
const lean: Angle = control(-5deg, min = -20deg, max = 20deg, step = 1deg, label = "Face tilt", aliases = ["Dial angle"])
const minute: Int = control(17, min = 0, max = 59, step = 1, label = "Minute")
const showFeet: Bool = control(true, label = "Show feet", aliases = ["Stand"])

// Shared studio, different camera, signs and soundtrack.
const duration: Time = control(4s, min = 2s, max = 8s, step = 0.5s, label = "Shot duration", aliases = ["Running time"])
const backdrop: String = control("#2e2020", label = "Studio background", aliases = ["Backdrop color"], format = "hex6")
const tagline: String = control("CATCH THE LIGHT", label = "Opening caption", aliases = ["Slogan"])
const arc: Angle = control(120deg, min = 30deg, max = 360deg, step = 5deg, label = "Camera arc", aliases = ["Sweep"])
const station: String = control("PARK STREET", label = "Station name", aliases = ["Stop name"])
const lastLine: String = control("HOME BY NINE", label = "Closing caption", aliases = ["Slogan"])

// The asset and the moving version both read 08:mm at the end of the shot.
const stretch = caseWidth / 0.32m
const tens = roundDown(minute / 10)
const prior = (minute + 59) % 60
fn previousHour(m: Int) -> Int {
    if m == 0 { return 7 }
    return 8
}

input Zero: Mesh = typeMetal(0)
input Hour: Mesh = typeMetal(8)
input Decimal: Mesh = typeMetal(tens)
input Unit: Mesh = typeMetal(minute % 10)
input OldHour: Mesh = typeMetal(previousHour(minute))
input OldDecimal: Mesh = typeMetal(roundDown(prior / 10))
input OldUnit: Mesh = typeMetal(prior % 10)

const fascia = shell(finish)
const pins = drum()
const drums = merge([
    pins.at(-0.099m, 0m, 0m).namespaceParts("h1"), pins.at(-0.037m, 0m, 0m).namespaceParts("h2"),
    pins.at(0.037m, 0m, 0m).namespaceParts("m1"), pins.at(0.099m, 0m, 0m).namespaceParts("m2")
])
const body = merge([fascia, drums.at(0m, 0.004m, 0.059m)])
const zeroCard = flap(Zero, paper, true)
const hourCard = flap(Hour, paper, true)
const leftCard = flap(Decimal, paper, true)
const rightCard = flap(Unit, paper, true)
const lower = 0.05961m

fn stillDrum(top: Mesh, next: Mesh, x: Length) -> Mesh {
    return merge([
        top.at(0m, 0m, 0.0564m).namespaceParts("top"),
        flap(next, paper, false).at(0m, 0m, lower).namespaceParts("bottom")
    ]).at(x, 0.004m, 0m)
}

fn height(feet: Bool) -> Length {
    if feet { return 0.089m }
    return 0.016m + 0.054m * cos(lean) + 0.032m * abs(sin(lean))
}
const center = height(showFeet)
fn seated(s: Mesh) -> Mesh {
    let seatedBody = s.rotate(lean, 0deg, 0deg).at(0m, center, 0m)
    if showFeet { return merge([seatedBody, supports()]) }
    return seatedBody
}
const fixed = stillDrum(zeroCard, Zero, -0.099m).namespaceParts("h1")
const settled = merge([
    body, fixed, stillDrum(hourCard, Hour, -0.037m).namespaceParts("h2"),
    stillDrum(leftCard, Decimal, 0.037m).namespaceParts("m1"),
    stillDrum(rightCard, Unit, 0.099m).namespaceParts("m2")
])
input Waymark: Mesh = seated(settled).scale(stretch, 1, 1)
export Waymark to "waymark.glb"

// A hinge carries two faces. Behind it the next upper half is ready to
// appear. The lower half remains covered once the new card has landed.
const origin = point3(0m, 0m, 0m)
const beat = duration / 2

fn mechanical(id: String, at: Length, upper: Mesh, next: Mesh, previous: Mesh,
    changes: Bool, delay: Time) -> List<Node3D> {
    let pos = point3(at * stretch, 0.004m, 0.059m)
    if !changes {
        let staticFace = stillDrum(upper, next, at).scale(stretch, 1, 1)
        return [object3d(id, staticFace, origin, "housing")]
    }
    let waiting = merge([
        upper.namespaceParts("top"),
        flap(previous, paper, false).namespaceParts("bottom")
    ]).scale(stretch, 1, 1)
    let twoSides = leaf(flap(previous, paper, true), flap(next, paper, false))
    return [
        object3d(id, waiting, point3(at * stretch, 0.004m, 0.0564m), "housing"),
        pivot(id + "Leaf", twoSides.scale(stretch, 1, 1), pos, beat + delay)
    ]
}

fn clock() -> List<Node3D> {
    let wall = merge([body, fixed]).scale(stretch, 1, 1)
    var parts = [object3d("housing", wall, point3(0m, center, 0m), pitch = lean)]
    if showFeet { parts = parts.append(object3d("feet", supports().scale(stretch, 1, 1), origin)) }
    return parts.concat(mechanical("hours", -0.037m, hourCard, Hour, OldHour, minute == 0, 126ms))
        .concat(mechanical("tens", 0.037m, leftCard, Decimal, OldDecimal, minute % 10 == 0, 66ms))
        .concat(mechanical("minutes", 0.099m, rightCard, Unit, OldUnit, true, 0ms))
}

const extra = 1m * max(0, (caseWidth - 0.32m) / 1m)
const mount = object3d("plinth", plinth(caseWidth * 0.5 + 0.051m, "#142632"), origin)
const table = object3d("floor", box(2.1m, 0.014m, 2.1m).paint("#472122").material(0.1, 0.47),
    point3(0m, -0.0621m, 0m))
const subject = point3(0m, center, 0.021m)

fn salon(nodes: List<Node3D>, view: View3D, sun: String, sky: String) -> Scene3D {
    return scene3d(nodes.concat([mount, table]), view, backdrop)
        .lit(point3(-0.71m, 0.96m, 0.59m), sun, 1.64, sky, 0.29)
        .withPanel(point3(-0.36m, 0.477m, 0.396m), subject, 0.35m, 0.5m, "#ffdcab", 2.52, -16deg)
        .withPanel(point3(0.38m, 0.355m, -0.15m), subject, 0.18m, 0.57m, "#b7fffb", 3.88)
        .withShadows(0.84).withShadowMaps(2048, 2).withBloom(0.12, 1.12).graded(0.69, "aces")
}

input sign: Mesh = textMesh(tagline, 0.038m, 0.002m, tracking = 0.007m, steps = 4)
fn dawn(phase: Float) -> View3D {
    let a = arc * (0.5 - smoothstep(phase))
    let distance = 0.796m - 0.079m * smoothstep(phase)
    let elevation = 0.117m - smoothstep(phase) * 0.106m
    let focus = point3(0m, center + 0.009m, 0m)
    return perspective(point3(sin(a) * distance, center + elevation, cos(a) * distance), focus, 22deg + 58deg * (extra / 1m))
}

fn daylight() -> Clip {
    let halo = object3d("sun", sunrise(), point3(0m, 0.003m, -0.872m))
    let window = object3d("gallery", alcove(backdrop), origin)
    // Hold the inscription above the dial through the start of any sweep.
    var track: List<PoseKey> = []
    for i in range(10) {
        let t = i / 24
        track = track.append(poseKey(duration * t, origin, yaw = arc * (0.5 - smoothstep(t))))
    }
    let angle = group3d("opening", origin).motion(track)
    let reading = point3(0m, center + 0.128m, -0.657m)
    let title = object3d("title", porcelain(sign.fitWithin(0.737m, 0.038m)).namedPart("type"), reading, "opening").motion([
        poseKey(duration * 0.23, reading),
        poseKey(duration * 0.375, point3(0m, center + 0.58m, -0.657m), scale = 0.2)
    ], "smooth")
    let hero = object3d("timepiece", Waymark, origin)
    let room = salon([hero, window, halo, angle, title], dawn(0), "#ffded2", "#dcd5ff")
    var keys: List<ViewKey> = []
    for i in range(25) {
        keys = keys.append(viewKey(duration * (i / 24), dawn(i / 24), "linear"))
    }
    return sceneShot(room, duration).withViews(keys, "curved")
        .withPanelTrack([
        panelKey(0s, point3(-0.48m, 0.154m, -0.23m), subject, 0.099m, 0.4m, "#ff803d", 7.5),
        panelKey(duration, point3(0.48m, 0.181m, 0.31m), subject, 0.075m, 0.4m, "#ffc17e", 4.3)
    ]).withShutter(136deg)
}

input placeName: Mesh = textMesh(station, 0.0162m, 0.0015m, tracking = 0.0041m, steps = 4)
input notice: Mesh = textMesh(lastLine, 0.0106m, 0.0013m, tracking = 0.0024m, steps = 4)
fn departure() -> Clip {
    let name = object3d("station", marquee(placeName), point3(0m, center + 0.12m, -0.088m))
    let wall = object3d("tiles", stationTiles(backdrop), point3(0m, 0.149m, -0.251m))
    let axle = point3(0m, -0.027m, caseWidth / 2 + 0.071m)
    let rails = object3d("brackets", brackets(), axle)
    let line = object3d("notice", ticket(notice), axle).motion([
        poseKey(duration * 0.728, axle, pitch = 180deg),
        poseKey(duration * 0.796, axle, pitch = -6deg),
        poseKey(duration * 0.824, axle)
    ], "smooth", "unwrapped")
    let shot = perspective(point3(0m, 0.117m, 0.952m + extra * 1.68), point3(0m, 0.07m, 0m), 22deg)
    let close = perspective(point3(0m, center + 0.022m, 0.643m + extra * 1.35),
        point3(0m, center + 0.014m, 0.01m), 22deg)
    let room = salon(clock().concat([name, rails, line, wall]), shot, "#fbe3c2", "#759bd6")
    let move = sceneShot(room, duration).withViews([
        viewKey(0s, shot), viewKey(duration * 0.414, close), viewKey(duration * 0.565, close),
        viewKey(duration * 0.742, shot), viewKey(duration, shot)
    ]).withShutter(92deg)
    var print = strike(move, beat, 0.23)
    if minute % 10 == 0 { print = strike(print, beat + 66ms, 0.086) }
    if minute == 0 { print = strike(print, beat + 126ms, -0.086) }
    return platform(print, duration)
}

video Daybreak { sequence [morning(daylight(), duration)] }
video LastTrain { sequence [departure()] }
export Daybreak to "daybreak.mp4" at 24fps
export LastTrain to "last-train.mp4" at 24fps
