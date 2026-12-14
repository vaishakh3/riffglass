use "village.rg"
use "tower.rg"
use "harbour.rg"
use "bells.rg"
export Bell to "models/bronze.glb"
export Tongue to "models/clapper.glb"

fn size(i: Int) -> Float {
    return 1.087 - i * 0.052
}
fn pivot(i: Int) -> Point3 {
    return point3((i - 2) * 1.724m, 3.534m - i * 0.042m, 0m)
}
fn instrument(i: Int, swing: Angle, tongue: Angle) -> List<Node3D> {
    let n = text(i + 1)
    let at = pivot(i)
    let scale = size(i)
    return [
        object3d("crown" + n, Hanger, at, scale = scale),
        object3d("bell" + n, Bell, at, scale = scale, yaw = (2 - i) * 8deg, roll = swing),
        object3d("seal" + n, sign(i), point3(0m, 0m, 0m), parent = "bell" + n),
        object3d("tongue" + n, Tongue, point3(0m, -0.535m, 0m), parent = "bell" + n, roll = tongue)
    ]
}
const origin = point3(0m, 2.493m, 0m)
const front = perspective(point3(0m, 1.992m, 9m), origin, 31deg)
// Each bar is a call from the harbor. Answer at your own pace. Staying
// on the half-second beat adds a rhythm bonus. Silence never costs a note.
fn phrase(bar: Int) -> List<Int> {
    if bar == 0 { return [0, 2, 4] }
    if bar == 1 { return [3, 1, 2, 0] }
    return [0, 1, 3, 4, 2]
}
fn pitch(line: List<Int>, i: Int) -> Int {
    match line.at(i) {
        Some(key) { return key }
        None { return -1 }
    }
}

record Chime(key: Int, start: Int, side: Int)
record Score(tick: Int = 0, bar: Int = 0, call: Int = 24, answer: Int = 0,
    points: Int = 0, slip: Int = -30, replay: Int = 0, prior: Int = -30, misses: Int = 0,
    cursor: Int = 2, keys: Bool = false, horizontal: Int = 0, up: Bool = false,
    held: Bool = false, voices: List<Chime> = [], stop: Int = -1)
event Strike(bar: Int, key: Int, source: String, correct: Bool)
event Answered(bar: Int, points: Int)
event Finished(points: Int)

fn swing(s: Score, i: Int) -> List<Node3D> {
    for voice in s.voices {
        if voice.key == i {
            let d = s.tick - voice.start
            let ring = 1 - easeOut(d / 52)
            let phase = d * 1deg * (1 + i * 0.027)
            let shell = 3.86deg * voice.side * sin(phase * 10.41) * ring
            // Mesh contact at the sound bow. Leave a submillimeter
            // clearance so the clapper never passes through the bronze.
            let clapper = 19.773deg * voice.side * cos(phase * 8.26) * ring
            return instrument(i, shell, clapper)
        }
    }
    return instrument(i, 0deg, 0deg)
}
fn bells(s: Score) -> List<Node3D> {
    return swing(s, 0).concat(swing(s, 1)).concat(swing(s, 2)).concat(swing(s, 3)).concat(swing(s, 4))
}

fn select(s: Score, x: Float, y: Float) -> Int {
    let hit = scene3d(bells(s), front).pick(x, y)
    match hit {
        Some(h) {
            for i in range(5) {
                let n = text(i + 1)
                if h.id == "bell" + n || h.id == "seal" + n ||
                    h.id == "crown" + n || h.id == "tongue" + n { return i }
            }
        }
        None {
            // Pad the narrow crowns for fingertips. Never steal a surface hit.
            for i in range(5) {
                let p = front.project(pivot(i).add(point3(0m, -0.977m, 0m)))
                if abs(x - p.x) < 0.068 && abs(y - p.y) < 0.165 { return i }
            }
        }
    }
    return -1
}

