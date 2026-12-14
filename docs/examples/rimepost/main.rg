use "alpine.rg"
use "village.rg"
use "hare.rg"
use "route.rg"
use "ropeway.rg"
use "weather.rg"

export Car to "models/gondola.glb"
export Chalet to "models/post-office.glb"
export Pip to "models/pip.glb"

const eye = point3(0m, 0.874m, 0m)
const front = perspective(point3(0.76m, 1.175m, -3.504m), eye, 41deg)
const left = perspective(point3(-2.27m, 1.651m, -2.63m), eye, 41deg)
const flank = perspective(point3(-3.2m, 1.26m, 0.076m), eye, 41deg)
const back = perspective(point3(-0.41m, 1.36m, 3.61m), eye, 41deg)
const snow = sheet(9m, 9m, 2, 2).paint("#c4d8eb")
const place = scene3d([
    object3d("pip", Pip, point3(0m, 0m, 0m)),
    object3d("ground", snow, point3(0m, 0m, 0m))
], front, "#f9dfcf").lit(point3(-2m, 3.75m, -2.7m), "#ffdead", 1.92, "#bfdfff", 0.77)
    .withGround("#f7dec9").withShadows().withShadowMaps(1024, 2).graded(0.94, "aces")

video Postal {
    sequence [
        sceneShot(place, 5s).withViews([
            viewKey(0s, front), viewKey(1s, left), viewKey(2s, flank),
            viewKey(3s, back), viewKey(4s, perspective(point3(3.48m, 1.13m, 0.12m), eye, 41deg)),
            viewKey(5s, front)
        ], "curved")
    ]
}
export Postal to "pip.mp4" at 24fps

const villageView = piste(start).concat(village(start)).concat(lifts(start, 0)).concat(posts(start, 0, 15))
const support = slope.surfaceAt(start.x, start.z)
const drop = atan2(support.normalZ, support.normalY)
const tilt = -atan2(support.normalX, support.normalY)
const cover = perspective(start.add(point3(-1.45m, 1.636m, 3.813m)), start.add(point3(-0.891m, 0.916m, -0.194m)), 36deg).rolled(2.38deg)
const postcard = sunrise(villageView.concat(falling(start, 48)).concat([
    group3d("bank", start.add(point3(0m, 0.014m, 0m)), pitch = drop, roll = tilt),
    object3d("pip", Pip, point3(0m, 0m, 0m), "bank", yaw = 131deg)
]), cover).withLamp(start.add(point3(-1.322m, 2.676m, 2.973m)), "#ffdfbe", 24, 6m)

