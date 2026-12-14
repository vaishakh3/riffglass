use "reef.rg"
use "manta.rg"
use "fusilier.rg"

pub input Manta: Mesh = ReefManta(6, 1)
pub input Hero: Mesh = ReefManta()
pub input Gold: Mesh = Fusilier()

// The lead ray cruises automatically. An open call slows the animal enough
// to stay near a juvenile. After eighteen ticks the juvenile joins the group.
record Ray(at: Point3, yaw: Angle, pitch: Angle = 0deg, bank: Angle = 0deg, heart: Int = 0)
record School(tick: Int, guide: Ray, young: List<Ray>, pulse: Point3,
    speed: Float = 3, turn: Float = 0, song: Bool = false, start: Int = -60,
    count: Int = 0, last: Int = -60, finish: Int = -1)
pub event Call(found: Int)
pub event Joined(ray: Int, found: Int)
pub event Home(seconds: Float)

const center = point3(0m, 0m, 0m)
const gate = point3(0m, 0.78m, -17.73m)
const roost = point3(0m, 0.98m, -24m)
const origin = point3(0m, -0.37m, 12.41m)
const rangeOfSong = 4.54m

// Each animal has a home range, depth and stroke phase. Its heading and
// pitch are tangent to the little loop, ready to break away when called.
fn orbit(i: Int, tick: Int) -> Point3 {
    var place = point3(-3.42m, -0.92m, 3.59m)
    if i == 1 { place = point3(-9.83m, 3.35m, -7.21m) }
    if i == 2 { place = point3(8.76m, -1.37m, -2.28m) }
    let a = tick * 1.46deg + i * 132deg - 74deg
    return place.add(point3(1.94m * cos(a), 0.65m * sin(a * 2), 2.29m * sin(a)))
}

fn alone(i: Int, tick: Int, heart: Int) -> Ray {
    let here = orbit(i, tick)
    let soon = orbit(i, tick + 1)
    return Ray(here, here.yawTo(soon), here.pitchTo(soon), -9deg, heart)
}

fn depart() -> School {
    return School(0, Ray(origin, 0deg), [alone(0, 0, 0), alone(1, 0, 0), alone(2, 0, 0)], origin)
}

fn radius(at: Point3) -> Float {
    return point3(at.x, 0m, at.z).distanceTo(center) / 1m
}

fn altitude(y: Length, low: Float, high: Float) -> Length {
    return 1m * clamp(y / 1m, low, high)
}

fn channel(p: Point3) -> Bool {
    return p.z < -9m && abs(p.x / 1m) < 4.2
}

// During a tight bank a companion takes the inside line. Ease into a slot
// so a new member need not snap into position even after a turn.
fn follow(ray: Ray, guide: Ray, i: Int, tick: Int) -> Ray {
    let side = i - 1
    let back = 4.37m - 2.18m * abs(side)
    let bob = 0.24m * sin(tick * 3deg + i * 136deg)
    let offset = point3(side * 2.92m, bob - 0.71m, back).rotated(guide.yaw)
    let goal = guide.at.add(offset)
    let mix = clamp(ray.at.distanceTo(goal) / 3.2m, 0, 1)
    let here = ray.at.mix(goal, 0.187)
    let angle = angleDelta(guide.yaw, ray.at.yawTo(goal))
    let yaw = guide.yaw + angle * mix
    let swing = clamp(angleDelta(ray.yaw, yaw) / 1deg * 0.24, -6.8, 6.8)
    let pitch = lerp(ray.pitch / 1deg, guide.pitch / 1deg * 0.56 + (goal.y - here.y) / 1m * 13, 0.24)
    let bank = lerp(ray.bank / 1deg, swing * 3 + guide.bank / 1deg * 0.4, 0.14)
    return Ray(here, angleDelta(0deg, ray.yaw + swing * 1deg), clamp(pitch, -31, 31) * 1deg, bank * 1deg, 18)
}

sound Signal = tone(452, 690ms, endHz = 671)
sound Silt = noiseBand(740, 850ms, 281, q = 0.76, seed = 34, attack = 103ms, release = 584ms)
sound First = tune(144, [note("D5", 0.5), note("A5", 0.5), note("E5", 1.5)], "sine")
sound Second = tune(144, [note("A4", 0.5), note("E5", 0.5), note("B5", 1.5)], "sine")
sound Third = tune(144, [note("E5", 0.5), note("B5", 0.5), note("F#5", 1.5)], "sine")
sound Return = tune(108, [note("D4", 0.5), note("A4", 0.5), note("F#5", 1), note("E5", 0.5), note("B4", 0.5), note("A4", 2)], "sine")