// A low hum, the prime, a minor third, a fifth, the nominal and
// short-lived higher partials. The two near primes beat against one another.
fn cast(note: String) -> Sound {
    return resonate(note, 1780ms, [
        overtone(0.501, 0.47, 382ms), overtone(1, 0.92, 352ms), overtone(1.005, 0.128, 261ms),
        overtone(1.198, 0.148, 157ms), overtone(1.501, 0.097, 196ms), overtone(1.998, 0.348, 223ms),
        overtone(2.702, 0.146, 153ms), overtone(3.012, 0.117, 120ms), overtone(4.118, 0.098, 84ms),
        overtone(5.31, 0.068, 46ms), overtone(7.082, 0.045, 18ms)
    ], attack = 2ms, release = 531ms)
}
sound Sun = cast("D4")
sound Kite = cast("E4")
sound Moon = cast("F#4")
sound Rose = cast("A4")
sound Star = cast("B4")
sound Swash = noiseBand(624, 4871ms, 461, q = 0.58, seed = 175, attack = 1306ms, release = 2178ms)
sound Spray = noiseBand(2136, 3271ms, 256, q = 0.63, seed = 847, attack = 884ms, release = 2122ms)
fn sea(s: Score) -> List<MusicLayer> {
    var surf = 1.0
    if s.stop >= 0 {
        let fade = clamp((s.tick - s.stop - 32) / 38, 0, 1)
        surf = 1 - fade * fade * (3 - 2 * fade)
    }
    return [musicLayer(Swash, (0.231 + 0.038 * sin(s.tick * 1.91deg)) * surf), musicLayer(Spray, 0.11 * surf)]
}

const beat = 12
system answer(s: Score, input: WorldInput) -> Score {
    let tick = s.tick + 1
    let line = phrase(s.bar)
    let ready = s.call + line.length() * beat
    var bar = s.bar
    var call = s.call
    var next = s.answer
    var points = s.points
    var slip = s.slip
    var replay = s.replay
    var prior = s.prior
    var misses = s.misses
    var cursor = s.cursor
    var keys = s.keys
    var stop = s.stop
    var step = 0
    if input.axisX < -0.48 { step = -1 }
    if input.axisX > 0.48 { step = 1 }
    let up = input.axisY > 0.48
    let press = input.action && !s.held
    if step != 0 && step != s.horizontal {
        keys = true
        cursor = (cursor + step + 5) % 5
    }
    if press { keys = true }
    if input.pointerPressed { keys = false }
    var key = -1
    var source = "call"
    var correct = true
    if stop >= 0 {
        source = "coda"
        for j in range(5) {
            if tick - stop == 12 + j * 4 { key = 4 - j }
        }
    } else {
        if tick < ready {
            for j in range(line.length()) {
                if tick == call + j * beat { key = pitch(line, j) }
            }
        } else {
            source = "echo"
            let again = input.pointerPressed && input.pointerY < 0.172 &&
                input.pointerX >= 0.306 && input.pointerX <= 0.694
            if (up && !s.up) || again {
                // A reminder repeats the whole call and keeps the solved prefix.
                call = tick + 12
                replay = replay + 1
            } else {
                if press { key = cursor }
                if input.pointerPressed { key = select(s, input.pointerX, input.pointerY) }
                if key >= 0 {
                    cursor = key
                    correct = key == pitch(line, next)
                    if correct {
                        points = points + 80
                        if next == 0 || abs(tick - prior - beat) <= 2 { points = points + 20 }
                        next = next + 1
                        prior = tick
                    } else {
                        slip = tick
                        misses = misses + 1
                    }
                }
            }
        }
    }

    var voices = s.voices.filter(v => tick - v.start < 52 && v.key != key)
    if key >= 0 {
        emit Strike(bar + 1, key + 1, source, correct)
        var side = 1
        if key % 2 == 1 { side = -1 }
        if source == "echo" { side = 0 - side }
        voices = voices.append(Chime(key, tick, side))
        var gain = 0.88
        if !correct { gain = 0.44 }
        if source == "coda" { gain = 0.54 }
        if key == 0 { playSoundAt(Sun, pivot(key), 37m, gain) }
        if key == 1 { playSoundAt(Kite, pivot(key), 37m, gain) }
        if key == 2 { playSoundAt(Moon, pivot(key), 37m, gain) }
        if key == 3 { playSoundAt(Rose, pivot(key), 37m, gain) }
        if key == 4 { playSoundAt(Star, pivot(key), 37m, gain) }
        if source == "echo" && next == line.length() {
            var total = points - misses * 20
            if total < 0 { total = 0 }
            emit Answered(bar + 1, total)
            if bar == 2 {
                stop = tick
                emit Finished(total)
            } else {
                bar = bar + 1
                next = 0
                call = tick + 24
            }
        }
    }
    return Score(tick, bar, call, next, points, slip, replay, prior, misses,
        cursor, keys, step, up, input.action, voices, stop)
}

