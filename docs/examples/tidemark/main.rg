use "boats.rg"
use "course.rg"

const Racer = Kestrel(12, 1)
const Halo = Checkpoint()
const Crown = Checkpoint(true)
const Tower = Generator()
const Wheel = Rotor()
export Racer to "models/racer.glb"
export Halo to "models/gate.glb"
export Tower to "models/turbine.glb"
export Wheel to "models/blades.glb"

const Hydrofoil = Kestrel()
export Hydrofoil to "models/kestrel.glb"

input sky: Texture = daylight(point3(1m, 0.38m, -1m), 5, 1.2)

const origin = point3(0m, 0.35m, 0m)
const front = perspective(point3(4m, 2.18m, -5.2m), origin, 33deg)
const stern = perspective(point3(3m, 2.3m, 5.5m), origin, 33deg)
const side = perspective(point3(7m, 1.65m, -0.05m), origin, 32deg)
const deck = scene3d([
    object3d("hull", Hydrofoil, point3(0m, 0m, 0m)),
    object3d("stage", cylinder(5m, 0.35m, 48).paint("#18283f").material(0.4, 0.6), point3(0m, -0.64m, 0m))
], front, "#1d3143")
    .lit(point3(3m, 5m, -2m), "#ffebcd", 1.9, "#adc6ed", 0.55)
    .withSkyImage(sky, 0.48)
    .withLamp(point3(-3.1m, 1.6m, 2.3m), "#7aceff", 55, 9m)
    .withShadows(0.88)
    .graded(1.1, "aces")

video Hangar {
    sequence [sceneShot(deck, 1s), sceneShot(deck, 1s).withView(stern), sceneShot(deck, 1s).withView(side)]
}
export Hangar to "hangar.mp4" at 24fps

const line: List<Float> = [0, -5.5, 4, 7, -4.5, -7, 4.5, -5, 0]
fn lane(i: Int) -> Float {
    match line.at(i) {
        Some(x) { return x }
        None { return 0 }
    }
}
fn marker(i: Int) -> Float {
    return 26 + i * 28
}

// Race times are in seconds. Distances and velocities below are meters and meters per second.
record WashPoint(tick: Int, x: Length, z: Length, heading: Angle)
record Race(
    tick: Int = 0, x: Float = 0, progress: Float = 0, drift: Float = 0, speed: Float = 3,
    charge: Float = 0.46, boost: Bool = false, gate: Int = 0, clean: Int = 0, streak: Int = 0,
    last: Int = -40, elapsed: Float = 0, trail: List<WashPoint> = []
)
event Crossing(gate: Int, clean: Bool, offset: Float)
event Boosted(gate: Int)
event Finish(gates: Int, seconds: Float)

sound Slip = noiseBand(380, 3620ms, q = 0.54, seed = 19, attack = 16ms, release = 22ms)
sound Jet = noiseBand(280, 490ms, 3650, q = 0.81, seed = 31, attack = 78ms, release = 387ms)
sound Impact = noiseBand(3400, 490ms, 145, q = 1.1, seed = 11, release = 478ms)
sound Missed = tone(145, 360ms, endHz = 48)
sound Surge = tone(76, 480ms, endHz = 298)
sound Clear = tune(180, [note("A4", 0.25), note("E5", 0.25), note("B5", 0.5)], "sine")
sound End = tune(120, [note("D4", 0.25), note("A4", 0.25), note("D5", 0.25), rest(0.25), note("F#5", 0.75), note("E5", 0.75), note("A5", 1.5)])

fn total(elapsed: Float, gate: Int, clean: Int) -> Float {
    return elapsed + 2 * (gate - clean)
}

// Leave the spray behind in world coordinates. Reusing an ID after the patch
// has faded keeps the recording compact and the wake curved on a hard turn.
fn trace(s: Race) -> List<WashPoint> {
    let recent = s.trail.filter(patch => s.tick - patch.tick < 14)
    if s.speed < 5 { return recent }
    let yaw = s.drift * -2.13deg
    return recent.append(WashPoint(s.tick, s.x * 1m + 1.62m * sin(yaw), s.progress * -1m + 1.62m * cos(yaw), yaw))
}