system swim(s: School, input: WorldInput) -> School {
    let tick = s.tick + 1
    let ray = s.guide
    let p = ray.at
    let singing = input.action && s.finish < 0
    var signal = s.start
    var pulse = s.pulse
    if singing && (!s.song || tick - signal >= 48) {
        pulse = p
        signal = tick
        emit Call(s.count)
        playSound(Signal, 0.12)
        playSound(Silt, 0.41)
    }
    var pace = 5.58
    if singing { pace = 2.13 }
    let r = radius(p)
    var rudder = -input.axisX
    var rise = 31.0 * input.axisY
    // A returning current at the rim. Retain steering room and open a lane
    // through the arch once everyone has joined.
    if r > 13.7 && !(s.count == 3 && channel(p)) {
        let delta = angleDelta(ray.yaw, p.yawTo(center)) / 1deg
        let tide = smoothstep((r - 13.7) / 2.78) * smoothstep((abs(delta) - 61) / 44)
        var back = clamp(delta / 63, -1, 1)
        if abs(delta) > 145 && abs(rudder) > 0.2 { back = rudder * 1.39 }
        rudder = lerp(rudder, back * 1.14, tide)
        pace = pace * (1 - tide * 0.49)
    }
    if s.finish >= 0 {
        rudder = clamp(angleDelta(ray.yaw, p.yawTo(roost)) / 39deg, -1, 1)
        rise = clamp(p.pitchTo(roost) / 1deg, -18, 18)
        pace = 2.31 * (1 - smoothstep((tick - s.finish - 47) / 58))
    }
    let spin = lerp(s.turn, rudder, 0.21)
    let yaw = angleDelta(0deg, ray.yaw + spin * 3.33deg)
    let speed = lerp(s.speed, pace * (1 - 0.16 * abs(spin)), 0.113)
    let up = smoothstep((4.58m - p.y) / 0.81m)
    let down = smoothstep((p.y + 1.91m) / 0.81m)
    let pitch = lerp(ray.pitch / 1deg, clamp(rise, -31 * down, 31 * up), 0.16) * 1deg
    let stroke = 0.0057m * cos(tick * 5deg)
    let ahead = point3(0m, stroke, -speed * 1m / 30).rotated(yaw, pitch)
    var next = p.add(ahead)
    let length = radius(next)
    if length > 16.66 && s.finish < 0 {
        next = point3(next.x * (16.66 / length), next.y, next.z * (16.66 / length))
    }
    let bank = lerp(ray.bank / 1deg, spin * 28.61, 0.17) * 1deg
    let guide = Ray(point3(next.x, altitude(next.y, -1.91, 4.58), next.z), yaw, pitch, bank)
    var count = s.count
    var young: List<Ray> = []
    var i = 0
    var last = s.last
    for little in s.young {
        if little.heart == 18 {
            young = young.append(follow(little, guide, i, tick))
        } else {
            var heart = little.heart
            let at = orbit(i, tick)
            if singing && at.distanceTo(guide.at) <= rangeOfSong {
                heart = heart + 1
            } else {
                if heart > 0 { heart = heart - 1 }
            }
            young = young.append(alone(i, tick, heart))
            if heart == 18 {
                count = count + 1
                last = tick
                emit Joined(i, count)
                if count == 1 { playSoundAt(First, at, 30m, 0.47) }
                if count == 2 { playSoundAt(Second, at, 30m, 0.47) }
                if count == 3 { playSoundAt(Third, at, 30m, 0.47) }
            }
        }
        i = i + 1
    }
    var finish = s.finish
    if count == 3 && finish < 0 && guide.at.distanceTo(gate) < 3.98m {
        finish = tick
        emit Home(tick / 30)
        playSound(Return, 0.47)
    }
    return School(tick, guide, young, pulse, speed, spin, singing, signal, count, last, finish)
}

