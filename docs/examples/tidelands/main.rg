use "ferry.rg"
use "inlet.rg"
use "score.rg"
use "signals.rg"

const Packet = Ferry()
export Packet to "models/ferry.glb"
export Workshop to "models/workshop.glb"
export Loft to "models/loft.glb"
export Tower to "models/tower.glb"
export Arch to "models/bridge.glb"
export Tree to "models/pine.glb"
export Basalt to "models/stack.glb"
export Grass to "models/sedge.glb"
export Summit to "models/headland.glb"

event Toll(index: Int, distance: Length)
event Arrived(seconds: Float, offset: Length, speed: Float)

fn trace(s: Passage) -> List<Trace> {
    let trail = s.trail.filter(k => s.tick - k.tick < 20)
    if s.tick % 2 == 1 || abs(s.speed) < 0.75 { return trail }
    let strength = min(1, abs(s.speed) / 4.26)
    var angle = heading(s.slip)
    if s.speed < 0 { angle = angle + 180deg }
    return trail.append(Trace(s.tick, s.at, angle, strength))
}

// 30 Hz. Speeds and paddle travel use metres and seconds. With no throttle
// the boat coasts, then stops. Reverse to explore or recover a missed bell.
system pilot(s: Passage, input: WorldInput) -> Passage {
    let tick = s.tick + 1
    if s.stop >= 0 {
        return Passage(tick, s.at, 0, s.slip * 0.828, s.wheel, s.rung, s.last, s.whistle, s.stop, trace(s))
    }

    // Hold the whistle while stationary to look from the wheelhouse.
    // A moving skipper can still sound the horn without losing the tiller.
    let deck = input.action && (s.deck || (abs(s.speed) <= 0.137 && abs(s.slip) <= 0.11 &&
        input.axisX == 0 && input.axisY == 0))
    var whistle = s.whistle
    if input.action && !s.deck && tick - whistle > 39 {
        whistle = tick
        playSound(Whistle, 0.171)
    }
    if deck {
        let pan = angleDelta(0deg, s.pan - input.axisX * 2.637deg)
        let tilt = clamp(s.tilt / 1deg + input.axisY * 1.26, -33, 51) * 1deg
        return Passage(tick, s.at, 0, 0, s.wheel, s.rung, s.last, whistle,
            -1, trace(s), true, pan, tilt)
    }
    let turn = lerp(s.slip, input.axisX * 3.644, 0.164)
    // The supply jetty projects into the western side of the fairway.
    let jetty = smoothstep((-s.at.z / 1m - 17.56) / 4.534)
    let basin = smoothstep((s.at.z / 1m - 16.8) / 7.372)
    let rim = 3.053 + 1.405 * basin
    let x = clamp(s.at.x / 1m + turn / 30, -rim + 1.794 * jetty, rim)
    let slip = (x - s.at.x / 1m) * 30
    let forward = max(0, input.axisY)
    let back = min(0, input.axisY)
    let remaining = (s.at.z - Berth.z) / 1m
    let throttle = forward * (1.72 + 3.921 * smoothstep(remaining / 6.121)) + back * 3.871
    var speed = lerp(s.speed, throttle, 0.109)
    if throttle == 0 && abs(speed) < 0.012 { speed = 0 }
    let z = clamp(s.at.z / 1m - speed / 30, Berth.z / 1m, 26.93)
    let actual = (s.at.z / 1m - z) * 30
    let at = point3(x * 1m, 0m, z * 1m)
    let wheel = s.wheel - actual * 3.934deg

    var rung = s.rung
    var last = s.last
    let focus = target(s)
    let gap = at.distanceTo(focus)
    if rung < 3 && gap < 3.89m {
        if rung == 0 { playSoundAt(BellWest, focus, 32m, 0.624) }
        if rung == 1 { playSoundAt(BellEast, focus, 32m, 0.616) }
        if rung == 2 { playSoundAt(BellNorth, focus, 32m, 0.632) }
        rung = rung + 1
        last = tick
        emit Toll(rung, gap)
    }

    var stop = -1
    if rung == 3 && at.z == Berth.z && abs((at.x - Berth.x) / 1m) <= 1.122 {
        stop = tick
        emit Arrived(tick / 30, at.x - Berth.x, actual)
        playSoundAt(Landing, at, 34m, 1.118)
        playSoundAt(Fenders, at, 34m, 0.551)
    }
    return Passage(tick, at, actual, slip, wheel, rung, last, whistle, stop, trace(s))
}

