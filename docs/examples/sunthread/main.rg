use "district.rg"
use "nettle.rg"

// One elevated route. Forward is -Z. Speed and lateral velocity use metres per second.
const Arrow = Nettle()
export Arrow to "models/nettle.glb"
const rails = collisionWorld([
    boxCollider("port", point3(-10.79m, 1.25m, -122m), point3(0.27m, 2m, 160m)),
    boxCollider("starboard", point3(10.79m, 1.25m, -122m), point3(0.27m, 2m, 160m))
])
const hull = point3(2.11m, 0.69m, 2.32m)
const clearance = 2.01

record Flight(
    age: Int = 0, run: Float = 0, x: Float = 0, bank: Float = 0, speed: Float = 18,
    cells: Int = 26, firing: Bool = false, gates: Int = 0, hits: Int = 0, perfect: Int = 0,
    strikes: Int = 0, contact: Bool = false, flash: Int = -24, grade: Int = 0, elapsed: Float = 0
)
event Thread(number: Int, offset: Float, grade: Int, fraction: Float)
event Scrape(distance: Float)
event Return(seconds: Float, clean: Int, fraction: Float)

sound Spark = noiseBand(3140, 360ms, 210, q = 1.36, seed = 82, release = 347ms)
sound Rush = noiseBand(251, 454ms, 2650, q = 0.76, seed = 94, attack = 78ms, release = 341ms)
sound Drive = tone(86, 471ms, 283)
sound Low = tone(179, 217ms, 54)
sound Key = tune(144, [note("G4", 0.25), note("D5", 0.5)], "sine")
sound Threaded = tune(144, [note("G4", 0.25), note("D5", 0.25), note("B5", 0.5)], "sine")
sound Home = tune(144, [
    note("E4", 0.25), note("B4", 0.25), note("D5", 0.5), note("G5", 0.75), note("B5", 0.75)
], "sine")

fn clock(s: Flight) -> Float {
    return s.elapsed + (s.gates - s.hits) * 1.5 + s.strikes * 0.75
}
system fly(s: Flight, input: WorldInput) -> Flight {
    let tick = s.age + 1
    if s.gates == 6 {
        let speed = s.speed * 0.924
        return Flight(tick, s.run + speed / 24, s.x, s.bank * 0.81, speed, s.cells,
            false, s.gates, s.hits, s.perfect, s.strikes, false, s.flash, s.grade, s.elapsed)
    }
    var side = 0.0
    if input.left { side = side - 1 }
    if input.right { side = side + 1 }
    var target = 20.0
    if input.up { target = 24.5 }
    if input.down { target = 13.0 }
    let fire = input.action && !input.down && s.cells > 0
    var cells = s.cells
    if fire {
        target = 34.0
        cells = cells - 1
        if !s.firing { playSound(Rush, 0.38) playSound(Drive, 0.24) }
    }

    let drift = lerp(s.bank, side * 11.4, 0.225)
    let forward = lerp(s.speed, target, 0.169)
    let start = point3(s.x * 1m, 1.25m, s.run * -1m)
    let slide = rails.moveBox(start, hull, point3(drift / 24 * 1m, 0m, forward / 24 * -1m))
    let x = slide.at.x / 1m
    let run = slide.at.z / -1m
    var bank = drift
    var speed = forward
    var strikes = s.strikes
    var flash = s.flash
    var grade = s.grade
    let touching = slide.blockedX || (s.contact && abs(x) >= 8.41)
    if slide.blockedX {
        bank = 0
        if !s.contact {
            strikes = strikes + 1
            speed = forward * 0.58
            flash = tick
            grade = -1
            playSound(Spark, 0.65, x / 10)
            emit Scrape(run)
        }
    }

    var gates = s.gates
    var hits = s.hits
    var perfect = s.perfect
    var elapsed = tick / 24
    if run >= plane(gates) {
        // Resolve at the curtain, before a rail contact later in this tick.
        let fraction = (plane(gates) - s.run) / (run - s.run)
        let crossing = clamp(s.x + roundDown(drift / 24 * 1000 + 0.5) * fraction / 1000, -8.41, 8.41)
        let offset = crossing - lane(gates)
        let pan = clamp(offset / -6, -1, 1)
        gates = gates + 1
        flash = tick
        grade = 0
        if abs(offset) <= clearance {
            hits = hits + 1
            grade = 1
            if abs(offset) <= 0.47 {
                perfect = perfect + 1
                grade = 2
                cells = cells + 10
                playSound(Threaded, 0.36, pan, fraction = fraction)
            } else {
                playSound(Key, 0.37, pan, fraction = fraction)
            }
            cells = cells + 12
            if cells > 48 { cells = 48 }
        } else {
            playSound(Low, 0.46, pan, fraction = fraction)
            speed = speed * 0.74
        }
        emit Thread(gates, offset, grade, fraction)
        if gates == 6 {
            elapsed = (s.age + fraction) / 24
            emit Return(elapsed + (6 - hits) * 1.5 + strikes * 0.75, hits, fraction)
            playSound(Home, 0.39, fraction = fraction)
        }
    }
    // At 13 m/s even a badly scraped run fits the capture budget, including the coast.
    return Flight(tick, run, x, bank, max(13, speed), cells, fire, gates, hits, perfect, strikes, touching, flash, grade, elapsed)
}

