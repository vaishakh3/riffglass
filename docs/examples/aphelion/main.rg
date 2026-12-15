use "table.rg"
export Case to "models/table.glb"
export Moon to "models/moon.glb"
export Sun to "models/sun.glb"

// Each rack asks for one more bank on the way to the Sun. Angles are
// measured clockwise from the long rail. The Moon is always ball zero.
fn start(i: Int) -> Point3 {
    if i == 0 { return position(-1.94m, 0.68m) }
    if i == 1 { return position(2.32m, 0.91m) }
    return position(-2.24m, -0.64m)
}
fn target(i: Int) -> Point3 {
    if i == 0 { return position(1.84m, -0.58m) }
    if i == 1 { return position(-1.42m, 0.14m) }
    return position(2.03m, 0.48m)
}
fn bearing(i: Int) -> Angle {
    if i == 0 { return 3deg }
    if i == 1 { return -157deg }
    return 43deg
}
fn balls(i: Int, aim: Angle, speed: Length) -> List<SphereBody> {
    let moon = sphereBody("moon", start(i), r, bounce = 0.949, friction = 0.04)
    let sun = sphereBody("sun", target(i), r, bounce = 0.949, friction = 0.04)
    let spin = 57.295779513deg * (speed / r)
    let shot = moon.withVelocity(point3(speed * cos(aim), 0m, speed * sin(aim)))
        .withSpin(spin * sin(aim), 0deg, (0deg - spin) * cos(aim))
    return [shot, sun]
}

const longSide = point3(3.2m, 0.3m, 0.1m)
const shortSide = point3(0.1m, 0.3m, 1.7m)
const rails = collisionWorld([
    boxCollider("north", position(0m, -1.6m), longSide).withContact(0.876, 0.018),
    boxCollider("south", position(0m, 1.6m), longSide).withContact(0.876, 0.018),
    boxCollider("west", position(-3.1m, 0m), shortSide).withContact(0.876, 0.018),
    boxCollider("east", position(3.1m, 0m), shortSide).withContact(0.876, 0.018),
    boxCollider("cloth", point3(0m, -0.25m, 0m), point3(3.2m, 0.25m, 1.7m)).withContact(0.026, 0.16, 0.047)
])
const pace = 5.82m
const clock = 24
const limit = 50
const linger = 22
const mint = "#94ffcc"
const coral = "#ff906a"
const ivoryText = "#fff8dd"

record Round(index: Int, angle: Angle, pair: List<SphereBody>, age: Int = 0,
    count: Int = 0, judge: Int = 0, won: Bool = false, score: Int = 0, errors: Int = 0,
    down: Bool = false, steer: Int = 0)
event Release(rack: Int, aim: Angle)
event Bank(rack: Int, rail: String, number: Int, fraction: Float, x: Length, z: Length)
event Touch(rack: Int, rails: Int, won: Bool, fraction: Float, x: Length, z: Length, speed: Float)
event Finish(points: Int, mistakes: Int, fraction: Float)

fn setup(i: Int, aim: Angle, points: Int, misses: Int, held: Bool) -> Round {
    return Round(i, aim, balls(i, aim, 0m), score = points, errors = misses, down = held)
}
fn aimAt(i: Int, x: Float, y: Float, previous: Angle) -> Angle {
    let pin = camera.project(start(i))
    let u = (x - pin.x) / (camera.project(start(i).add(point3(1m, 0m, 0m))).x - pin.x)
    let v = (y - pin.y) / (camera.project(start(i).add(point3(0m, 0m, 1m))).y - pin.y)
    if u * u + v * v < 0.00063 { return previous }
    return atan2(v, u)
}