// The post horn waltz. At 180 bpm one quarter note lasts ten ticks.
// The descant enters on a clean run and keeps its phase across misses.
sound Steps = tune(180, [
    note("G2"), note("D3", 0.49, 0.76), rest(0.51), note("B2", 0.65), rest(0.35),
    note("D2"), note("A2", 0.49, 0.76), rest(0.51), note("D3", 0.65), rest(0.35),
    note("E2"), note("B2", 0.49, 0.76), rest(0.51), note("G3", 0.65), rest(0.35),
    note("C2"), note("G2", 0.49, 0.76), rest(0.51), note("E3", 0.65), rest(0.35),
    note("G2"), note("D3", 0.49, 0.76), rest(0.51), note("B2", 0.65), rest(0.35),
    note("A2"), note("E3", 0.49, 0.76), rest(0.51), note("C3", 0.65), rest(0.35),
    note("D2"), note("A2", 0.49, 0.76), rest(0.51), note("D3", 0.65), rest(0.35),
    note("G2", 1.5), rest(0.5), note("D2", 0.75), rest(0.25)
])
sound Horn = tune(180, [
    note("B3", 1.5), note("D4", 0.5), note("G4", 0.8), rest(0.2),
    note("F#4", 1.5), note("D4", 0.5), note("A3", 0.8), rest(0.2),
    note("B3", 0.5), note("D4", 0.5), note("E4", 1.5), rest(0.5),
    note("G4"), note("E4", 1.5), rest(0.5),
    note("D4", 0.5), note("G4", 0.5), note("B4"), note("D5"),
    note("C5", 1.5), note("B4", 0.5), note("A4", 0.8), rest(0.2),
    note("F#4", 0.5), note("A4", 0.5), note("D4"), note("F#4", 0.5), note("E4", 0.5),
    note("G4", 1.5), rest(0.5), note("D4", 0.5), note("A3", 0.5)
])
sound Descant = tune(180, [
    rest(), note("B4", 0.5), note("A4", 0.5), note("G4", 0.72), rest(0.28),
    rest(), note("D5", 0.5), note("A4", 0.5), note("F#4", 0.72), rest(0.28),
    rest(), note("G4", 0.5), note("B4", 0.5), note("E5", 0.72), rest(0.28),
    rest(), note("E5", 0.5), note("D5", 0.5), note("C5", 0.72), rest(0.28),
    note("B4", 0.5), rest(0.5), note("D5", 0.75), rest(0.25), note("G5", 0.5), rest(0.5),
    note("E5"), note("C5", 0.5), rest(0.5), note("E5", 0.75), rest(0.25),
    note("D5", 1.5), note("C5", 0.5), note("A4", 0.5), rest(0.5),
    note("B4", 0.5), note("G4", 0.5), note("D5", 1.5), rest(0.5)
], "sine")
sound Wind = noiseBand(855, 3740ms, 575, q = 0.61, seed = 391, attack = 62ms, release = 87ms)
sound Snow = noiseBand(2140, 310ms, 671, q = 0.52, seed = 723, attack = 5ms, release = 277ms)
sound Fly = noiseBand(265, 247ms, 2408, q = 0.76, seed = 15, attack = 21ms, release = 162ms)
sound Empty = tone(194, 339ms, 78)
sound Done = tune(180, [note("D4", 0.5), note("G4", 0.5), note("B4", 0.5), note("D5"),
    note("B4", 0.5), note("G5", 2.5)])

fn bell(pitch: String) -> Sound {
    return resonate(pitch, 1150ms, [
        overtone(1, 0.82, 321ms), overtone(2, 0.44, 175ms), overtone(2.97, 0.109, 170ms),
        overtone(4.28, 0.087, 61ms), overtone(5.13, 0.036, 37ms)
    ])
}
sound Low = bell("G5")
sound High = bell("D6")

fn song(s: Run) -> List<MusicLayer> {
    if s.stop >= 0 { return [] }
    let line = min(1, s.chain / 3)
    let breeze = min(0.36, 0.035 + s.speed * 0.012 + abs(s.side) * 0.014)
    return [musicLayer(Steps, 0.296), musicLayer(Horn, 0.132 + 0.056 * s.crouch),
        musicLayer(Descant, line * 0.109), musicLayer(Wind, breeze)]
}

// A supported descent follows the height field face by face. Momentum,
// ground friction and the player's tuck supply a target velocity in m/s.
// The Walker resolves takeoff, gravity, short jumps and landing.
const banks = collisionWorld([
    boxCollider("left", point3(-9.36m, 35m, 0m), point3(0.314m, 39m, 159m)),
    boxCollider("right", point3(9.36m, 35m, 0m), point3(0.314m, 39m, 159m))
])
const launch = walker(start.add(point3(0m, 0.55m, 0m)), point3(0.19m, 0.55m, 0.24m),
    speed = 24m, jump = 0.65m, step = 0.4m)
record Trace(tick: Int, at: Point3, lean: Float, strength: Float, bounce: Float)
record Run(
    rider: Walker, tick: Int = 0, speed: Float = 6, side: Float = 0, lean: Float = 0,
    crouch: Float = 0, slopeAngle: Angle = -12deg, crossAngle: Angle = 0deg, airTime: Int = 0,
    land: Int = -30, stop: Int = -1, next: Int = 0, letters: Int = 0, chain: Int = 0,
    last: Int = -60, time: Float = 0, direction: Int = 1, path: List<Trace> = []
)
event Stamp(number: Int, delivered: Bool, jump: Bool, gap: Length, offset: Length)
event Arrived(letters: Int, seconds: Float)

fn score(seconds: Float, passed: Int, letters: Int) -> Float {
    return seconds + 2 * (passed - letters)
}

fn foot(w: Walker) -> Point3 {
    return w.at.subtract(point3(0m, w.half.y, 0m))
}