sound Wind = noiseBand(429, 3300ms, q = 0.73, seed = 50, attack = 26ms, release = 35ms)
sound Beat = tune(144, [
    note("E2", 0.5), rest(0.25), note("E2", 0.25), note("B2", 0.5), note("D3", 0.5),
    note("E2", 0.75), rest(0.25), note("B2", 0.75), rest(0.25),
    note("C2", 0.5), rest(0.25), note("C3", 0.25), note("G2", 0.5), note("B2", 0.5),
    note("A1", 0.75), rest(0.25), note("D2", 0.5), note("B1", 0.5)
])
sound Flecks = tune(144, [
    rest(0.5), note("B4", 0.25), note("D5", 0.25), note("G4", 0.75), rest(0.25),
    note("F#4", 0.5), note("A4", 0.25), note("E5", 0.5), rest(0.75),
    note("C5", 0.25), note("B4", 0.5), rest(0.25), note("G4", 0.5), note("E4", 0.5),
    rest(0.25), note("D4", 0.25), note("F#4", 0.5), note("A4", 0.5), rest(0.5)
], "sine")

fn score(s: Flight) -> List<MusicLayer> {
    if s.gates == 6 { return [] }
    return [musicLayer(Beat, 0.29), musicLayer(Flecks, 0.074 + s.hits * 0.017),
        musicLayer(Wind, 0.005 * s.speed + 0.004 * abs(s.bank))]
}

fn pursuit(s: Flight) -> View3D {
    let z = s.run * -1m
    let x = s.x * 1m
    let eye = point3(x - s.bank * 0.07m, 3.56m + s.speed * 0.006m, z + 6.77m)
    var targetX = x
    if s.gates < 6 {
        targetX = lerp(s.x, lane(s.gates), 0.136) * 1m
    } else {
        let phase = smoothstep(clamp((s.age - s.flash) / 35, 0, 1))
        return perspective(point3(x + 4.62m * sin(137deg * phase), 3.65m - phase * 0.86m, z + 6.77m * cos(137deg * phase)),
            point3(x, 1.42m, z - 4.68m * (1 - phase)), 56deg - 21deg * phase)
    }
    return perspective(eye, point3(targetX, 1.36m, z - 4.68m), 48deg + 0.268deg * s.speed)
        .rolled(s.bank * -0.36deg)
}