sound Click = resonate("D6", 167ms, [
    overtone(1, 0.34, 19ms), overtone(1.814, 0.88, 13ms),
    overtone(2.37, 0.28, 9ms), overtone(4.12, 0.27, 5ms)
], attack = 1ms, release = 42ms)
sound Knock = resonate("G3", 239ms, [
    overtone(1, 0.65, 36ms), overtone(1.18, 0.37, 34ms), overtone(2.58, 0.68, 18ms),
    overtone(4.66, 0.54, 10ms), overtone(8.41, 0.19, 6ms)
], attack = 1ms, release = 81ms)
sound Tip = noiseBand(1284, 132ms, 460, q = 0.72, seed = 17, attack = 1ms, release = 116ms)
fn chime(key: String) -> Sound {
    return resonate(key, 1200ms, [overtone(1, 1, 306ms), overtone(2, 0.34, 145ms),
        overtone(3.012, 0.15, 184ms), overtone(5.07, 0.16, 65ms)], attack = 7ms, release = 416ms)
}
sound Chord1 = chime("G4")
sound Chord2 = chime("D5")
sound Chord3 = chime("B5")

system shoot(s: Round, input: WorldInput) -> Round {
    let button = input.pointerDown && input.pointerY < 0.011
    let tap = input.pointerPressed && button
    let strike = input.action && !s.down || tap && abs(input.pointerX - 0.5) < 0.1
    let i = s.index
    if s.judge > 0 && s.age >= s.judge + linger && !(i == 2 && s.won) {
        if s.won { return setup(i + 1, bearing(i + 1), s.score, s.errors, input.action) }
        return setup(i, s.angle, s.score, s.errors, input.action)
    }
    var angle = s.angle
    var pair = s.pair
    if s.age == 0 {
        var held = 0
        if input.axisX > 0.26 { held = round(max(0, s.steer)) + 1 }
        if input.axisX < -0.26 { held = round(min(0, s.steer)) - 1 }
        var delta = 0.5deg
        if abs(held) >= 5 { delta = 2deg }
        if abs(input.axisY) > 0.46 { delta = 0.125deg }
        if held > 0 || tap && input.pointerX > 0.6 { angle = angle + delta }
        if held < 0 || tap && input.pointerX < 0.4 { angle = angle - delta }
        if input.pointerDown && !button { angle = aimAt(i, input.pointerX, input.pointerY, angle) }
        angle = angleDelta(0deg, angle)
        if !strike { return Round(i, angle, pair, score = s.score, errors = s.errors, down = input.action, steer = held) }
        pair = balls(i, angle, pace)
        emit Release(i + 1, angle)
        playSoundAt(Tip, start(i), 22m, 0.58, fraction = 0)
    }

    // Keep playing out the last rebound once the score is known. Late
    // contacts make sound but cannot change a verdict or advance a rack.
    let age = s.age + 1
    var count = s.count
    var judge = s.judge
    var won = s.won
    var score = s.score
    var errors = s.errors
    let next = rails.simulateSpheres(pair, input.dt)
    for b in next {
        for h in b.impacts {
            let gain = clamp(h.speed / 5, 0.08, 1.0)
            if h.id == "sun" {
                playSoundAt(Click, h.point, 22m, gain, fraction = h.fraction)
                if judge == 0 {
                    judge = age
                    won = count == i
                    emit Touch(i + 1, count, won, h.fraction, h.point.x, h.point.z, h.speed)
                    if won {
                        score = score + 1000
                        if i == 0 { playSound(Chord1, 0.38, fraction = h.fraction) }
                        if i == 1 { playSound(Chord2, 0.34, fraction = h.fraction) }
                        if i == 2 {
                            playSound(Chord3, 0.4, fraction = h.fraction)
                            emit Finish(round(max(0, score - errors * 100)), errors, h.fraction)
                        }
                    }
                }
            }
            if h.id != "sun" && h.id != "moon" && h.id != "cloth" {
                playSoundAt(Knock, h.point, 22m, gain, fraction = h.fraction)
                if b.id == "moon" && judge == 0 {
                    count = count + 1
                    emit Bank(i + 1, h.id, count, h.fraction, h.point.x, h.point.z)
                }
            }
        }
    }
    if judge == 0 && (age >= limit || count > i) { judge = age }
    if judge == age && !won { errors = errors + 1 }
    return Round(i, angle, next, age, count, judge, won, score, errors, input.action)
}

