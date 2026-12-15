use "glider.rg"
use "room.rg"
use "mail.rg"

// Full-detail exports. The game uses lighter stamp, rack and scale meshes.
input Letter: Mesh = Glider()
input Stamp: Mesh = InkStamp()
input Outbox: Mesh = MailRack()
input Parcel: Mesh = AirLetter()
input Scale: Mesh = PostalScale()
export Letter to "models/airmail.glb"
export Bell to "models/hoop.glb"
export Stamp to "models/stamp.glb"
export Outbox to "models/outbox.glb"
export Parcel to "models/parcel.glb"
export Scale to "models/scale.glb"

// Heights are measured at the keel fold. Speeds use metres per second.
record Flight(tick: Int = 0, age: Int = 0, height: Float = 0.237, climb: Float = 0,
    pitch: Float = 0, force: Float = 0, dial: Float = 0, passed: Int = 0, total: Int = 0,
    lost: Int = 0, rest: Int = 0, result: Int = 0, down: Bool = false, flashed: Int = -30, phase: Angle = 0deg)
event Launch(attempt: Int)
event Chime(index: Int, fraction: Float, offset: Float, points: Int)
event Dropped(where: Int)
event Delivered(score: Int, attempts: Int)

const rate = 30
const pace = 0.294
const ready = -0.854
// Scoring uses the central 130 mm. A keel that passes near the rim
// could leave a trailing folded wing in the brass several ticks later.
const band = 0.065
const landing = 0.928
fn along(age: Int) -> Float { return ready + pace * age / rate }
fn buoyancy(s: Flight) -> Float {
    let decay = smoothstep((along(s.age) - ready) / 0.82)
    return (1 - decay) * 0.148
}
fn ding(note: String) -> Sound {
    return resonate(note, 980ms, [overtone(1, 1, 266ms), overtone(2.01, 0.21, 151ms),
        overtone(3.34, 0.12, 99ms), overtone(5.72, 0.037, 33ms)], attack = 3ms, release = 357ms)
}
sound First = ding("A4")
sound Second = ding("C#5")
sound Third = ding("E5")
sound Fourth = ding("A5")
sound Paper = noiseBand(2130, 290ms, 970, seed = 713, attack = 72ms, release = 196ms)
sound Fall = noiseBand(619, 238ms, 170, q = 2.1, seed = 34, attack = 9ms, release = 224ms)

system deliver(s: Flight, input: WorldInput) -> Flight {
    let tick = s.tick + 1
    let pressed = input.action || input.axisY > 0.4 || input.pointerDown
    let speed = lerp(s.dial, 0.46 + 0.54 * s.force, 0.157)
    let phase = angleDelta(0deg, s.phase + (11 + 15 * speed) * 1deg)
    if s.result != 0 {
        if s.result < 0 && tick - s.rest >= 23 {
            return Flight(tick, dial = speed, lost = s.lost, down = pressed, phase = phase)
        }
        return Flight(tick, s.age, s.height, s.climb, s.pitch, 0, speed, s.passed, s.total,
            s.lost, s.rest, s.result, pressed, s.flashed, phase)
    }
    if s.age == 0 {
        if !pressed || s.down { return Flight(tick, dial = speed, lost = s.lost, down = pressed, phase = phase) }
        emit Launch(s.lost + 1)
        playSound(Paper, 0.42, -0.36)
    }
    let age = s.age + 1
    var target = 0.0
    if pressed { target = 1.0 }
    let force = lerp(s.force, target, 0.36)
    // A first-order rotor response drives lift. Drag opposes climb.
    // Release to sink. The assist weakens as the glider leaves the fan.
    let accel = 1.377 * force - 0.667 + buoyancy(s) - 3.76 * s.climb
    let climb = s.climb + accel / rate
    let h = s.height + (s.climb + climb) / (2 * rate)
    let pitch = lerp(s.pitch, 74 * climb + 3.5 * force, 0.234)
    var passed = s.passed
    var total = s.total
    var flash = s.flashed
    var rest = 0
    var result = 0
    var lost = s.lost
    let x = along(age)
    if h < 0.056 || h > 0.493 { result = -1 }
    if passed < 3 && result == 0 {
        let hoop = gate(passed)
        let dx = hoop.x / 1m - x
        if dx <= 0 {
            let fraction = clamp(1 + dx * rate / pace, 0, 1)
            let offset = lerp(s.height, h, fraction) - hoop.y / 1m
            if abs(offset) <= band {
                let awarded = 500 - round(250 * abs(offset) / band)
                if passed == 0 { playSound(First, 0.44, -0.516, fraction = fraction) }
                if passed == 1 { playSound(Second, 0.41, 0, fraction = fraction) }
                if passed == 2 { playSound(Third, 0.42, 0.516, fraction = fraction) }
                passed = passed + 1
                flash = tick
                total = total + awarded
                emit Chime(passed, fraction, offset, awarded)
            }
            if abs(offset) > band { result = -1 }
        }
    }
    if result < 0 {
        playSound(Fall, 0.52)
        lost = lost + 1
        rest = tick
        emit Dropped(passed)
    }
    if x >= landing && passed == 3 && result == 0 {
        result = 1
        rest = tick
        emit Delivered(total, lost + 1)
        playSound(Fourth, 0.427, 0.68)
    }
    return Flight(tick, age, h, climb, pitch, force, speed, passed, total, lost, rest, result, pressed, flash, phase)
}