fn canyon(s: Flight, camera: View3D) -> Scene3D {
    let y = 1.392m + sin(13deg * s.age) * 0.053m
    let at = point3(s.x * 1m, y, s.run * -1m)
    let bank = -1.82deg * s.bank
    let yaw = -1.21deg * s.bank
    let pitch = 1.12deg + 0.61deg * sin(s.age * 16deg)
    var thrust = 3.4
    var moving = [object3d("nettle", Arrow, at, yaw = yaw, pitch = pitch, roll = bank)]
    if s.firing {
        thrust = 12.4
        moving = moving.append(object3d("exhaust", exhaust, at, yaw = yaw, pitch = pitch, roll = bank))
    }
    return scene3d(moving, camera, "#3c3159").withInstances(district)
        .lit(point3(1.7m, 6m, -5m), "#ffb786", 1.235, "#fff2ee", 0.81)
        .withSkyImage(twilightSky, 0.68, true, shownAt = 1.711)
        .withHaze("#a07391", 0.0057, "display")
        .withLamp(at.add(point3(-4m, 3.4m, 0.76m)), "#24b9ff", 31, 11m)
        .withLamp(at.add(point3(2.38m, 1.84m, 2.84m)), "#ff5326", 20, 10m)
        .withLamp(at.add(point3(0m, -0.334m, 1.64m)), "#04e5ff", thrust, 5m)
        .withBloom(0.45, 1.04).graded(0.938, "aces")
}
fn draw(s: Flight) -> Scene3D {
    return canyon(s, pursuit(s))
}

const poster = perspective(point3(-5.01m, 3.17m, -7.45m), point3(1.48m, 1.55m, -0.99m), 35deg).rolled(-5deg)
const cover = canyon(Flight(run = 0, bank = -6, firing = true), poster)

fn panel(s: Flight) -> List<HudItem> {
    let chalk = "#fff4db"
    let mint = "#63ffde"
    let amber = "#ff9852"
    let ink = "#0d1534"
    if s.gates == 6 {
        return [hudText("SUNTHREAD", 0.5, 0.07, 11px, mint, "center"),
            hudText(text(clock(s), 2) + " s", 0.5, 0.113, 24px, chalk, "center")]
    }
    let cursor = 0.5 + 0.015 * s.x
    let goal = 0.5 + 0.015 * lane(s.gates)
    var energy = amber
    if s.firing { energy = mint }
    var hud = [
        hudText("THREADS", 0.04, 0.053, 10px, chalk),
        hudText(text(s.hits) + " / 6", 0.04, 0.095, 19px, mint),
        hudText("TIME   /   S", 0.96, 0.053, 10px, chalk, "right"),
        hudText(text(clock(s), 2), 0.96, 0.095, 19px, chalk, "right"),
        hudBar(1, 0.34, 0.078, 0.32, 0.012, ink, ink),
        hudBar(1, goal - 0.03, 0.074, 0.06, 0.02, mint, ink),
        hudBar(1, goal - 0.007, 0.074, 0.014, 0.02, chalk, ink),
        hudBar(1, cursor - 0.004, 0.063, 0.008, 0.041, amber, ink),
        hudText(text(plane(s.gates) - s.run) + " m", 0.5, 0.119, 12px, chalk, "center"),
        hudText(text(s.speed * 3.6), 0.04, 0.801, 25px, chalk),
        hudText("KM / H", 0.04, 0.887, 11px, chalk),
        hudText("JET", 0.96, 0.83, 11px, energy, "right"),
        hudBar(s.cells / 48, 0.798, 0.888, 0.162, 0.017, energy, ink)
    ]
    if s.age - s.flash < 17 {
        var badge = "MISSED    +1.50 s"
        var tint = "#ff8052"
        if s.grade == -1 { badge = "RAIL    +0.75 s" }
        if s.grade == 1 { badge = "CLEAR" tint = mint }
        if s.grade == 2 { badge = "BULLSEYE" tint = chalk }
        hud = hud.append(hudText(badge, 0.5, 0.204, 14px, tint, "center"))
    }
    return hud
}
fn result(s: Flight) -> Option<GameResult> {
    if s.gates < 6 || s.age - s.flash < 36 { return Option.None() }
    var medal = "Finish"
    if clock(s) <= 15 { medal = "Bronze" }
    if clock(s) <= 11 { medal = "Silver" }
    if clock(s) <= 9 && s.hits == 6 && s.strikes == 0 { medal = "Gold" }
    let detail = text(s.hits) + " threads   /   " + text(s.perfect) + " bullseyes   /   " + text(s.strikes) + " rail hits"
    return Option.Some(gameResult(medal, detail, clock(s), "s", 2, lower = true))
}