fn tracking(s: School) -> View3D {
    let ray = s.guide
    let yaw = ray.yaw - s.turn * 12deg
    let boom = point3(0m, 2.37m, 7.44m).rotated(yaw, ray.pitch * 0.42)
    let focus = ray.at.add(point3(0m, 0.46m, -3.06m).rotated(ray.yaw, ray.pitch * 0.83))
    let end = ray.at.add(boom)
    let side = abs(end.x / 1m)
    let rim = smoothstep((radius(end) - 18) / 4)
    let pillar = smoothstep((-12.69m - end.z) / 3m) * smoothstep((side - 1.8) / 2) * smoothstep((12 - side) / 3)
    let pull = max(rim * 0.14, pillar * 0.46)
    let pos = end.mix(ray.at, pull)
    let eye = point3(pos.x, altitude(pos.y + pull * 1.8m, -0.31, 6.64), pos.z)
    return perspective(eye, focus, 47deg + 0.76deg * s.speed + 24deg * pull).rolled(ray.bank * 0.13)
}


// Bright warm notes over the unaccompanied rays. The expanding blue ring
// starts at the singer's position and stays there as the group moves on.
fn lantern() -> Mesh {
    var lights = [sphere(0.092m, 10)]
    for i in range(8) {
        let a = 45deg * i
        lights = lights.append(sphere(0.024m, 6).at(0.242m * cos(a), 0.242m * sin(a), 0m))
    }
    return merge(lights).paint("#fff8bc").material(0, 0.24, "#ffb128", 10).castsShadow(false)
}

const noteLight = lantern()
const chorus = torus(1m, 0.009m, 36).smooth().paint("#73ffe7").material(0, 0.25, "#76ffcf", 3.7)
    .opacity(0.59).castsShadow(false)
const echo = torus(1m, 0.006m, 32).smooth().paint("#d8feff").material(0, 0.25, "#94fcff", 2.2)
    .opacity(0.37).castsShadow(false)
const lanterns = merge([
    noteLight.at(-3.61m, 1.43m, 0m), noteLight.at(3.61m, 1.43m, 0m),
    noteLight.at(-2.16m, 3.25m, 0m), noteLight.at(2.16m, 3.25m, 0m), noteLight.at(0m, 3.86m, 0m)
])

fn suspended() -> Mesh {
    var dust: List<Mesh> = []
    for i in range(137) {
        let r = 0.008m + 0.018m * seeded(73, i)
        let x = 43m * seeded(4, i) - 21.5m
        let y = 11.7m * seeded(7, i) - 4.5m
        let z = 44m * seeded(2, i) - 22m
        dust = dust.append(sphere(r, 6).at(x, y, z))
    }
    return merge(dust).paint("#ffedac").material(0, 0.71, "#aaf3c1", 1.93).castsShadow(false)
}

input motes: Mesh = suspended()

// Stagger neighbours around the same elliptical route. Position, heading and
// pitch come from the same clock, including the instant the film seeks here.
fn shoalPoint(home: Point3, size: Float, a: Angle, i: Int) -> Point3 {
    let across = 0.72m * sin(i * 76deg)
    let lift = 0.56m * sin(i * 117deg) + 0.21m * sin(a * 6 + i * 71deg)
    return home.add(point3((6.86m * size + across) * sin(a), lift + 0.73m * cos(a * 3),
        (4.68m * size + across) * cos(a)))
}

fn fish(group: Int, home: Point3, size: Float, phase: Angle) -> List<Node3D> {
    var school: List<Node3D> = []
    for i in range(8) {
        let a = phase + 5.7deg * i
        let here = shoalPoint(home, size, a, i)
        let next = shoalPoint(home, size, a + 0.5deg, i)
        let id = "gold" + text(8 * group + i)
        let roll = -14deg + 7deg * cos(a * 4 + i * 47deg)
        school = school.append(object3d(id, Gold, here, yaw = here.yawTo(next), pitch = here.pitchTo(next),
            roll = roll, scale = 0.84 + 0.39 * seeded(17 + group, i)).playing("dart", -96ms * (i % 5)))
    }
    return school
}