system pilot(s: Race, input: WorldInput) -> Race {
    let tick = s.tick + 1
    if s.gate == 9 {
        let coastSpeed = s.speed * 0.92
        return Race(tick, s.x, s.progress + coastSpeed / 30, s.drift * 0.84, coastSpeed,
            s.charge, false, s.gate, s.clean, s.streak, s.last, s.elapsed, trace(s))
    }
    var lever = 0.0
    if input.left { lever = lever - 1 }
    if input.right { lever = lever + 1 }
    let boost = input.action && s.charge > 0 && !input.down
    var throttle = 11.0
    if input.up { throttle = 16.5 }
    if input.down { throttle = 7.5 }
    var charge = s.charge
    if boost {
        throttle = 23.5
        charge = max(0, charge - 0.012)
        if !s.boost {
            emit Boosted(s.gate)
            playSound(Surge, 0.27)
            playSound(Jet, 0.54)
        }
    }
    var drift = lerp(s.drift, lever * 11.25, 0.155)
    var speed = lerp(s.speed, throttle - abs(drift) * 0.064, 0.09)
    let x = clamp(s.x + drift / 30, -11, 11)
    if abs(x) == 11 { drift = drift * 0.23 }
    let progress = s.progress + speed / 30
    var gate = s.gate
    var streak = s.streak
    var clean = s.clean
    var last = s.last
    var elapsed = tick / 30
    if progress >= marker(gate) {
        // Score exactly where the racing line crosses the gate, even during a slide.
        let fraction = (marker(gate) - s.progress) / (progress - s.progress)
        let offset = lerp(s.x, x, fraction) - lane(gate)
        let hit = abs(offset) <= 2.25
        let beacon = point3(lane(gate) * 1m, 2.5m, marker(gate) * -1m)
        gate = gate + 1
        last = tick
        emit Crossing(gate, hit, offset)
        if hit {
            streak = streak + 1
            charge = min(1, charge + 0.15 + min(0.1, streak * 0.02))
            clean = clean + 1
            playSoundAt(Clear, beacon, 30m, 0.54)
        } else {
            streak = 0
            speed = speed * 0.68
            playSoundAt(Missed, beacon, 42m, 0.56)
            playSoundAt(Impact, beacon, 42m, 0.85)
        }
        if gate == 9 {
            elapsed = (s.tick + fraction) / 30
            emit Finish(clean, total(elapsed, gate, clean))
            playSound(End, 0.47)
        }
    }
    return Race(tick, x, progress, drift, speed, charge, boost, gate, clean, streak, last, elapsed, trace(s))
}

sound Bass = tune(120, [
    note("D2", 0.75), rest(0.25), note("A2", 0.5), note("D3", 0.5),
    note("D2", 0.75), note("D2", 0.25), note("A2", 0.5), note("B2", 0.5),
    note("B1", 0.75), rest(0.25), note("F#2", 0.5), note("B2", 0.5),
    note("G2", 0.75), note("G2", 0.25), note("A2", 0.5), note("C#3", 0.5)
])
sound Glass = tune(120, [
    rest(0.5), note("F#4", 0.25), note("A4", 0.25), note("E5", 0.5), note("F#5", 0.5),
    note("A4", 0.5), rest(0.25), note("B4", 0.25), note("F#4", 0.5), note("E4", 0.5),
    rest(0.5), note("F#4", 0.25), note("A4", 0.25), note("D5", 0.5), note("E5", 0.5),
    note("B4", 0.5), note("A4", 0.25), note("B4", 0.25), note("E5", 0.5), note("C#5", 0.5)
], "sine")
sound Echo = tune(120, [
    note("D4", 1.5), note("E4", 0.5), note("F#4", 0.75), rest(0.25), note("A4", 1),
    note("B3", 1.5), note("D4", 0.5), note("E4", 0.75), rest(0.25), note("C#4", 1)
])
fn soundtrack(s: Race) -> List<MusicLayer> {
    if s.gate == 9 { return [] }
    return [
        musicLayer(Bass, 0.35),
        musicLayer(Glass, min(0.2, s.speed * 0.013)),
        musicLayer(Echo, min(0.14, s.streak * 0.04)),
        musicLayer(Slip, min(0.32, 0.012 * s.speed + 0.008 * abs(s.drift)))
    ]
}