game Sunthread {
    initial = Flight()
    step = fly
    draw = draw
    music = score
    hud = panel
    result = result
    presentation = titleScreen("Sunthread", "Meridian line   /   240 m", "#ff924b", cover, "Launch", "Jet")
    tickRate = 24
    saveVersion = 1
    instructions = "Fly through six light gates. Steer left or right, hold Up for speed and spend jet charge with Space. Hit the centre to refuel."
}
export Sunthread to "play/sunthread.html"

// Last Light follows three arcs in the same capture. Each shot lasts six beats at 144 BPM.
input run = takeFile("takes/dash.take")

fn chase(x: Length, y: Length, z: Length, lens: Angle, bank: Angle) -> View3D {
    return perspective(point3(x, y, z), point3(0m, 0.18m, 0m), lens).rolled(bank)
}

fn pulse(cut: Clip) -> Clip {
    let drums = audioBus("pulse")
    let kick = tone(102, 198ms, 32)
    let clap = noiseBand(2430, 134ms, 951, q = 0.79, seed = 11, release = 130ms)
    let hat = noiseBand(9325, 78ms, 6520, q = 1.25, seed = 30, attack = 2ms, release = 76ms)
    var mix = cut.withAudioBus(audioBus("circuit")).audioGain(0.65)
    for i in range(16) {
        let beat = 5s * i / 12
        if i % 2 == 0 {
            mix = mix.score(kick, beat, 0.56, 0, drums)
            if i == 4 || i == 10 {
                mix = mix.score(kick, beat + 5s / 16, 0.36, 0, drums)
            }
        } else {
            mix = mix.score(clap, beat, 0.31, -0.12, drums)
                .score(clap, beat + 18ms, 0.18, 0.42, drums)
        }
        mix = mix.score(hat, beat + 5s / 24, 0.18, 0.23, drums)
    }
    return mix.audioGain(1, fadeIn = 18ms, fadeOut = 467ms)
}

video LastLight {
    let middle = run.events<Thread>().occurrence(2)
    let finish = run.events<Return>().exactlyOne()
    let pass = middle.timeAt(middle.fraction)
    let line = finish.timeAt(finish.fraction)
    let ignition = run.window(0s, 2500ms).interpolated()
        .withViews([
            viewKey(0s, chase(1.84m, 0.67m, 4.76m, 36deg, 8deg)),
            viewKey(1s, chase(-1.63m, 1.38m, 5.56m, 38deg, -3deg)),
            viewKey(2500ms, chase(-3.55m, 3.85m, 7.24m, 45deg, -6deg))
        ], "curved").travelingWith("nettle").aimedAt("nettle", 0.27m)
        .audioGain(1, fadeOut = 16ms)
    let slalom = run.window(pass - 1250ms, pass + 1250ms).interpolated()
        .withViews([
            viewKey(0s, chase(-4.44m, 1.31m, -5.19m, 33deg, 9deg)),
            viewKey(1250ms, chase(0.23m, 0.207m, -4.75m, 39deg, 1deg)),
            viewKey(2500ms, chase(5.32m, 2.97m, -2.64m, 34deg, -8deg))
        ], "curved").travelingWith("nettle").aimedAt("nettle", 0.12m)
        .audioGain(1, fadeIn = 12ms, fadeOut = 16ms)
    let home = run.window(line - 1250ms, line + 1250ms).interpolated()
        .withViews([
            viewKey(0s, chase(-5.34m, 6.44m, 6.98m, 41deg, -8deg)),
            viewKey(1s, chase(-0.39m, 1.92m, 5.66m, 41deg, -2deg)),
            viewKey(1650ms, chase(5.38m, 1.82m, 3.98m, 37deg, 3deg)),
            viewKey(2500ms, chase(3.92m, 1.71m, -5.48m, 32deg, 5deg))
        ], "curved").travelingWith("nettle").aimedAt("nettle", 0.11m)
        .audioGain(1, fadeIn = 12ms)
    sequence [pulse(compose([
        ignition.shot("ignition"), slalom.shot("slalom"), home.shot("home")
    ]))]
}
export LastLight to "film/last-light.mp4" at 24fps