fn bodies(pair: List<SphereBody>) -> List<Node3D> {
    var pieces: List<Node3D> = []
    for b in pair {
        if b.id == "moon" { pieces = pieces.append(b.node(Moon)) }
        if b.id == "sun" { pieces = pieces.append(b.node(Sun)) }
    }
    return pieces
}
fn draw(s: Round) -> Scene3D { return stage(bodies(s.pair), camera) }

// Project the Moon's centers one tick apart. Stop at first contact, a
// disqualifying bank or the time limit. The HUD stays out of the film.
fn guide(s: Round) -> List<HudItem> {
    var trail: List<HudItem> = []
    var pair = balls(s.index, s.angle, pace)
    var count = 0
    for t in range(limit) {
        pair = rails.simulateSpheres(pair, 1s / clock)
        for b in pair {
            if b.id == "moon" {
                var tone = "#ffe5a4"
                var size = 0.0058 - t * 0.000047
                var end = false
                for h in b.impacts {
                    if h.id == "sun" {
                        tone = coral
                        if count == s.index { tone = mint }
                        size = 0.011
                        end = true
                    }
                    if h.id != "sun" && h.id != "cloth" {
                        count = count + 1
                        tone = "#fffafa"
                        size = 0.01
                    }
                }
                if count > s.index { tone = coral }
                let p = camera.project(b.at)
                trail = trail.append(hudBar(1, p.x - size / 2, p.y - size * 8 / 9, size, size * 16 / 9, tone, tone))
                if end || count > s.index { return trail }
            }
        }
    }
    return trail
}

fn standings(s: Round) -> List<HudItem> {
    var label = "DIRECT HIT"
    if s.index == 1 { label = "ONE BANK" }
    if s.index == 2 { label = "TWO BANKS" }
    var color = gold
    var left = "SHOT   " + text(s.index + 1) + " / 3"
    var right = text(max(0, s.score - 100 * s.errors)) + "   pts"
    if s.age == 0 { right = text(s.angle / 1deg, 2) + "°" }
    if s.age > 0 { left = "BANKS  " + text(s.count) + " / " + text(s.index) }
    if s.judge > 0 {
        color = coral
        label = "MISSED"
        if s.count < s.index { label = "BANK SHORT" }
        if s.count > s.index { label = "EXTRA BANK" }
        if s.won {
            label = "ECLIPSE"
            color = mint
        }
    }
    let row = [
        hudBar(1, 0.207, 0.016, 0.522, 0.097, night, night),
        hudBar(1, 0.373, 0.113, 0.202, 0.006, color, night),
        hudText(left, 0.284, 0.046, 13px, ivoryText, "center"),
        hudText(label, 0.47, 0.039, 16px, color, "center"),
        hudText(right, 0.648, 0.044, 14px, ivoryText, "center")
    ]
    if s.age == 0 { return row.concat(guide(s)) }
    return row
}

fn rank(s: Round) -> Option<GameResult> {
    if s.index < 2 || !s.won || s.age < s.judge + linger { return Option.None() }
    var name = "Three eclipses"
    if s.errors == 0 { name = "Perfect orbit" }
    return Option.Some(gameResult(name, text(3 + s.errors) + " shots   /   3 eclipses", max(0, s.score - s.errors * 100), "pts", 0))
}

const title = perspective(point3(-1.92m, 0.73m, 1.56m), position(-2.11m, 0.65m), 36deg).rolled(-8deg)
const opening = setup(0, bearing(0), 0, 0, false)
game Aphelion {
    initial = opening
    step = shoot
    draw = draw
    hud = standings
    result = rank
    presentation = titleScreen("Aphelion", "Two planets   /   Three eclipses", gold,
        stage(bodies(opening.pair), title), "Play", "Strike")
        .withTapButtons([
            tapButton("− 0.5°", 0.1, 0, "#9adfdd"), tapButton("Strike", 0.5, 0, gold),
            tapButton("+ 0.5°", 0.9, 0, "#9adfdd")
        ])
    tickRate = 24
    saveVersion = 1
    instructions = "Hit the amber ball directly, then after one rail and finally two. Drag to aim or turn with ← and →. Hold ↑ to fine-tune. Tap Strike or press Space. Each miss costs 100 points."
}
export Aphelion to "play/aphelion.html"