const foilRig = rigidRig("kestrel", [socket3d("canopy", point3(0m, 0.85m, 0.2m))])
const waterRig = rigidRig("lagoon", [socket3d("surface", point3(0m, 0m, 0m))])
const Sun = point3(0.49m, 0.29m, -1m)
input sunset: Texture = daylight(Sun, 8, 1.75, 0.005, 0.26)
input chop: Texture = ripples(256, 16, 0.86)
fn sea(plane: Mesh) -> Mesh {
    return plane.paint("#03677a").material(0.12, 0.05).mirroring(1.78).drifting(chop, 1.3, "#fff7c8")
}
const Lagoon = sea(sheet(124m, 352m, 4, 12))
const SprayA = Spindrift(1)
const SprayB = Spindrift(23)
const SprayC = Spindrift(85)
const Plume = Afterglow()
const Fresh = Wash(3, 0.62)
const Stirred = Wash(61, 0.38)
const Settled = Wash(71, 0.21)
const Dissolved = Wash(93, 0.095)

fn regatta() -> List<Node3D> {
    var gates = [object3d("sea", Lagoon, point3(0m, 0m, -125m)).withRig(waterRig)]
    for i in range(9) {
        var gate = Halo
        if i == 8 { gate = Crown }
        gates = gates.append(object3d("gate" + text(i + 1), gate, point3(lane(i) * 1m, 0m, marker(i) * -1m)))
    }
    return gates
}
const course = regatta()

fn raceView(s: Race) -> View3D {
    let x = s.x * 1m
    let z = s.progress * -1m
    var follow = s.x - s.drift * 0.068
    if s.streak > 0 && s.gate < 9 {
        let delta = s.progress - marker(s.gate - 1) - 8.48
        let ease = smoothstep(clamp(1 - abs(delta) / 7.4, 0, 1))
        follow = lerp(follow, lane(s.gate - 1), ease * 0.81)
    }
    let eye = point3(follow * 1m, 3.03m + s.speed * 0.012m, z + 8.48m)
    let toward = point3(x * 0.96, 0.53m, z - 5.75m)
    if s.gate == 9 {
        let ease = smoothstep(clamp((s.tick - s.last) / 81, 0, 1))
        return perspective(point3(x + 8.48m * sin(139deg * ease), 3.27m - 1.96m * ease, z + 8.48m * cos(139deg * ease)),
            point3(x, 0.64m, z - 5.75m * (1 - ease)), 52deg - ease * 17deg)
    }
    return perspective(eye, toward, 47deg + s.speed * 0.43deg).rolled(-0.28deg * s.drift)
}

fn harbour(s: Race, view: View3D, boat: Mesh) -> Scene3D {
    var fleet = course.concat(coast(s.tick))
    for i in range(3) {
        let x = (i % 2 * 2 - 1) * 17m
        let z = -44m - 68m * i
        fleet = fleet.append(object3d("mast" + text(i), Tower, point3(x, 0m, z)))
        fleet = fleet.append(object3d("wheel" + text(i), Wheel, point3(x, 16.2m, z + 1.01m),
            roll = 51deg * i + s.tick * 1.58deg))
    }
    let lift = 0.021m + 0.005m * s.speed
    let place = point3(s.x * 1m, lift + 0.033m * sin(s.tick * 17deg), s.progress * -1m)
    let yaw = s.drift * -2.13deg
    let pitch = 1.25deg * sin(s.tick * 15deg) + s.speed * 0.09deg
    let bank = s.drift * -0.91deg
    fleet = fleet.append(object3d("foil", boat, place, yaw = yaw, pitch = pitch, roll = bank).withRig(foilRig))
    if s.speed > 4 {
        var foam = SprayA
        if s.tick % 6 >= 2 { foam = SprayB }
        if s.tick % 6 >= 4 { foam = SprayC }
        fleet = fleet.append(object3d("spray", foam, point3(s.x * 1m, 0m, s.progress * -1m), yaw = yaw))
    }
    for t in s.trail {
        let age = s.tick - t.tick
        var patch = Fresh
        if age >= 4 { patch = Stirred }
        if age >= 8 { patch = Settled }
        if age >= 12 { patch = Dissolved }
        let spread = 1 + 0.063 * age
        fleet = fleet.append(object3d("wash" + text(t.tick % 18), patch, point3(t.x, 0.018m, t.z),
            yaw = t.heading, scale = spread))
    }
    if s.boost {
        fleet = fleet.append(object3d("plume", Plume, place, yaw = yaw, pitch = pitch, roll = bank))
    }
    return scene3d(fleet, view, "#ffb994")
        .lit(Sun, "#ffdfa6", 3.3, "#ffe6d6", 1.13)
        .withSkyImage(sunset, 0.42, true, shownAt = 0.49)
        .withHaze("#fac294", 0.012, "display")
        .graded(1, "aces")
}