fn life(tick: Int) -> List<Node3D> {
    let phase = 0.35deg * tick
    let float = point3(1.82m * sin(phase), 0.53m * sin(phase * 2), 0.92m * cos(phase))
    return habitat()
        .concat(fish(0, point3(-5.86m, 0.79m, 5.4m), 1.16, phase + 16deg))
        .concat(fish(1, point3(5.31m, 2.61m, -1.71m), 0.97, phase * 1.21 + 140deg))
        .concat(fish(2, point3(0.31m, 0.63m, -11.7m), 0.91, phase * 1.13 + 247deg))
        .append(object3d("dust", motes, float, yaw = phase * 0.18))
        .append(object3d("silt", motes, float.scale(-1), yaw = 127deg))
}

fn sanctuary(nodes: List<Node3D>, view: View3D, warmth: Float) -> Scene3D {
    return lagoon(nodes, view).withShadowMaps(1024, 2).withLamp(point3(0m, 4.12m, -17.61m), "#ffbe62", 6.6 + warmth * 43.8, 10m)
}

fn group(s: School) -> Scene3D {
    let ray = s.guide
    let view = tracking(s)
    let glide = clamp(1 - s.speed / 5.27, 0, 0.67)
    var team = life(s.tick).append(object3d("guide", Hero, ray.at,
        yaw = ray.yaw, pitch = ray.pitch, roll = ray.bank, scale = 0.86)
        .playing("cruise").blendClip("glide", glide))
    var i = 0
    for friend in s.young {
        let id = text(i)
        let size = 0.447 + 0.032 * i
        team = team.append(object3d("pup" + id, Manta, friend.at,
            yaw = friend.yaw, pitch = friend.pitch, roll = friend.bank, scale = size)
            .playing("cruise", -510ms * i).blendClip("glide", 0.54 - 0.028 * friend.heart))
        if friend.heart < 18 {
            let pulse = sin(s.tick * 6deg + i * 81deg)
            let light = friend.at.add(point3(0m, 1.13m + 0.1m * pulse, 0m))
            team = team.append(object3d("beacon" + id, noteLight, light,
                yaw = ray.yaw, scale = 1 + 0.11 * pulse + 0.021 * friend.heart, roll = s.tick * 3deg))
        }
        i = i + 1
    }
    let age = s.tick - s.start
    if age < 41 {
        let wave = min(1, age / 40)
        team = team.append(object3d("call", chorus, s.pulse, scale = 0.23 + 4.43 * wave, pitch = 12deg))
        if age >= 6 {
            team = team.append(object3d("echo", echo, s.pulse, scale = 0.14 + 3.58 * wave, pitch = -14deg))
        }
    }
    var warmth = 0.0
    if s.count == 3 {
        team = team.append(object3d("arrival", lanterns, gate, scale = 1.03 + 0.042 * sin(4deg * s.tick)))
        warmth = smoothstep((s.tick - s.last) / 22)
    }
    return sanctuary(team, view, warmth)
}

fn compass(s: School) -> List<HudItem> {
    let ivory = "#fff8dd"
    let gold = "#ffcc70"
    let light = "#8fffe8"
    let deep = "#053447"
    if s.finish >= 0 {
        return [hudText("TOGETHER", 0.5, 0.08, 17px, light, "center"),
            hudText(text(s.finish / 30, 2) + " s", 0.5, 0.158, 28px, ivory, "center")]
    }
    var target = gate
    var name = "HOME"
    var near = 1000m
    var heart = 0
    var i = 0
    for little in s.young {
        let range = little.at.distanceTo(s.guide.at)
        if little.heart < 18 && range < near {
            near = range
            target = little.at
            name = "MIO"
            if i == 1 { name = "KEA" }
            if i == 2 { name = "LUMA" }
            heart = little.heart
        }
        i = i + 1
    }
    let ray = s.guide
    let bearing = angleDelta(ray.yaw, ray.at.yawTo(target))
    let turn = clamp(bearing / 90deg, -1, 1)
    let distance = ray.at.distanceTo(target)
    var instruction = "Swim toward the light"
    var color = ivory
    if s.count == 3 { instruction = "Lead the school through the arch" }
    if abs(bearing / 1deg) > 27 && distance > rangeOfSong {
        instruction = "Turn right"
        if bearing > 0deg { instruction = "Turn left" }
    }
    if target.y - ray.at.y > 2m && distance < 9m { instruction = "Rise" }
    if target.y - ray.at.y < -2m && distance < 9m { instruction = "Dive" }
    if distance <= rangeOfSong && s.count < 3 {
        instruction = "Hold Call"
        color = gold
        if s.song { instruction = "Keep singing" }
    }
    if s.tick - s.last < 24 {
        instruction = "A new voice"
        if s.count == 3 { instruction = "The family is together" }
        color = light
    }
    var hud = [
        hudText("FAMILY", 0.043, 0.058, 12px, ivory),
        hudText(text(s.count) + " / 3", 0.043, 0.107, 21px, light),
        hudText("TIME", 0.957, 0.058, 12px, ivory, "right"),
        hudText(text(s.tick / 30, 1), 0.957, 0.107, 21px, light, "right"),
        hudText(name + "   " + text(distance / 1m) + " m", 0.5, 0.071, 14px, gold, "center"),
        hudBar(1, 0.343, 0.128, 0.314, 0.006, deep, deep),
        hudBar(1, 0.497, 0.12, 0.006, 0.022, ivory, deep),
        hudBar(1, 0.488 - 0.145 * turn, 0.124, 0.024, 0.014, gold, deep),
        hudText(instruction, 0.5, 0.862, 17px, color, "center")
    ]
    if heart > 0 || (s.count < 3 && distance <= rangeOfSong) {
        return hud.append(hudBar(heart / 18, 0.394, 0.924, 0.212, 0.016, gold, deep))
    }
    return hud
}