// Eclipse · fit the three successful shots to a fixed score. Players
// can miss, line up for as long as they like, or choose other rails.
input performance = takeFile("takes/orbit.take")
record Beat(at: Time, pin: Point3, side: String)
record Passage(launch: Time, hit: Beat, banks: List<Beat>)

fn pathOf(index: Int) -> Passage {
    let matchPoint = performance.events<Touch>().where(e => e.rack == index && e.won).exactlyOne()
    let attempts = performance.events<Release>().where(e => e.rack == index)
    let cue = attempts.occurrence(attempts.length() - 1)
    let at = cue.timeAt(0)
    var banks: List<Beat> = []
    for bank in performance.events<Bank>().where(e => e.rack == index && e.time > at) {
        banks = banks.append(Beat(bank.timeAt(bank.fraction), position(bank.x, bank.z), bank.rail))
    }
    let meet = position(matchPoint.x, matchPoint.z)
    return Passage(at, Beat(matchPoint.timeAt(matchPoint.fraction), meet, "sun"), banks)
}
fn rebound(p: Passage, i: Int) -> Beat {
    match p.banks.at(i) {
        Some(b) { return b }
        None { return p.hit }
    }
}

fn glass(a: Clip, iris: Length) -> Clip {
    return a.withLens(iris, samples = 8, blades = 7, sampling = "joint")
        .withShadowMaps(2048, 2).withBloom(0.184, 1.24).graded(0.823, "aces")
}
fn lens(eye: Point3, aim: Point3, size: Angle, roll: Angle) -> View3D {
    return perspective(eye, aim, size).rolled(roll)
}
fn travel(shot: Clip, a: View3D, b: View3D) -> Clip {
    return shot.withViews([viewKey(0s, a), viewKey(shot.duration(), b, "linear")])
}
fn action(first: Time, last: Time, duration: Time) -> Clip {
    return performance.window(first, last).interpolated(0.35m).fitDuration(duration)
}

// Bring out the diamond under the strip light before the break.
// A still setup gives even a first-tick strike a full prelude.
fn prelude() -> Clip {
    let mark = start(0)
    let a = lens(point3(-2.13m, 0.372m, 1.284m), mark, 27deg, -13deg)
    let b = lens(point3(-1.752m, 0.429m, 1.56m), mark, 33deg, -6deg)
    let table = sceneShot(stage(bodies(opening.pair), a), 1250ms)
    return glass(travel(table, a, b), 0.013m)
        .withPanelTrack([
            panelKey(0s, point3(-2.97m, 1.53m, 0.52m), mark, 0.113m, 1.76m, "#c9ebff", 3.81, -21deg),
            panelKey(1250ms, point3(-0.57m, 1.12m, 1.14m), mark, 0.191m, 1.76m, "#fff1df", 4.31, -21deg)
        ]).withShutter(148deg)
}

// The local offset travels with the Moon. The camera stays level even
// when the stripe turns through several revolutions per second.
fn chase(leg: Clip, from: Point3, to: Point3, tilt: Angle) -> Clip {
    let a = lens(from, home, 36deg, tilt)
    let b = lens(to, home, 32deg, tilt * 0.25)
    return glass(travel(leg, a, b).travelingWith("moon"), 0.011m)
        .focusedOn("moon").withShutterTrack([
            shutterKey(0s, 54deg), shutterKey(leg.duration() * 0.46, 142deg),
            shutterKey(leg.duration(), 41deg)
        ])
}