fn draw(s: Race) -> Scene3D {
    return harbour(s, raceView(s), Racer)
}

fn instruments(s: Race) -> List<HudItem> {
    let clock = total(s.elapsed, s.gate, s.clean)
    if s.gate == 9 {
        return [hudText("FINISH", 0.5, 0.07, 14px, "#baffed", "center"),
            hudText(text(clock, 2) + " s", 0.5, 0.12, 29px, "#fffbef", "center")]
    }
    let mint = "#86ffe4"
    let sand = "#fffbef"
    let night = "#102936"
    let boost = "#ffa478"
    let pointer = 0.49 + lane(s.gate) * 0.01
    var level = sand
    if s.boost { level = mint }
    var hud = [
        hudText("GATES", 0.04, 0.054, 11px, sand),
        hudText(text(s.clean) + " / 9", 0.04, 0.096, 19px, mint),
        hudText("TIME", 0.962, 0.054, 11px, sand, "right"),
        hudText(text(clock, 2), 0.962, 0.096, 19px, sand, "right"),
        hudBar(1, 0.39, 0.08, 0.22, 0.011, night, night),
        hudBar(1, pointer - 0.0125, 0.079, 0.045, 0.013, mint, night),
        hudBar(1, 0.4975 + s.x * 0.01, 0.069, 0.005, 0.034, "#ff6d32", night),
        hudText(text(max(0, marker(s.gate) - s.progress)) + " m", 0.5, 0.113, 12px, sand, "center"),
        hudText(text(s.speed * 3.6), 0.04, 0.816, 27px, level),
        hudText("KM/H", 0.04, 0.906, 11px, sand),
        hudText("BOOST", 0.961, 0.851, 12px, level, "right"),
        hudBar(s.charge, 0.777, 0.911, 0.184, 0.017, boost, night)
    ]
    if s.tick - s.last < 22 {
        if s.streak == 0 { return hud.append(hudText("MISSED   +2 s", 0.5, 0.207, 15px, boost, "center")) }
        return hud.append(hudText("CLEAN   ×" + text(s.streak), 0.5, 0.207, 15px, mint, "center"))
    }
    return hud
}

fn podium(s: Race) -> Option<GameResult> {
    if s.gate < 9 || s.tick - s.last < 96 { return Option.None() }
    let clock = total(s.elapsed, s.gate, s.clean)
    var title = "Finish"
    if clock < 27 { title = "Bronze" }
    if clock < 20 { title = "Silver" }
    if clock < 15 && s.clean == 9 { title = "Gold" }
    let summary = text(s.clean) + " of 9 gates    /    " + text(s.elapsed, 2) + " s  +  " + text((9 - s.clean) * 2) + " s"
    return Option.Some(gameResult(title, summary, clock, "s", 2, lower = true))
}

game Tidemark {
    initial = Race()
    step = pilot
    draw = draw
    music = soundtrack
    hud = instruments
    result = podium
    presentation = titleScreen("Tidemark", "Caldera Strait   /   Time trial", "#ff7448", cover, "Start run", "Boost")
    tickRate = 30
    saveVersion = 2
    instructions = "Clear all nine gates in under 15 seconds for gold. Each gate refills boost. A miss adds two seconds."
}
export Tidemark to "play/tidemark.html"