// Floating rings make each sounding note legible without audio.
input brass: Mesh = torus(0.32m, 0.015m, 36, 6).rotate(90deg, 0deg, 0deg)
    .paint("#ffca28").material(0.12, 0.33, "#ffcd3a", 2.6).castsShadow(false)
input rays: Mesh = merge(range(12).map(j =>
    box(0.019m, 0.074m, 0.025m).at(0m, 0.431m, 0m).rotate(0deg, 0deg, j * 30deg)))
    .paint("#ffd660").material(0.24, 0.376, "#ffe486", 3.562).castsShadow(false)
input mark: Mesh = cone(0.087m, 0.156m, 8).rotate(0deg, 45deg, 0deg)
    .paint("#30fff3").material(0, 1, "#38ece8", 1.62).castsShadow(false)

fn tower(nodes: List<Node3D>, view: View3D, t: Time) -> Scene3D {
    return scene3d(nodes.concat(harbour(t)).concat(chamber()).concat(coast()), view, "#86c4e3")
        .lit(point3(6m, 3m, -4m), "#ffe09a", 3.3, "#aed0ec", 0.49)
        .withGround("#572e34").withShadows(0.7).withShadowMaps(1024, 2)
        .withPanel(point3(-3m, 4m, 2m), origin, 0.66m, 4.2m, "#ffe0a7", 5.2)
        .withPanel(point3(5m, 3m, 2.4m), origin, 1m, 4m, "#fff1cd", 4)
        .withPanel(point3(0m, 2.46m, -1m), origin, 12m, 2.5m, "#fa883c", 3.7)
        .graded(0.917, "aces").withBloom(0.18, 1.25)
}

fn show(s: Score) -> Scene3D {
    var nodes = bells(s)
    for v in s.voices {
        let age = s.tick - v.start
        if age < 11 {
            let n = text(v.key + 1)
            nodes = nodes.append(object3d("flash" + n, brass, point3(0m, -0.887m, 0.47m),
                scale = 0.876 + 0.934 * easeOut(age / 11), parent = "bell" + n))
            if age < 9 {
                nodes = nodes.append(object3d("rays" + n, rays, point3(0m, -0.887m, 0.483m),
                    scale = 1.034 + 0.681 * easeOut(age / 9), parent = "bell" + n, roll = age * 1.73deg))
            }
        }
    }
    if s.keys && s.stop < 0 {
        nodes = nodes.append(object3d("choice", mark, pivot(s.cursor).add(point3(0m, -1.948m, 0m))))
    }
    var view = tower(nodes, front, 1s * (s.tick / 24))
    for v in s.voices {
        let age = s.tick - v.start
        if age < 12 {
            let focus = pivot(v.key).add(point3(0m, -1.313m, 0.826m))
            view = view.withLamp(focus, "#ffe28d", 1.92 * (1 - easeOut(age / 12)), 2.047m)
        }
    }
    return view
}

fn name(i: Int) -> String {
    if i == 0 { return "Sun" }
    if i == 1 { return "Kite" }
    if i == 2 { return "Moon" }
    if i == 3 { return "Rose" }
    return "Star"
}