fn home(s: School) -> Option<GameResult> {
    if s.finish < 0 || s.tick - s.finish < 107 { return Option.None() }
    let seconds = s.finish / 30
    var title = "Together"
    if seconds < 29 { title = "Reef keeper" }
    if seconds < 18 { title = "Song of the deep" }
    return Option.Some(gameResult(title, "Mio, Kea and Luma reached home.", seconds, "s", 2, lower = true))
}

// Twelve beats at ninety, exactly eight seconds. Each voice arrives in phase.
sound Deep = tune(90, [
    note("D2", 2.75), rest(0.25), note("A1", 2.75), rest(0.25),
    note("B1", 2.75), rest(0.25), note("G1", 2.75), rest(0.25)
], "sine")
sound Tides = tune(90, [
    rest(0.25), note("D4", 0.75), note("A4", 0.5), note("E5", 1.5),
    note("B4", 1), note("A4", 1.5), rest(0.5),
    note("F#4", 1), note("A4", 0.5), note("D5", 0.75), note("E5", 0.75),
    note("D5", 1.5), note("B4", 1), rest(0.5)
], "sine")
sound Chant = tune(90, [
    note("F#3", 1.5), note("A3", 1.5), note("E3", 1.5), note("A3", 1.5),
    note("D3", 1.5), note("A3", 1.5), note("G3", 1.5), note("B3", 1.5)
])
sound Hush = noiseBand(310, 3670ms, 190, q = 0.76, attack = 135ms, release = 238ms)

fn voices(s: School) -> List<MusicLayer> {
    let chorus = s.count / 3
    return [musicLayer(Deep, 0.29), musicLayer(Tides, 0.054 + chorus * 0.104),
        musicLayer(Chant, chorus * 0.133), musicLayer(Hush, 0.33 + s.speed * 0.027)]
}

const opening = perspective(point3(-2.25m, 1.56m, 4.12m), point3(1.09m, -0.44m, 10m), 46deg).rolled(2deg)
const title = sanctuary(life(42).concat([
    object3d("singer", Hero, point3(0m, -0.09m, 10m), yaw = -13deg, pitch = 4deg, roll = -9deg)
        .playing("cruise", -382ms),
    object3d("little", Manta, point3(-1.51m, -1.27m, 10.8m), yaw = -17deg, scale = 0.43, roll = -5deg)
        .playing("cruise", -812ms)
]), opening, 0).withLamp(point3(-1.9m, 1.46m, 6.8m), "#9aedff", 11.4, 8m)

pub game Pelagic {
    initial = depart()
    step = swim
    draw = group
    hud = compass
    music = voices
    result = home
    presentation = titleScreen("Pelagic", "The homecoming", "#59e9ca", title, "Dive in", "Call")
    tickRate = 30
    saveVersion = 1
    instructions = "Turn left and right. Rise or dive with up and down. Hold Call near each young ray, then lead the family through the arch."
}