fn chase(s: Passage) -> View3D {
    if s.deck {
        let eye = s.at.add(point3(0m, 2.689m, -0.688m))
        let ahead = point3(0m, 0m, -3.681m).rotated(s.pan, s.tilt)
        return perspective(eye, eye.add(ahead), 58deg)
    }
    let x = s.at.x
    let z = s.at.z
    // The camera as well as the funnel has to clear the centre of the arch.
    let lower = smoothstep((15.941 - abs(z / 1m + 4.759)) / 9.921)
    let eye = point3(0.681 * x - 0.084m * s.slip, 4.57m - 1.597m * lower, z + 8.183m)
    let subject = point3(0.764 * x, 1.168m, z - 3.049m)
    if s.stop < 0 { return perspective(eye, subject, 49deg) }
    let ease = smoothstep((s.tick - s.stop) / 64)
    let shore = s.at.add(point3(-4.187m, 2.323m, 5.133m))
    return perspective(eye.mix(shore, ease), subject.mix(s.at.add(point3(0m, 1.627m, 0m)), ease),
        49deg - 8deg * ease)
}

fn draw(s: Passage) -> Scene3D {
    return crossing(s, chase(s))
}

fn music(s: Passage) -> List<MusicLayer> {
    var level = 1.0
    if s.stop >= 0 { level = 1 - smoothstep((s.tick - s.stop) / 52) }
    return current(s.speed, s.rung, level)
}

fn panel(s: Passage) -> List<HudItem> {
    let pearl = "#ffefd6"
    let tide = "#64ffde"
    let saffron = "#ffcb65"
    let ink = "#16243a"
    if s.deck {
        return [hudText("DECK VIEW", 0.5, 0.043, 16px, saffron, "center"),
            hudText("Pan and tilt   /   Release whistle to sail", 0.5, 0.102, 13px, pearl, "center")]
    }
    let elapsed = text(s.tick / 30, 1) + " s"
    if s.stop >= 0 {
        return [
            hudText("MOORED", 0.5, 0.052, 13px, pearl, "center"),
            hudText(text(s.stop / 30, 2) + " s", 0.5, 0.102, 23px, saffron, "center")
        ]
    }

    let goal = target(s)
    let distance = (s.at.z - goal.z) / 1m
    let gap = abs(distance)
    var prompt = "LEFT"
    var start = 0.375
    var width = 0.057
    if goal.x > 0m {
        prompt = "RIGHT"
        start = 0.573
    }
    if s.rung == 3 {
        prompt = "MOOR"
        start = 0.521
        width = 0.094
    }
    if distance < -2.434 { prompt = "REVERSE" }
    if s.rung == 3 && distance <= 0.001 && s.at.x < Berth.x { prompt = "RIGHT" }
    if s.rung == 3 && distance <= 0.001 && s.at.x > Berth.x { prompt = "LEFT" }
    let position = clamp(0.5 + s.at.x / 1m * 0.041, 0.375, 0.625)
    var hud = [
        hudText("BELLS", 0.037, 0.051, 12px, pearl),
        hudText(text(s.rung) + " / 3", 0.037, 0.097, 20px, saffron),
        hudText("TIME", 0.963, 0.051, 12px, pearl, "right"),
        hudText(elapsed, 0.963, 0.097, 20px, pearl, "right"),
        hudBar(1, 0.364, 0.069, 0.272, 0.014, ink, ink),
        hudBar(1, start, 0.066, width, 0.021, tide, ink),
        hudBar(1, position - 0.006, 0.048, 0.012, 0.053, ink, ink),
        hudBar(1, position - 0.003, 0.052, 0.006, 0.045, saffron, ink),
        hudText(prompt + "   " + text(gap, 1) + " m", 0.5, 0.115, 14px, tide, "center"),
        hudText(text(s.speed * 1.944, 1) + " kn", 0.039, 0.857, 16px, pearl)
    ]
    if s.tick - s.last < 26 {
        hud = hud.append(hudText("BELL  " + text(s.rung), 0.5, 0.196, 16px, saffron, "center"))
    }
    return hud
}