fn progress(s: Score) -> List<HudItem> {
    let paper = "#fff9d9"
    let ink = "#142435"
    let mint = "#7ffff0"
    let honey = "#ffce65"
    let line = phrase(s.bar)
    let count = line.length()
    let ready = s.call + beat * count
    var word = "LISTEN"
    var help = "Remember the bells"
    var glow = honey
    var done = 0
    for j in range(count) {
        if s.tick >= s.call + j * beat { done = done + 1 }
    }
    if done > 0 { help = name(pitch(line, done - 1)) }
    if s.tick < s.call && s.tick - s.prior < 24 && s.answer == 0 {
        word = "IN TUNE"
        help = "Next melody"
        glow = mint
    }
    if s.tick >= ready {
        word = "ECHO"
        help = "Tap to replay"
        glow = mint
        done = s.answer
        if s.tick - s.slip < 16 && s.slip > s.prior {
            word = "TRY AGAIN"
            glow = "#ff9877"
        }
    }
    if s.stop >= 0 {
        word = "BRAVO"
        help = "Three melodies complete"
        glow = honey
    }
    var status = [
        hudBar(1, 0.315, 0, 0.37, 0.138, ink, ink),
        hudBar(1, 0.315, 0.138, 0.37, 0.006, glow, ink),
        hudText("MELODY   " + text(s.bar + 1) + " / 3", 0.157, 0.038, 16px, paper, "center"),
        hudText(word, 0.5, 0.015, 21px, glow, "center"),
        hudText(help, 0.5, 0.085, 15px, paper, "center"),
        hudText(text(max(0, s.points - 20 * s.misses)) + "  pts", 0.962, 0.051, 17px, paper, "right")
    ]
    for j in range(count) {
        var color = "#6f7778"
        if j < done { color = glow }
        status = status.append(hudBar(1, 0.162 - 0.019 * count + 0.038 * j, 0.098, 0.028, 0.014, color, ink))
    }
    return status
}

fn result(s: Score) -> Option<GameResult> {
    if s.stop < 0 || s.tick - s.stop < 72 { return Option.None() }
    var rank = "Bell ringer"
    if s.points - 20 * s.misses >= 1080 { rank = "Maestro" }
    if s.points == 1200 && s.replay == 0 && s.misses == 0 { rank = "Perfect echo" }
    return Option.Some(gameResult(rank, "All three melodies complete", max(0, s.points - 20 * s.misses), "pts", 0))
}

const title = tower(bells(Score()), front, 0s)
game Carillon {
    initial = Score()
    step = answer
    draw = show
    hud = progress
    music = sea
    result = result
    presentation = titleScreen("Carillon", "Five bells   /   Three melodies", "#ffb449", title, "Listen", "Ring")
        .withTapButtons([
            tapButton("Sun", 0.116, 0.485, "#ff874f"), tapButton("Kite", 0.305, 0.485, "#68dcfa"),
            tapButton("Moon", 0.5, 0.485, "#b09bff"), tapButton("Rose", 0.694, 0.485, "#ff8098"),
            tapButton("Star", 0.883, 0.485, "#6ce0b2")
        ])
    tickRate = 24
    saveVersion = 1
    instructions = "Play each melody back in order. Tap the bells, press 1–5 or choose with the arrows and press Ring. Match the beat for extra points. Tap Echo or press Up to listen again."
}
export Carillon to "play/carillon.html"

// Afterglow. A single performance runs continuously through every cut.
input performance = takeFile("takes/bells.take")

fn lens(x: Length, y: Length, z: Length, target: Point3, angle: Angle, roll: Angle = 0deg) -> View3D {
    return perspective(point3(x, y, z), target, angle).rolled(roll)
}

fn crestOf(i: Int) -> Point3 {
    let yaw = (2 - i) * 8deg
    let depth = size(i) * 0.437m
    return pivot(i).add(point3(sin(yaw) * depth, -0.887m * size(i), cos(yaw) * depth))
}

fn angleOf(start: Time, end: Time, a: View3D, b: View3D, iris: Length) -> Clip {
    var source = performance.window(start, end).interpolated()
        .withoutObjects(["flash1", "flash2", "flash3", "flash4", "flash5",
            "rays1", "rays2", "rays3", "rays4", "rays5"])
        .withShadowMaps(2048, 2)
        .withViews([viewKey(0s, a), viewKey(end - start, b, "linear")])
        .withBloom(0.197, 1.21).graded(0.967, "aces")
    if performance.hasObject("choice") { source = source.withoutObjects(["choice"]) }
    if iris > 0m {
        return source.withLens(iris, samples = 8, blades = 7, sampling = "joint")
    }
    return source
}