fn prints(s: Run, w: Walker, speed: Float, lean: Float, crouch: Float, land: Int) -> List<Trace> {
    // Drop the old line when landing so it cannot bridge the gap.
    var path = s.path.filter(k => s.tick - k.tick < 15)
    if !w.grounded || speed < 1 { return path }
    let bump = max(0, 1 - (s.tick + 1 - land) / 15)
    let force = 0.339 + abs(lean) * 0.68 + bump * 1.1 + crouch * 0.163
    let now = Trace(s.tick + 1, foot(w), lean, force, bump)
    if !s.rider.grounded { return [now] }
    return path.append(now)
}

system ski(s: Run, input: WorldInput) -> Run {
    let tick = s.tick + 1
    let going = s.stop < 0
    var throttle = 12.6 + input.axisY * 5.9
    var stick = input.axisX
    if !going {
        stick = 0
        throttle = 0
    }
    let lean = lerp(s.lean, stick, 0.188)
    let crouch = lerp(s.crouch, max(0, input.axisY), 0.18)
    var grip = 0.18
    if !s.rider.grounded { grip = 0.035 }
    var side = lerp(s.side, stick * 9.25, grip)
    var speed = lerp(s.speed, throttle + sin(-s.slopeAngle) * 3.86 - abs(side) * 0.122, 0.072)
    if !going { speed = s.speed * 0.908 }
    let w = banks.walkOn(slope, s.rider, side / 24, -speed / 24, going && input.action, input.dt,
        gravity = 24, maxSlope = 59deg, id = "snow")
    if w.velocity.x == 0m { side = 0 }
    let here = foot(w)
    let before = foot(s.rider)
    let ground = slope.surfaceAt(here.x, here.z)
    var angle = s.slopeAngle
    var bank = s.crossAngle
    var flight = s.airTime + 1
    var land = s.land
    if w.grounded {
        angle = atan2(ground.normalZ, ground.normalY)
        bank = -atan2(ground.normalX, ground.normalY)
        flight = 0
        if s.airTime > 3 {
            land = tick
            playSound(Snow, 0.66, -lean * 0.41)
        }
    }

    if flight == 1 && s.rider.grounded { playSound(Fly, 0.47, lean * 0.37) }
    if abs(lean) > 0.66 && abs(s.lean) <= 0.66 && w.grounded { playSound(Snow, 0.38, -lean * 0.78) }

    var next = s.next
    var chain = s.chain
    var last = s.last
    var letters = s.letters
    var stop = s.stop
    var time = s.time
    var direction = s.direction
    if going {
        time = tick / 30
        if here.z <= hillZ(next) {
            // Interpolate to the actual crossing. A frame either side
            // can differ by more than half a metre at full speed.
            let z = hillZ(next)
            let alpha = (before.z - z) / (before.z - here.z)
            let reach = before.add(here.subtract(before).scale(alpha))
            let dx = reach.x - east(next)
            let height = reach.y - slope.heightAt(reach.x, z)
            last = tick
            if next == 9 {
                time = (s.tick + alpha) / 30
                stop = tick
                if reach.x < 0m { direction = -1 }
                emit Arrived(letters, score(time, next, letters))
                playSound(Done, 0.34)
                if letters == 9 { playSound(High, 0.45) }
            } else {
                let won = abs(dx / 1m) <= 2.17 && (!air(next) || height >= 0.32m)
                emit Stamp(next + 1, won, air(next), height, dx)
                if won {
                    letters = letters + 1
                    chain = chain + 1
                    let source = snowLine(east(next), z).add(point3(0m, 1.7m, 0m))
                    if air(next) { playSoundAt(High, source, 38m, 0.54) }
                    else { playSoundAt(Low, source, 38m, 0.49) }
                } else {
                    chain = 0
                    playSound(Empty, 0.32)
                    speed = speed * 0.73
                }
                next = next + 1
            }
        }
    }
    return Run(w, tick, speed, side, lean, crouch, angle, bank, flight, land, stop,
        next, letters, chain, last, time, direction, prints(s, w, speed, lean, crouch, land))
}