// Transfer from flight to a tangent-matched landing on the leather.
// At rest the nose, keel and one wing tip support the folded paper.
fn paper(s: Flight) -> Node3D {
    var x = along(s.age)
    var height = s.height
    var roll = s.pitch
    var bank = 14.0 + 7 * sin((s.tick % 360) * 11deg)
    if s.result > 0 {
        let ticks = s.tick - s.rest
        let u = clamp(ticks / 24, 0, 1)
        let c = u * (1 - u) * (1 - u)
        let f = smoothstep(u)
        x = x + 0.2352 * c + 0.158 * f
        height = lerp(height, 0.008203, f) + max(0.8 * s.climb, -2 * (height - 0.008203)) * c
        roll = lerp(roll, -8.801506, smoothstep(ticks / 17))
        bank = lerp(bank, 28.162062, smoothstep(ticks / 20))
    }
    return object3d("letter", Letter, point3(x * 1m, height * 1m, 0m), pitch = bank * 1deg, roll = roll * 1deg)
}
fn track(s: Flight) -> View3D {
    var settle = 0.0
    if s.result > 0 { settle = smoothstep((s.tick - s.rest) / 28) }
    let focus = point3((along(s.age) + 0.159 - 0.078 * settle) * 1m, 0.258m - 0.168m * settle, 0m)
    return perspective(focus.add(point3(-0.352m + 0.245m * settle, 0.267m, 0.903m - 0.313m * settle)), focus, 35deg)
}
fn draw(s: Flight) -> Scene3D { return workshop(paper(s), track(s), s.phase, s.passed, s.tick - s.flashed) }
fn hud(s: Flight) -> List<HudItem> {
    let ink = "#102c3c"
    let pearl = "#fff2d9"
    let gold = "#ffbc58"
    var words = "HOLD TO RISE"
    if s.down { words = "RELEASE TO DIP" }
    if s.age == 0 { words = "HOLD TO FLY" }
    if s.result < 0 { words = "TRY AGAIN" }
    if s.result > 0 { words = "DELIVERED" }
    return [
        hudBar(1, 0.04, 0.04, 0.386, 0.081, ink, ink),
        hudText("AIR MAIL", 0.057, 0.065, 13px, gold),
        hudText(text(s.passed) + " / 3", 0.217, 0.065, 13px, pearl, "center"),
        hudText(text(s.total) + " PTS", 0.407, 0.065, 13px, pearl, "right"),
        hudBar(1, 0.439, 0.04, 0.25, 0.081, ink, ink),
        hudText(words, 0.564, 0.063, 14px, pearl, "center"),
        hudBar(s.force, 0.439, 0.121, 0.25, 0.013, gold, ink)
    ]
}
fn result(s: Flight) -> Option<GameResult> {
    if s.result != 1 || s.tick - s.rest < 27 { return Option.None() }
    var title = "Special delivery"
    if s.total >= 1400 && s.lost == 0 { title = "First class" }
    var attempts = text(s.lost + 1) + " flights"
    if s.lost == 0 { attempts = "One flight" }
    return Option.Some(gameResult(title, attempts + "   /   three bells", s.total, "pts", 0))
}
const focus = point3(-0.914m, 0.234m, 0m)
const intro = perspective(point3(-0.751m, 0.435m, 0.282m), focus, 28deg)
game Zephyr {
    initial = Flight()
    step = deliver
    draw = draw
    hud = hud
    result = result
    presentation = titleScreen("Zephyr", "The afternoon post", "#ffbc58",
        workshop(paper(Flight()), intro, 0deg, 0, 33), "Take flight", "Lift").withActionOnly()
    tickRate = 30
    saveVersion = 1
    instructions = "Fly through three brass hoops. Hold Space, Up or the picture to rise, release to dip. Aim for the middle for 500 points per hoop. Let go after a miss and press again to fly."
}
export Zephyr to "play/zephyr.html"