fn picture() -> Clip {
    let one = performance.events<Answered>().occurrence(0).time
    let two = performance.events<Answered>().occurrence(1).time
    let last = performance.events<Finished>().exactlyOne().time
    let sun = angleOf(0s, 1250ms,
        lens(-2.682m, 2.356m, 1.461m, crestOf(0), 26deg, -9deg),
        lens(-3.281m, 2.676m, 2.046m, crestOf(0), 33deg, 2deg), 0.026m)
        .withPanelTrack([
            panelKey(0s, point3(-4.21m, 2.335m, 1.69m), crestOf(0), 0.24m, 2.32m, "#ffd778", 3.94, -8deg),
            panelKey(1250ms, point3(-2.21m, 3.08m, 1.487m), crestOf(0), 0.39m, 2.42m, "#fff1c8", 3.2, 10deg)
        ])
    let port = angleOf(1250ms, one - 1250ms,
        lens(0.29m, 2.157m, 5.74m, point3(1.163m, 2.521m, 0.21m), 35deg),
        lens(1.58m, 1.928m, 5.168m, point3(1.649m, 2.48m, 0.23m), 32deg), 0.032m)
    let tongues = angleOf(one - 1250ms, one - 250ms,
        lens(-2.922m, 0.778m, 2.661m, point3(-3.043m, 1.968m, 0m), 42deg, 4deg),
        lens(-1.065m, 0.486m, 2.731m, point3(-0.949m, 2.085m, 0m), 40deg), 0.024m)
    let star = angleOf(one - 250ms, one + 750ms,
        lens(2.504m, 2.664m, 2.181m, crestOf(4), 33deg),
        lens(3.213m, 2.03m, 1.74m, crestOf(4), 34deg, 4deg), 0.029m)
    let village = angleOf(one + 750ms, two - 1750ms,
        lens(-0.619m, 2.684m, 6.865m, point3(-0.503m, 2.391m, 0m), 32deg),
        lens(-2.35m, 2.182m, 6.279m, point3(-1.193m, 2.318m, 0m), 30deg), 0.034m)
    let rose = angleOf(two - 1750ms, two - 1250ms,
        lens(2.028m, 2.219m, 1.748m, crestOf(3), 31deg, -5deg),
        lens(1.461m, 2.562m, 1.684m, crestOf(3), 33deg), 0.031m)
    let spires = angleOf(two - 1250ms, two + 750ms,
        lens(-0.369m, 2.909m, 4.447m, point3(-1.043m, 2.379m, 0m), 33deg),
        lens(-1.785m, 2.257m, 4.106m, point3(-2.281m, 2.33m, 0m), 35deg), 0.03m)
    let chorus = angleOf(two + 750ms, last - 2250ms,
        lens(-0.469m, 1.499m, 9.368m, point3(0m, 2.396m, 0m), 31deg),
        lens(0.537m, 2.433m, 7.96m, point3(0m, 2.365m, 0m), 34deg), 0m)
    let bronze = angleOf(last - 2250ms, last - 1250ms,
        lens(-3.434m, 0.824m, 2.39m, point3(-3.046m, 2.136m, 0m), 35deg),
        lens(-2.563m, 0.849m, 2.418m, point3(-2.287m, 2.151m, 0m), 36deg), 0.022m)
    let evening = angleOf(last - 1250ms, last - 250ms,
        lens(1.684m, 2.249m, 3.317m, point3(2.227m, 2.473m, 0m), 35deg),
        lens(2.271m, 2.058m, 3.271m, point3(2.527m, 2.473m, 0m), 34deg), 0.029m)
    let moon = angleOf(last - 250ms, last + 375ms,
        lens(-0.635m, 2.704m, 1.551m, crestOf(2), 32deg),
        lens(-0.116m, 2.294m, 1.475m, crestOf(2), 28deg), 0.029m)
    let harbour = angleOf(last + 375ms, last + 3s,
        lens(0.103m, 2.603m, 7.419m, point3(0m, 2.413m, 0m), 36deg),
        lens(0m, 1.952m, 9.84m, point3(0m, 2.35m, 0m), 31deg), 0m)
    return compose([
        sun.shot("sun"), port.shot("port"), tongues.shot("tongues"), star.shot("star"),
        village.shot("village"), rose.shot("rose"), spires.shot("spires"), chorus.shot("chorus"),
        bronze.shot("bronze"), evening.shot("evening"), moon.shot("moon"), harbour.shot("harbour")
    ]).withAudioBus(audioBus("tower"))
}