// Each puff stays on the snow at the instant the ski passed it.
fn powder(s: Run) -> List<Node3D> {
    var nodes: List<Node3D> = []
    for point in s.path {
        let age = s.tick - point.tick
        if age > 0 && age < 13 && point.tick % 2 == 0 {
            let u = age / 13
            let size = (0.4 + 1.34 * sin(180deg * u)) * point.strength
            let rise = (0.44m + 0.16m * point.bounce) * sin(u * 180deg) * point.strength
            let center = point.at.add(point3(-point.lean * u * 0.921m, rise, u * 0.31m))
            nodes = nodes.append(object3d("jet" + text(point.tick % 24), Spray, center,
                yaw = 90deg * (point.tick % 4) + age * 3deg, scale = size, roll = -point.lean * 23deg))
        }
    }
    return nodes
}

// Keep the boots on the plane. Hands and head can turn around the hip
// independently of the ski edges. After takeoff the tails tuck upward.
const zero = point3(0m, 0m, 0m)
fn skier(s: Run) -> List<Node3D> {
    let lean = s.lean
    let lift = min(1, s.airTime / 4)
    var cheer = 0.0
    if s.stop >= 0 { cheer = clamp((s.tick - s.stop - 19) / 15, 0, 1) }
    let wave = sin(s.tick * 16deg)
    let shock = clamp(1 - (s.tick - s.land) / 7, 0, 1)
    let sink = clamp(s.crouch * 0.61 + shock + lift * 0.92, 0, 1)
    let yaw = -atan2(s.side, max(5, s.speed))
    let show = lift * sin(s.airTime * 16deg)
    let upper = point3(0m, 0.488m - sink * 0.055m + wave * 0.006m, 0m)
    let twist = -lean * 17deg + show * 9deg
    let bend = -sink * 14deg - wave * 1.2deg
    let throw = lift * 23deg + 5deg * sink
    let pole = lift * -41deg - shock * 9deg
    return [
        group3d("pip", foot(s.rider), pitch = s.slopeAngle + 8deg * show, roll = s.crossAngle),
        group3d("bindings", zero, "pip", yaw = yaw - show * 19deg),
        object3d("boots", Boots, zero, "bindings"),
        group3d("hip", upper, "bindings", pitch = bend, roll = twist),
        object3d("jacket", Jacket, zero, "hip"),
        object3d("head", Head, point3(0m, 0.674m, -0.165m), "hip",
            yaw = -lean * 12deg, pitch = 8deg + 11deg * sink, roll = lean * 7deg),
        object3d("left", Left, point3(-0.191m, 0.337m, -0.093m), "hip", pitch = pole + lean * 12deg - 42deg * cheer,
            roll = -throw - cheer * (97deg + 13deg * wave)),
        object3d("right", Right, point3(0.191m, 0.337m, -0.093m), "hip", pitch = pole - lean * 12deg, roll = throw),
        object3d("tail", Ribbon, point3(0.193m, 0.448m, -0.046m), "hip",
            pitch = wave * 11deg + sink * 6deg, yaw = -lean * 27deg, roll = wave * 16deg)
    ]
}

fn followPip(s: Run) -> View3D {
    let here = foot(s.rider)
    let look = min(1, s.speed / 16)
    let across = s.side * -0.087m
    let point = here.add(point3(0m, 0.91m, 0m))
    let height = 4.03m + look * 0.339m
    var eye = here.add(point3(across, height, 5.39m))
    match slope.raycast(point, eye) {
        Some(hit) { eye = point.mix(hit.at, 0.92) }
        None {}
    }
    let target = here.add(point3(s.side * 0.056m, 1.121m, -3.76m))
    let fov = 57deg + look * 4deg
    if s.stop < 0 { return perspective(eye, target, fov).rolled(s.lean * -2.35deg) }

    // A two-second arc around the skier. From either barrier pass on the open side.
    let t = clamp((s.tick - s.stop - 6) / 56, 0, 1)
    let blend = t * t * (3 - 2 * t)
    let orbit = -156deg * blend * s.direction
    let d = 5.39m - 1.59m * blend
    let turning = here.add(point3(sin(orbit) * d, height * (1 - blend) + 0.83m * blend, cos(orbit) * d))
    let end = here.add(point3(0m, 0.948m, 0m))
    return perspective(turning, target.mix(end, blend), (1 - blend) * fov + blend * 42deg)
}