// Look across the line joining the centers. Rotating the eye with the
// normal keeps both balls visible on a glancing hit as well as a full one.
fn conjunction(index: Int, hit: Beat, before: Time, after: Time, side: Float) -> Clip {
    let aim = hit.pin
    let n = target(index).subtract(aim).scale(1m / r)
    let tangent = point3(n.z, 0m, -n.x).scale(side)
    let a = aim.add(tangent.scale(1.076)).add(point3(0m, 0.452m, 0m)).subtract(n.scale(0.12))
    let b = aim.add(tangent.scale(1.223)).add(point3(0m, 0.313m, 0m)).add(n.scale(0.21))
    let openingAim = aim.subtract(n.scale(0.102))
    let endingAim = aim.add(n.scale(0.136))
    let close = action(hit.at - before, hit.at + after, 1s)
    let result = glass(travel(close, lens(a, openingAim, 32deg, -5deg * side),
        lens(b, endingAim, 30deg, 3deg * side)), 0.017m)
        .withShutterTrack([shutterKey(0s, 138deg), shutterKey(500ms, 36deg), shutterKey(1s, 120deg)])
    return result.audioGain(1, fadeOut = 24ms)
}

const cushion = 35ms
fn glint(bank: Beat, width: Time, side: Float) -> Clip {
    var inward = point3(0m, 0m, 1m)
    if bank.side == "west" { inward = point3(1m, 0m, 0m) }
    if bank.side == "east" { inward = point3(-1m, 0m, 0m) }
    if bank.side == "south" { inward = point3(0m, 0m, -1m) }
    let tangent = point3(inward.z, 0m, -inward.x).scale(side)
    let p = bank.pin.add(inward.scale(r / 1m))
    let a = p.add(inward.scale(0.625)).add(tangent.scale(0.72)).add(point3(0m, 0.561m, 0m))
    let b = p.add(inward.scale(0.526)).add(tangent.scale(0.53)).add(point3(0m, 0.645m, 0m))
    let close = action(bank.at - cushion, bank.at + cushion, width)
    return glass(travel(close, lens(a, p, 36deg, -11deg * side), lens(b, p, 39deg, -2deg * side)), 0.012m)
        .focusedOn("moon").withShutter(78deg)
}

fn chart(leg: Clip, turn: Angle) -> Clip {
    let a = lens(point3(-0.186m, 7.12m, 1.508m), point3(0m, 0m, 0.091m), 41deg, turn)
    let b = lens(point3(0.317m, 6.38m, 1.24m), point3(0m, 0m, 0.12m), 44deg, turn * 0.6)
    return travel(leg, a, b).withShutter(86deg)
}