// First Class • 24fps print from the last complete delivery in a 30Hz take
input post = takeFile("takes/post.take")
record Crossing(at: Time, pin: Point3)

fn bellAt(index: Int, from: Time) -> Crossing {
    let hit = post.events<Chime>().where(e => e.index == index && e.time > from).exactlyOne()
    let centre = gate(index - 1)
    return Crossing(hit.timeAt(hit.fraction), centre.add(point3(0m, hit.offset * 1m, 0m)))
}

fn flightWindow(a: Time, b: Time, span: Time) -> Clip {
    return post.window(a, b).interpolated(0.045m).fitDuration(span)
        .audioGain(1, fadeIn = 9ms, fadeOut = 19ms)
}

fn finder(eye: Point3, aim: Point3, fov: Angle, cant: Angle) -> View3D {
    return perspective(eye, aim, fov).rolled(cant)
}

fn rack(leg: Clip, a: View3D, b: View3D, iris: Length) -> Clip {
    return leg.withViews([viewKey(0s, a), viewKey(leg.duration(), b, "linear")])
        .withLens(iris, samples = 8, blades = 7, sampling = "joint").focusedOn("letter")
        .withBloom(0.133, 1.26).withShadowMaps(2048, 2)
}

// The camera follows the fold, staying level as the sheet banks.
fn glide(leg: Clip, a: Point3, b: Point3, cant: Angle, rise: Length) -> Clip {
    let start = finder(a, point3(0.012m, rise, 0m), 29deg, cant)
    let end = finder(b, point3(0.026m, -0.004m, 0m), 31deg, cant * 0.37)
    return rack(leg, start, end, 0.0037m).travelingWith("letter").withShutter(123deg)
}

// Each chime sounds half a second into its own shot. Only 350 ms
// of recorded flight pass under the lens. The eye is in world space.
fn peal(hit: Crossing, dolly: Point3, drift: Point3, cant: Angle) -> Clip {
    let close = flightWindow(hit.at - 175ms, hit.at + 175ms, 1s)
    let aim = hit.pin
    let a = finder(aim.add(dolly), aim.add(point3(-0.026m, -0.013m, 0m)), 29deg, cant)
    let b = finder(aim.add(drift), aim.add(point3(0.033m, 0.013m, 0m)), 27deg, cant * 0.37)
    return rack(close, a, b, 0.0056m)
        .withShutterTrack([shutterKey(0s, 135deg), shutterKey(500ms, 43deg), shutterKey(1s, 142deg)])
}