const trough = fieldInput("u").scale(1, -0.5).abs().scale(1, -0.269).abs().smoothstep(0.056, 0.133)
const twin = surface(colorField("#578baf").mix(colorField("#dfedf9"), trough))
fn draw(s: Run) -> Scene3D {
    let at = foot(s.rider)
    var nodes = piste(at).concat(village(at)).concat(lifts(at, s.tick)).concat(falling(at, s.tick))
        .concat(posts(at, s.next, s.tick)).concat(skier(s)).concat(powder(s))
    if s.path.length() > 1 {
        let line = s.path.map(k => k.at)
        let track = slope.trail(line, 0.577m, 0.012m).withSurface(twin).castsShadow(false)
        nodes = nodes.append(object3d("tracks", track, zero))
    }
    return sunrise(nodes, followPip(s))
}

fn badge(s: Run) -> List<HudItem> {
    let time = text(score(s.time, s.next, s.letters), 2) + " s"
    let paper = "#fffee8"
    let blue = "#8bfffa"
    let sun = "#ffe074"
    let shadow = "#202842"
    let flame = "#ff5d33"
    if s.stop >= 0 {
        return [hudText("DELIVERED    " + text(s.letters) + " / 9", 0.5, 0.064, 17px, paper, "center"),
            hudText(time, 0.5, 0.128, 24px, sun, "center")]
    }
    let here = foot(s.rider)
    let gap = (here.z - hillZ(s.next)) / 1m
    let center = 0.5 + east(s.next) / 1m * 0.012
    let needle = 0.5 + here.x / 1m * 0.012
    var color = blue
    var prompt = "GATE"
    if air(s.next) {
        color = sun
        prompt = "AIR MAIL"
        if gap < s.speed * 0.45 + 0.66 && s.airTime == 0 { prompt = "JUMP" }
    }
    if s.next == 9 { prompt = "FINISH" }
    var hud = [
        hudText("MAIL", 0.04, 0.051, 12px, paper),
        hudText(text(s.letters) + " / 9", 0.04, 0.097, 20px, blue),
        hudText("TIME", 0.96, 0.051, 12px, paper, "right"),
        hudText(time, 0.96, 0.097, 20px, paper, "right"),
        hudBar(1, 0.39, 0.067, 0.22, 0.016, shadow, shadow),
        hudBar(1, center - 0.026, 0.067, 0.052, 0.016, color, shadow),
        hudBar(1, needle - 0.005, 0.052, 0.01, 0.046, shadow, shadow),
        hudBar(1, needle - 0.003, 0.055, 0.006, 0.04, flame, shadow),
        hudText(prompt + "    " + text(gap) + " m", 0.5, 0.116, 14px, color, "center"),
        hudText(text(s.speed * 3.6), 0.041, 0.818, 26px, paper),
        hudText("KM/H", 0.041, 0.903, 11px, paper)
    ]
    if s.tick - s.last < 23 {
        if s.chain == 0 { return hud.append(hudText("MISSED    +2 s", 0.5, 0.208, 15px, "#ffbc9e", "center")) }
        return hud.append(hudText("DELIVERED    ×" + text(s.chain), 0.5, 0.207, 15px, sun, "center"))
    }
    return hud
}

fn result(s: Run) -> Option<GameResult> {
    if s.stop < 0 || s.tick - s.stop < 67 { return Option.None() }
    var rank = "Winter post"
    let total = score(s.time, s.next, s.letters)
    if s.letters >= 6 { rank = "Express" }
    if s.letters == 9 { rank = "Air mail" }
    if total < 16 && s.letters == 9 { rank = "Golden wings" }
    let note = text(s.letters) + " of 9 letters    /    " + text(s.time, 2) + " s  +  " + text((9 - s.letters) * 2) + " s"
    return Option.Some(gameResult(rank, note, total, "s", 2, lower = true))
}

game Rimepost {
    initial = Run(launch)
    step = ski
    draw = draw
    music = song
    hud = badge
    result = result
    presentation = titleScreen("Rimepost", "Sunrise mail   /   Alpine slalom", "#ff6541", postcard, "Start run", "Jump")
    tickRate = 30
    saveVersion = 1
    instructions = "Steer left and right. Hold Up to tuck, Down to brake. Jump at the red gates. Deliver all nine letters in under 16 s for golden wings. Each miss adds 2 s."
}
export Rimepost to "play/rimepost.html"