fn result(s: Passage) -> Option<GameResult> {
    if s.stop < 0 || s.tick - s.stop < 76 { return Option.None() }
    var name = "Last ferry"
    if s.stop <= 420 { name = "Evening express" }
    return Option.Some(gameResult(name, "Three bells   /   Tower Quay", s.stop / 30, "s", 2, true))
}

const lead = Passage(tick = 34, at = point3(-0.744m, 0m, 4.821m), speed = 3.7, slip = 1.726, rung = 1)
const cover = crossing(lead, perspective(point3(4.368m, 1.859m, 12.062m), point3(-3.149m, 2.594m, 4.942m), 43deg))

game Tidelands {
    initial = Passage()
    step = pilot
    draw = draw
    music = music
    hud = panel
    result = result
    presentation = titleScreen("Tidelands", "Three bells   /   A ferry to Tower Quay", "#ff954b", cover, "Cast off", "Whistle")
    tickRate = 30
    saveVersion = 1
    instructions = "Hold Up to sail. Steer into the mint zones to ring three bells, then dock. Down reverses. At rest, hold Whistle and use the arrows to look around."
}
export Tidelands to "play/tidelands.html"

// Six travelling shots. Every cut and every bell live on the same clock.
input passage = takeFile("takes/evening.take")

fn followLaunch(clip: Clip, path: List<Point3>, fov: Angle, lift: Length, roll: Angle = 0deg) -> Clip {
    let view = perspective(point3(0m, 0m, 1m), point3(0m, 0m, 0m), fov).rolled(roll)
    return clip.interpolated().withView(view).withShadowMaps(1024, 2)
        .onRail(curve3d(path)).travelingWith("ferry").aimedAt("ferry", lift)
        .withBloom(0.104, 1.084)
}

video EveningService {
    let west = passage.events<Toll>().occurrence(0).time
    let arch = passage.events<Toll>().occurrence(1).time
    let east = passage.events<Toll>().occurrence(2).time
    let land = passage.events<Arrived>().exactlyOne().time
    let inlet = followLaunch(passage.window(0s, west - 120ms), [
        point3(6.771m, 11.857m, 11.218m), point3(4.073m, 8.715m, 9.762m),
        point3(2.429m, 5.884m, 7.461m)
    ], 55deg, 2.644m, -2deg)
    let signal = followLaunch(passage.window(west - 120ms, arch - 750ms), [
        point3(4.413m, 1.451m, 3.758m), point3(3.848m, 1.374m, 5.044m),
        point3(2.901m, 1.664m, 6.336m)
    ], 45deg, 1.328m, 2deg)
    let under = followLaunch(passage.window(arch - 750ms, arch + 650ms), [
        point3(-4.691m, 1.018m, -6.474m), point3(-3.973m, 1.527m, -5.436m),
        point3(-1.143m, 2.015m, -6.551m)
    ], 44deg, 1.312m, -2deg)
    let loft = followLaunch(passage.window(arch + 650ms, east + 380ms), [
        point3(-2.624m, 1.913m, 5.961m), point3(-2.413m, 2.111m, 6.216m),
        point3(-2.036m, 2.762m, 6.901m)
    ], 46deg, 1.223m)
    let quay = followLaunch(passage.window(east + 380ms, land + 160ms), [
        point3(2.73m, 1.517m, 5.262m), point3(2.278m, 1.424m, 5.634m),
        point3(-1.93m, 2.34m, 5.997m)
    ], 49deg, 1.27m, -2deg)
    let home = followLaunch(passage.window(land + 160ms, passage.endTime()), [
        point3(-6.718m, 2.036m, 6.86m), point3(-8.535m, 5.714m, 11.183m),
        point3(-10.447m, 10.357m, 15.89m)
    ], 53deg, 3.021m)
    sequence [
        inlet.shot("inlet"), signal.shot("signal"), under.shot("bridge"),
        loft.shot("loft"), quay.shot("mooring"), home.shot("evening")
    ]
}
export EveningService to "film/evening.mp4" at 24fps