fn firstClass() -> Clip {
    let landingTime = post.events<Delivered>().exactlyOne().time
    let attempts = post.events<Launch>()
    let from = attempts.occurrence(attempts.length() - 1).timeAt(0)
    let a = bellAt(1, from)
    let b = bellAt(2, from)
    let c = bellAt(3, from)
    let edge = 175ms
    let slip = glide(flightWindow(from, a.at - edge, 1500ms),
        point3(0.163m, 0.193m, 0.308m), point3(0.057m, 0.133m, 0.431m), -7deg, 0.014m)
    let high = glide(flightWindow(a.at + edge, b.at - edge, 1500ms),
        point3(0.007m, 0.495m, 0.242m), point3(-0.24m, 0.288m, 0.332m), 9deg, 0m)
    let low = glide(flightWindow(b.at + edge, c.at - edge, 1500ms),
        point3(0.174m, 0.087m, 0.332m), point3(-0.083m, 0.189m, 0.357m), -8deg, 0m)
    let arrival = glide(flightWindow(c.at + edge, landingTime, 1s),
        point3(0.011m, 0.173m, 0.411m), point3(-0.286m, 0.261m, 0.342m), 6deg, 0m)
    let rest = flightWindow(landingTime, landingTime + 900ms, 1500ms)
    // Offset both camera keys from the glider so a high arrival can
    // settle to the same last frame without leaving the picture.
    let down = finder(point3(0.294m, 0.141m, 0.482m), point3(-0.007m, -0.006m, 0m), 30deg, 3deg)
    let flat = finder(point3(0.115m, 0.141m, 0.28m), point3(-0.002m, 0.019m, 0m), 26deg, 0deg)
    let landed = rack(rest, down, flat, 0.0043m).travelingWith("letter").withShutter(93deg)
    return compose([
        slip.shot("slipstream"),
        peal(a, point3(0.413m, 0.076m, 0.322m), point3(0.218m, 0.172m, 0.341m), 10deg).shot("first"),
        high.shot("bank"),
        peal(b, point3(-0.188m, 0.329m, 0.232m), point3(-0.299m, 0.196m, 0.263m), -16deg).shot("second"),
        low.shot("updraft"),
        peal(c, point3(0.252m, -0.049m, 0.256m), point3(0.384m, 0.096m, 0.312m), 13deg).shot("third"),
        arrival.shot("outbox"),
        landed.shot("touchdown")
    ]).withAudioBus(audioBus("flight", 0.284))
}

// A five-beat bar lasts 2.5 seconds. The first three bells land on
// beat five. On the last bar the delivery arrives one beat earlier.
fn reed(note: String) -> Sound {
    return resonate(note, 1860ms, [
        overtone(1, 1, 1500ms), overtone(1.003, 0.38, 1770ms),
        overtone(2, 0.43, 980ms), overtone(3.004, 0.17, 1030ms),
        overtone(4.013, 0.055, 411ms), overtone(5.985, 0.089, 686ms)
    ], attack = 136ms, release = 712ms)
}

fn string(note: String) -> Sound {
    return resonate(note, 1150ms, [
        overtone(1, 1, 290ms), overtone(1.002, 0.69, 364ms),
        overtone(1.994, 0.41, 212ms), overtone(2.998, 0.36, 163ms),
        overtone(4.016, 0.19, 121ms), overtone(5.917, 0.114, 56ms),
        overtone(7.02, 0.083, 42ms), overtone(9.071, 0.062, 27ms)
    ], attack = 3ms, release = 487ms)
}