// Cut the downhill run without repeating a tick. All the bells and the waltz
// come straight from play. Drop two side gates for the low tracking shots.
input rush = takeFile("takes/sunrise.take")

fn shot(clip: Clip, points: List<Point3>, angle: Angle, bank: Angle, lift: Length = 0.86m) -> Clip {
    let camera = perspective(point3(0m, 0m, 1m), zero, angle).rolled(bank)
    return clip.interpolated().withShadowMaps()
        .withView(camera).onRail(curve3d(points)).travelingWith("boots").aimedAt("boots", lift)
        .withLamp(point3(-2m, 2.95m, -3.15m), "#ffdcaf", 16, 7m, space = "target")
        .withBloom(0.075, 1.28)
}

video FirstLight {
    let first = rush.events<Stamp>().occurrence(2).time
    let last = rush.events<Arrived>().exactlyOne().time
    let launch = shot(rush.window(0s, 2s), [
        point3(-2.297m, 1.526m, 2.647m), point3(-0.822m, 2.79m, 3.962m),
        point3(0.245m, 3.45m, 5.14m)
    ], 46deg, -2deg, 1.12m)
    let bend = shot(rush.window(2s, first - 700ms), [
        point3(5.318m, 4.711m, 3.62m), point3(0.959m, 5.14m, 6.491m), point3(-0.86m, 6.401m, 7.356m)
    ], 49deg, 6deg).withoutObjects(["mist10"])
    let leap = shot(rush.window(first - 700ms, first + 800ms), [
        point3(3.676m, 0.96m, -0.615m), point3(2.528m, 0.82m, -2.42m), point3(0.11m, 0.78m, -3.61m)
    ], 42deg, -6deg).withoutObjects(["gate2", "delivery2"])
    let cross = shot(rush.window(first + 800ms, 6500ms), [
        point3(-2.74m, 4.57m, -4.94m), point3(-0.35m, 6.53m, -4.19m), point3(-0.871m, 7.59m, -2.174m)
    ], 45deg, 8deg).withoutObjects(["delivery3"])
    let gondola = shot(rush.window(6500ms, 8s), [
        point3(-1.586m, 3.561m, 5.53m), point3(0.67m, 4.29m, 5.31m), point3(3.738m, 2.62m, 3.81m)
    ], 57deg, -4deg)
    let fly = shot(rush.window(8s, 9500ms), [
        point3(0.531m, 0.684m, -3.51m), point3(-1.47m, 0.512m, -3.017m), point3(-2.76m, 0.954m, -1.11m)
    ], 41deg, 5deg, 1.018m).withoutObjects(["gate5", "delivery5"])
    let line = shot(rush.window(9500ms, 11500ms), [
        point3(1.25m, 4.02m, 4.45m), point3(0.328m, 3.31m, 4.16m), point3(-0.36m, 2.385m, 3.715m)
    ], 56deg, -3deg, 1.065m)
    let wings = shot(rush.window(11500ms, last - 400ms), [
        point3(0.46m, 2.16m, 3.087m), point3(0.38m, 3.464m, 4.118m), point3(-0.161m, 3.912m, 5.314m)
    ], 50deg, 2deg, 1.186m)
    let dash = shot(rush.window(last - 400ms, last + 600ms), [
        point3(-1.97m, 0.914m, -4.53m), point3(-1.77m, 0.739m, -3.88m), point3(-2.312m, 0.831m, -3.221m)
    ], 46deg, 0deg, 1.27m)
    let stamp = shot(rush.window(last + 600ms, 16s), [
        point3(3.812m, 1.322m, -1.582m), point3(2.249m, 1.123m, -2.73m), point3(1.032m, 0.931m, -3.048m)
    ], 40deg, -2deg, 1.052m)
    sequence [
        launch.shot("sunrise"), bend.shot("turn"), leap.shot("ears"), cross.shot("crossing"),
        gondola.shot("ropeway"), fly.shot("flight"), line.shot("pursuit"), wings.shot("wings"),
        dash.shot("express"), stamp.shot("postmark")
    ]
}
export FirstLight to "film/first-light.mp4" at 24fps