fn picture() -> Clip {
    let first = pathOf(1)
    let second = pathOf(2)
    let last = pathOf(3)
    let one = rebound(second, 0)
    let two = rebound(last, 0)
    let three = rebound(last, 1)
    let edge = 50ms
    let breakaway = chase(action(first.launch, first.hit.at - edge, 1s),
        point3(-1.147m, 0.44m, 1.058m), point3(-0.471m, 0.379m, 0.947m), 4deg)
    let reflection = chart(action(second.launch, one.at - cushion, 750ms), 7deg)
    let descent = chase(action(one.at + cushion, second.hit.at - edge, 750ms),
        point3(-0.091m, 1.542m, 0.812m), point3(0.41m, 0.55m, 1.036m), -9deg)
    let cross = chart(action(last.launch, two.at - cushion, 750ms), -7deg)
    let climb = chase(action(two.at + cushion, three.at - cushion, 750ms),
        point3(-1.38m, 0.51m, -0.287m), point3(-0.95m, 0.304m, -0.024m), 12deg)
    let chaseSun = chase(action(three.at + cushion, last.hit.at - edge, 750ms),
        point3(-0.25m, 2.212m, -0.86m), point3(-0.764m, 1.37m, -1.649m), 6deg)
    let ending = action(last.hit.at + edge, last.hit.at + 850ms, 1500ms)
    let a = lens(point3(1.327m, 1.179m, 1.182m), position(2m, 0.48m), 42deg, 6deg)
    let b = lens(point3(1.084m, 2.671m, 2.248m), position(2.149m, 0.737m), 43deg, 3deg)
    let c = lens(point3(0.617m, 5.18m, 3.298m), position(1.312m, 0.432m), 44deg, -2deg)
    let d = lens(point3(0.323m, 6.872m, 3.928m), point3(0m, 0m, 0.317m), 39deg, -4deg)
    let pull = ending.withViews([
        viewKey(0s, a), viewKey(490ms, b, "linear"), viewKey(936ms, c, "linear"), viewKey(1500ms, d, "linear")
    ], "curved")
    let dusk = glass(pull, 0.021m).withShutter(128deg).audioGain(1, fadeIn = 24ms)
    return compose([
        prelude().shot("pearl"), breakaway.shot("breakaway"),
        conjunction(0, first.hit, edge, edge, -1).shot("meet"),
        reflection.shot("meridian"), glint(one, 1s, 1).shot("return"), descent.shot("fall"),
        conjunction(1, second.hit, edge, edge, -1).shot("sundog"),
        cross.shot("cross"), glint(two, 750ms, -1).shot("south"), climb.shot("climb"),
        glint(three, 750ms, 1).shot("north"), chaseSun.shot("approach"),
        conjunction(2, last.hit, edge, edge, 1).shot("eclipse"), dusk.shot("dusk")
    ]).withAudioBus(audioBus("ivory", 0.377))
}

// The room rings at the three points of contact. The felt piano and
// low strings play through the cuts. The fast crack over each slowed
// strike restores the short attack heard at the table.
fn hammer(pitch: String) -> Sound {
    return resonate(pitch, 1560ms, [
        overtone(1, 0.95, 394ms), overtone(1.003, 0.55, 259ms),
        overtone(1.997, 0.31, 212ms), overtone(3.014, 0.27, 109ms),
        overtone(4.048, 0.27, 56ms), overtone(5.096, 0.13, 44ms),
        overtone(7.17, 0.17, 20ms), overtone(10.425, 0.063, 12ms)
    ], attack = 4ms, release = 646ms)
}
fn swell(pitch: String) -> Sound {
    return resonate(pitch, 2390ms, [
        overtone(1, 0.95, 3200ms), overtone(0.994, 0.61, 2810ms),
        overtone(2.004, 0.62, 1870ms), overtone(2.993, 0.39, 1630ms),
        overtone(3.019, 0.13, 1137ms), overtone(4.013, 0.23, 861ms),
        overtone(5.02, 0.195, 641ms), overtone(6.015, 0.084, 509ms),
        overtone(8.038, 0.129, 350ms)
    ], attack = 327ms, release = 970ms)
}

record Change(at: Time, bass: String, middle: String, top: String)
fn harmony(p: Clip) -> Clip {
    let strings = audioBus("strings")
    let felt = audioBus("piano")
    var tape = p
    for bar in [
        Change(0s, "E2", "B2", "G3"),
        Change(1220ms, "C2", "G2", "B3"),
        Change(2520ms, "G2", "D3", "B3"),
        Change(4260ms, "B1", "F#3", "D4"),
        Change(5960ms, "E2", "B2", "G3"),
        Change(7620ms, "C2", "G2", "E4"),
        Change(9140ms, "D2", "A2", "C4"),
        Change(10430ms, "G1", "D3", "B3")
    ] {
        tape = tape.score(swell(bar.bass), bar.at, 0.224, -0.077, strings)
            .score(swell(bar.middle), bar.at + 55ms, 0.148, 0.497, strings)
            .score(swell(bar.top), bar.at + 133ms, 0.086, -0.539, strings)
    }
    for chord in [
        Change(111ms, "B3", "E4", "F#4"), Change(1250ms, "C3", "G3", "D4"),
        Change(2750ms, "G3", "B3", "D4"), Change(4500ms, "B2", "D4", "A4"),
        Change(6250ms, "E3", "B3", "G4"), Change(7875ms, "C3", "B3", "E4"),
        Change(9375ms, "D3", "A3", "F#4"), Change(11s, "G2", "D4", "B4")
    ] {
        tape = tape.score(hammer(chord.bass), chord.at, 0.34, -0.124, felt)
            .score(hammer(chord.middle), chord.at + 81ms, 0.177, -0.33, felt)
            .score(hammer(chord.top), chord.at + 205ms, 0.15, 0.39, felt)
    }
    return tape
}