record Harmony(at: Time, root: String, middle: String, high: String)
record Accent(at: Time, pitch: String, level: Float)
fn lilt(p: Clip) -> Clip {
    let air = audioBus("reeds")
    let harp = audioBus("harp")
    let echo = audioBus("room")
    var music = p
    for h in [
        Harmony(0s, "F#2", "A3", "E4"), Harmony(1440ms, "E2", "C#4", "E4"),
        Harmony(2500ms, "D2", "A3", "F#4"), Harmony(3910ms, "A2", "E4", "F#4"),
        Harmony(5s, "C#2", "G#3", "E4"), Harmony(6420ms, "E2", "G#3", "D4"),
        Harmony(7500ms, "F#2", "A3", "C#4"), Harmony(8440ms, "A2", "C#4", "E4")
    ] {
        music = music.score(reed(h.root), h.at, 0.154, -0.023, air)
            .score(reed(h.middle), h.at + 34ms, 0.082, 0.457, air)
            .score(reed(h.high), h.at + 119ms, 0.071, -0.536, air)
            .score(string(h.root), h.at, 0.214, -0.08, harp)
    }
    for n in [
        Accent(75ms, "C#4", 0.151), Accent(306ms, "E4", 0.157), Accent(534ms, "A4", 0.212),
        Accent(1005ms, "B4", 0.163), Accent(1250ms, "C#5", 0.19), Accent(1512ms, "E5", 0.182),
        Accent(1817ms, "B4", 0.113), Accent(2250ms, "E4", 0.115),
        Accent(2533ms, "F#4", 0.141), Accent(2803ms, "A4", 0.131), Accent(3s, "D5", 0.177),
        Accent(3506ms, "C#5", 0.151), Accent(3750ms, "A4", 0.146), Accent(4s, "F#4", 0.126),
        Accent(4187ms, "E4", 0.128), Accent(4316ms, "A4", 0.113), Accent(4800ms, "B4", 0.136),
        Accent(5050ms, "G#4", 0.164), Accent(5296ms, "B4", 0.12), Accent(5500ms, "E5", 0.181),
        Accent(6s, "F#5", 0.14), Accent(6264ms, "G#5", 0.102), Accent(6500ms, "D5", 0.148),
        Accent(6801ms, "G#4", 0.12), Accent(7500ms, "A4", 0.154), Accent(7740ms, "C#5", 0.167),
        Accent(8021ms, "E5", 0.151), Accent(8246ms, "F#5", 0.139),
        Accent(8534ms, "E4", 0.151), Accent(8692ms, "B4", 0.11), Accent(9042ms, "C#5", 0.118)
    ] {
        let voice = string(n.pitch)
        music = music.score(voice, n.at, n.level, 0.098, harp)
            .score(voice, n.at + 46ms, n.level * 0.265, -0.617, echo)
            .score(voice, n.at + 293ms, n.level * 0.147, 0.56, echo)
    }
    return music
}

fn foley(p: Clip) -> Clip {
    let bells = audioBus("bells")
    let air = audioBus("paper")
    let room = audioBus("room")
    let rush = noiseBand(807, 860ms, 189, q = 0.72, seed = 667, attack = 217ms, release = 420ms)
    let crease = noiseBand(2981, 371ms, 619, q = 0.72, seed = 31, attack = 26ms, release = 278ms)
    var mix = p.scoreAt(Paper, "letter", 2.4m, 71ms, 0.094, air)
    for x in [Accent(2s, "A4", 0.349), Accent(4500ms, "C#5", 0.355), Accent(7s, "E5", 0.364), Accent(8500ms, "A5", 0.349)] {
        let soundOfBell = ding(x.pitch)
        mix = mix.scoreAt(soundOfBell, "letter", 4m, x.at, x.level, bells)
            .score(soundOfBell, x.at + 103ms, x.level * 0.271, -0.56, room)
            .score(soundOfBell, x.at + 308ms, x.level * 0.134, 0.472, room)
            .scoreAt(rush, "letter", 2m, x.at - 210ms, 0.064, air)
    }
    return mix.scoreAt(crease, "letter", 2m, 9606ms, 0.125, air)
        .scoreAt(crease, "letter", 2m, 9749ms, 0.081, air)
}

video FirstClass {
    sequence [foley(lilt(firstClass())).audioGain(1.12, fadeIn = 12ms, fadeOut = 384ms)]
}
export FirstClass to "film/first-class.mp4" at 24fps