// The menu is another camera on the same set. It never enters a game take.
const beam = point3(0.81m, 0.16m, 0.58m)
input west: Texture = daylight(beam, 9, 2.25, 0.004, 0.35)
const coverView = perspective(point3(-5.3m, 2.11m, -6.58m), point3(1.54m, 0.36m, -1.18m), 38deg).rolled(1.6deg)
const cover = scene3d([
    object3d("vessel", Hydrofoil, point3(0m, 0.15m, 0m), yaw = 26deg, pitch = 2deg, roll = -5deg),
    object3d("sea", sea(sheet(420m, 420m, 12, 12)), point3(0m, 0m, 0m)),
    object3d("tower", Tower, point3(39m, 0m, 63m), scale = 0.83),
    object3d("fan", Wheel, point3(39m, 13.446m, 63.84m), roll = 23deg, scale = 0.83),
    object3d("other", Tower, point3(56m, 0m, 64m), scale = 0.74),
    object3d("rotor", Wheel, point3(56m, 11.988m, 64.75m), roll = -18deg, scale = 0.74),
    object3d("marina", Port(), point3(105m, 0m, 42m), scale = 1.37),
    object3d("basalt", Breakwater(12), point3(22m, 0m, 61m), yaw = 65deg),
    object3d("distant", sheet(270m, 104m, 64, 24).raised(54m, 9, 83, 4, true).paint("#874856"),
        point3(86m, -18m, 119m), yaw = 47deg),
    object3d("foam", SprayA, point3(0m, 0m, 0m), yaw = 26deg)
], coverView)
    .lit(beam, "#ffcca0", 3.35, "#ffd7d0", 0.57)
    .withLamp(point3(-2.83m, 3.8m, -2.38m), "#ffdfc3", 38, 11m)
    .withSkyImage(west, 0.44, true, shownAt = 0.33)
    .withHaze("#ed977a", 0.0103, "display")
    .graded(1, "aces")

input run = takeFile("takes/trial.take")

// One cut every two to six beats. Camera positions travel with the boat in world axes.
fn shotView(x: Length, y: Length, z: Length, fov: Angle, roll: Angle = 0deg) -> View3D {
    return perspective(point3(x, y, z), point3(0m, 0.43m, 0m), fov).rolled(roll)
}

// At 120 beats per minute the film has six bars. Keep the percussion
// sample-locked in the score even when the boat goes into half speed.
fn scoreRace(film: Clip) -> Clip {
    let music = audioBus("score")
    let drums = audioBus("drums")
    let air = audioBus("air")
    let kick = tone(134, 164ms, 26)
    let snap = noiseBand(2310, 135ms, 827, q = 0.67, seed = 73, release = 130ms)
    let hat = noiseBand(10800, 72ms, 6700, q = 1.63, seed = 43, attack = 1ms, release = 70ms)
    var mix = film.withAudioBus(audioBus("live")).audioGain(0.38)
        .score(Bass, 0s, 0.4, 0, music)
        .score(Bass, 4s, 0.4, 0, music)
        .score(Bass, 8s, 0.4, 0, music)
        .score(Echo, 0s, 0.19, 0.33, music)
        .score(Glass, 4s, 0.21, -0.28, music)
        .score(Echo, 8s, 0.22, 0.33, music)
        .score(End, 10s, 0.27, -0.22, music)
    for i in range(21) {
        let beat = 500ms * i
        if i % 2 == 0 {
            mix = mix.score(kick, beat, 0.65, 0, drums)
            if i == 2 || i == 6 || i == 14 || i == 18 {
                mix = mix.score(kick, beat + 362ms, 0.32, 0, drums)
            }
        } else {
            mix = mix.score(snap, beat, 0.43, -0.11, drums)
                .score(snap, beat + 21ms, 0.21, 0.37, drums)
        }
        if i < 20 {
            mix = mix.score(hat, beat + 250ms, 0.22, 0.43, drums)
                .score(hat, beat + 386ms, 0.083, -0.31, drums)
        }
    }
    for i in range(3) {
        let bar = i * 4s
        mix = mix.score(noiseBand(310, 4s, 970, q = 0.58, seed = i, attack = 1s, release = 2200ms), bar, 0.26, -0.68, air)
            .score(noiseBand(690, 4s, 177, q = 0.68, seed = 73 + i, attack = 2s, release = 1770ms), bar, 0.29, 0.68, air)
    }
    for i in range(5) {
        let pass = 1260ms + i * 2s
        mix = mix.score(noiseBand(2600, 790ms, 130, seed = i + 9, attack = 250ms, release = 540ms), pass, 0.42, -0.47, air)
            .score(noiseBand(1950, 670ms, 120, seed = i + 15, attack = 125ms, release = 545ms), pass + 202ms, 0.33, 0.66, air)
    }
    return mix.audioGain(1, fadeIn = 30ms, fadeOut = 820ms)
}