record Accent(at: Time, key: String, gain: Float)
fn melody(p: Clip) -> Clip {
    let bright = audioBus("glass")
    let room = audioBus("room")
    var tape = p
    for noteAt in [
        Accent(734ms, "B4", 0.139), Accent(995ms, "A4", 0.095),
        Accent(1750ms, "G4", 0.124), Accent(2125ms, "E4", 0.146),
        Accent(2750ms, "D5", 0.173), Accent(3250ms, "B4", 0.183),
        Accent(3875ms, "A4", 0.117), Accent(4125ms, "G4", 0.141),
        Accent(5075ms, "F#4", 0.17), Accent(5750ms, "A4", 0.119),
        Accent(6250ms, "E5", 0.19), Accent(6750ms, "D5", 0.176),
        Accent(7375ms, "B4", 0.101), Accent(7875ms, "G4", 0.148),
        Accent(8250ms, "B4", 0.11), Accent(8750ms, "D5", 0.124),
        Accent(9375ms, "A4", 0.121), Accent(9750ms, "F#4", 0.132),
        Accent(10125ms, "A4", 0.11), Accent(10500ms, "D5", 0.141),
        Accent(11s, "B4", 0.198), Accent(11375ms, "G5", 0.151)
    ] {
        let voice = chime(noteAt.key)
        tape = tape.score(voice, noteAt.at, noteAt.gain, 0.081, bright)
            .score(voice, noteAt.at + 51ms, noteAt.gain * 0.223, -0.672, room)
            .score(voice, noteAt.at + 297ms, noteAt.gain * 0.136, 0.617, room)
    }
    return tape
}

fn strikes(p: Clip) -> Clip {
    let wood = audioBus("wood")
    let room = audioBus("room")
    let nap = audioBus("felt")
    var tape = p
    let drift = noiseBand(395, 875ms, 118, q = 0.85, seed = 27, attack = 69ms, release = 321ms)
    let hiss = noiseBand(2680, 549ms, 1307, q = 0.56, seed = 1337, attack = 14ms, release = 419ms)
    // Give the two wide break shots a stronger attack and more table noise.
    for at in [1250ms, 3250ms, 6750ms] {
        var gain = 2.0
        if at == 1250ms { gain = 1.0 }
        tape = tape.score(Knock, at, 0.182 * gain, -0.1, wood).score(tone(106, 104ms, 52), at, 0.091 * gain, 0, wood)
            .scoreAt(drift, "moon", 11m, at + 7ms, 0.066 * gain, nap)
            .scoreAt(hiss, "moon", 11m, at, 0.056 * gain, nap)
    }
    for at in [4500ms, 7875ms, 9375ms] {
        tape = tape.scoreAt(Knock, "moon", 12m, at, 0.415, wood)
            .scoreAt(drift, "moon", 9m, at + 87ms, 0.074, nap)
            .score(Knock, at + 54ms, 0.093, -0.44, room)
    }
    tape = tape.scoreAt(drift, "sun", 9m, 11500ms, 0.088, nap)
    for at in [2750ms, 6250ms, 11s] {
        tape = tape.score(Click, at, 0.517, 0, wood)
            .score(Click, at + 34ms, 0.141, -0.71, room)
            .score(Click, at + 75ms, 0.082, 0.527, room)
    }
    return tape
}

video Eclipse {
    sequence [strikes(melody(harmony(picture()))).audioGain(1, fadeOut = 470ms)]
}
export Eclipse to "film/eclipse.mp4" at 24fps