// The tower keeps its own bus and the original 48 kHz clock. The bowed
// strings change harmony after each answer. The mandola waits for each
// correct touch, even when the player hesitates or asks for a reminder.
fn viol(note: String) -> Sound {
    return resonate(note, 2830ms, [
        overtone(1, 0.88, 3460ms), overtone(1.0064, 0.476, 4s),
        overtone(2.002, 0.51, 2290ms), overtone(3.004, 0.311, 1343ms),
        overtone(4.011, 0.11, 1030ms), overtone(6.01, 0.087, 780ms),
        overtone(7.006, 0.038, 810ms)
    ], attack = 415ms, release = 1280ms)
}

fn pluck(note: String) -> Sound {
    return resonate(note, 1170ms, [
        overtone(1, 1, 218ms), overtone(0.9964, 0.73, 167ms),
        overtone(2, 0.51, 149ms), overtone(3.009, 0.31, 83ms),
        overtone(4.004, 0.165, 71ms), overtone(5.056, 0.183, 35ms),
        overtone(7.11, 0.053, 31ms)
    ], attack = 6ms, release = 530ms)
}

fn mandola(key: Int) -> String {
    if key == 1 { return "D3" }
    if key == 2 { return "E3" }
    if key == 3 { return "F#3" }
    if key == 4 { return "A3" }
    return "B3"
}

record Chord(at: Time, low: String, fifth: String, high: String)
fn accompaniment(cut: Clip) -> Clip {
    let one = performance.events<Answered>().occurrence(0).time
    let two = performance.events<Answered>().occurrence(1).time
    let last = performance.events<Finished>().exactlyOne().time
    let strings = audioBus("strings")
    let wood = audioBus("mandola")
    let changes = [
        Chord(0s, "D2", "A2", "F#3"), Chord(one - 2s, "B1", "F#2", "A3"),
        Chord(one, "A1", "E3", "B3"), Chord(one + 2s, "G1", "D3", "B3"),
        Chord(two - 1s, "A1", "E3", "A3"), Chord(two + 1s, "G1", "D3", "F#3"),
        Chord(two + 3s, "B1", "F#2", "D3"), Chord(last - 1s, "A1", "E3", "A3"),
        Chord(last, "D2", "A2", "F#3")
    ]
    var mix = cut
    for chord in changes {
        mix = mix.score(viol(chord.low), chord.at, 0.213, -0.088, strings)
            .score(viol(chord.fifth), chord.at + 86ms, 0.126, -0.576, strings)
            .score(viol(chord.high), chord.at + 163ms, 0.081, 0.536, strings)
    }
    for hit in performance.events<Strike>().where(e => e.source == "echo" && e.correct) {
        let place = (hit.key - 3) * 0.282
        let voice = pluck(mandola(hit.key))
        mix = mix.score(voice, hit.time + 12ms, 0.217, place, wood)
            .score(voice, hit.time + 256ms, 0.073, -place, wood)
    }
    for chord in [Chord(375ms, "A3", "D4", "F#4"),
        Chord(one + 237ms, "B3", "E4", "A4"), Chord(two + 237ms, "F#3", "B3", "D4"),
        Chord(last + 1067ms, "D3", "A3", "D4")] {
        mix = mix.score(pluck(chord.low), chord.at, 0.148, -0.38, wood)
            .score(pluck(chord.fifth), chord.at + 136ms, 0.127, 0.16, wood)
            .score(pluck(chord.high), chord.at + 261ms, 0.106, 0.41, wood)
    }
    return mix
}

video Afterglow {
    sequence [accompaniment(picture())]
}
export Afterglow to "film/afterglow.mp4" at 24fps