video Strait {
    let second = run.events<Crossing>().occurrence(1)
    let bridge = run.events<Crossing>().occurrence(2)
    let bend = run.events<Crossing>().occurrence(4)
    let seven = run.events<Crossing>().occurrence(6)
    let finish = run.events<Finish>().exactlyOne()

    let trail = run.wakeOf("foil", height = 0.28m, length = 4.2m, waterZ = -125m)
    let water = sea(sheet(124m, 352m, 80, 224))
        .stepped([trail], 124m, 352m, speed = 5.8, fade = 2.4s, cells = 448)
    let race = run.rebind(run.object("foil"), Hydrofoil, foilRig)
        .rebind(run.object("sea"), water, waterRig)

    let launch = race.window(0s, 1500ms).interpolated()
        .withViews([
        viewKey(0s, shotView(-2.66m, 0.99m, 4.36m, 38deg, -4deg)),
        viewKey(750ms, shotView(-1.91m, 1.1m, 5.3m, 39deg)),
        viewKey(1500ms, shotView(0.21m, 2.7m, 7.35m, 46deg, 2deg))
    ], "curved").travelingWith("foil").aimedAt("foil", 0.46m, 30ms)

    let chase = race.window(second.time - 975ms, second.time + 1025ms).interpolated()
        .withViews([
        viewKey(0s, shotView(2m, 1.27m, -7.44m, 31deg, 2deg)),
        viewKey(1s, shotView(-0.7m, 0.67m, -6.21m, 36deg, -3deg)),
        viewKey(2s, shotView(-2.68m, 1.17m, -5.35m, 41deg, -5deg))
    ], "curved").travelingWith("foil").aimedAt("foil", 0.39m)

    let trestle = race.window(bridge.time - 650ms, bridge.time + 850ms).interpolated()
        .withViews([
        viewKey(0s, shotView(-5.8m, 6.66m, 8.25m, 41deg, -2deg)),
        viewKey(915ms, shotView(-1.88m, 2.55m, 7.18m, 44deg, 3deg), "linear"),
        viewKey(1500ms, shotView(-1.18m, 2.66m, 6.87m, 44deg, 4deg), "linear")
    ]).travelingWith("foil").aimedAt("foil", 0.6m)

    let crossing = race.window(bend.time - 960ms, bend.time + 40ms).interpolated()
        .withViews([
        viewKey(0s, shotView(-5.78m, 15.2m, 8.23m, 44deg, -14deg)),
        viewKey(1s, shotView(-0.7m, 10.2m, 9.11m, 43deg, 6deg), "linear")
    ]).travelingWith("foil").aimedAt("foil", 0m).retime(1, 2)

    let rush = race.window(seven.time - 1320ms, seven.time + 680ms).interpolated()
        .withViews([
        viewKey(0s, shotView(-5.86m, 1.12m, 0.57m, 41deg, -5deg)),
        viewKey(1s, shotView(-2.1m, 1.65m, 5.35m, 38deg, 4deg)),
        viewKey(1490ms, shotView(1.1m, 1.92m, 5.91m, 41deg, 1deg)),
        viewKey(2s, shotView(2.15m, 1.61m, 6.31m, 41deg, -3deg))
    ], "curved").travelingWith("foil").aimedAt("foil", 0.38m)

    let coast = race.window(finish.time - 1s, finish.time + 2s).interpolated()
        .withViews([
        viewKey(0s, shotView(0.5m, 3.6m, 7.53m, 41deg)),
        viewKey(1s, shotView(0m, 3m, 6.97m, 43deg, -2deg)),
        viewKey(2s, shotView(6.7m, 1.84m, 1.08m, 36deg, -4deg)),
        viewKey(3s, shotView(4.7m, 0.98m, -5.91m, 29deg))
    ], "curved").travelingWith("foil").aimedAt("foil", 0.42m)

    let cut = compose([
        launch.shot("ignition"), chase.shot("into-the-sun"), trestle.shot("viaduct"),
        crossing.shot("cross-current"), rush.shot("sprint"), coast.shot("finish")
    ])
    sequence [scoreRace(cut)]
}
export Strait to "film/strait.mp4" at 24fps
