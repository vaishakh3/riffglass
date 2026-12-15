use "inlet.rg"
use "ferry.rg"

pub record Trace(tick: Int, at: Point3, yaw: Angle, strength: Float)
pub record Passage(
    tick: Int = 0, at: Point3 = point3(0m, 0m, 24.96m),
    speed: Float = 0, slip: Float = 0, wheel: Angle = 0deg,
    rung: Int = 0, last: Int = -90, whistle: Int = -90, stop: Int = -1,
    trail: List<Trace> = [], deck: Bool = false, pan: Angle = 0deg, tilt: Angle = 0deg
)

// Bell buoys lie beyond the marked channel. The lens warms when the boat passes near.
fn buoy(on: Bool) -> Mesh {
    let float = revolve([point2(0m, -0.206m), point2(0.345m, -0.167m),
        point2(0.584m, 0.077m), point2(0.501m, 0.299m), point2(0.346m, 0.376m),
        point2(0m, 0.376m)], 14).paint("#c7301e").material(0.22, 0.378)
    let belt = cylinder(0.511m, 0.088m, 14).paint("#fff3c8").at(0m, 0.263m, 0m)
    let base = cylinder(0.338m, 0.266m, 12).paint("#412a39").at(0m, 0.434m, 0m)
    let cap = cone(0.435m, 0.305m, 12).paint("#ac3526").at(0m, 1.178m, 0m)
    let knob = sphere(0.064m, 8).paint("#fbbe57").at(0m, 1.34m, 0m)
    let cage = range(4).map(i => cylinder(0.029m, 0.572m, 6)
            .at(0.287m, 0.797m, 0m).rotate(0deg, 45deg + i * 90deg, 0deg))
    let bell = cylinder(0.241m, 0.52m, 12).at(0m, 0.791m, 0m)
    var lens = bell.paint("#cfecff").material(0.047, 0.189, "#29ffff", 2.76)
    if on { lens = bell.paint("#ffefad").material(0.053, 0.241, "#ff961d", 3.19) }
    return merge([float, belt, base, cap, knob, merge(cage).paint("#263142"), lens])
}
input unlit: Mesh = buoy(false)
input lit: Mesh = buoy(true)
const signal = disk(1m, 40, 0.957m).paint("#65fff1").material(0, 0.68, "#16fffd", 1.138)
    .opacity(0.752).castsShadow(false)
const ring = disk(1m, 48, 0.964m).paint("#ffcd7d").material(0, 0.68, "#ffab34", 1.623)
    .opacity(0.757).castsShadow(false)

pub fn target(s: Passage) -> Point3 {
    match Bells.at(s.rung) {
        Some(bell) { return bell }
        None { return Berth }
    }
}

fn channel(s: Passage) -> List<Node3D> {
    var nodes: List<Node3D> = []
    var i = 0
    for mark in Bells {
        var light = unlit
        if i < s.rung { light = lit }
        let phase = 113deg * i + s.tick * 4deg
        let bob = point3(0m, 0.048m * sin(phase), 0m)
        let wave = 0.5 + 0.5 * sin(s.tick * 7deg)
        nodes = nodes.append(object3d("bell" + text(i), light, mark.add(bob),
            pitch = 3deg * cos(phase), roll = 4deg * sin(phase)))
        if i == s.rung {
            nodes = nodes.append(object3d("call" + text(i), signal, mark.add(point3(0m, 0.032m, 0m)),
                scale = 1.104 + wave * 0.421))
        }
        if i == s.rung - 1 && s.tick - s.last < 28 {
            nodes = nodes.append(object3d("chime" + text(i), ring, mark.add(point3(0m, 0.029m, 0m)),
                scale = 0.512 + easeOut((s.tick - s.last) / 28) * 1.97))
        }
        i = i + 1
    }
    return nodes
}

fn crest(seed: Int, opacity: Float) -> Mesh {
    var bubbles: List<Mesh> = []
    for i in range(9) {
        let width = 0.026m + seeded(seed, i) * 0.076m
        let surface = disk(width, 8).scale(1, 1, 1.987)
        let center = seeded(seed + 19, i) * 0.488m - 0.244m
        bubbles = bubbles.append(surface.at(center, 0.011m + i * 0.0012m, seeded(seed + 2, i) * 0.69m))
    }
    return merge(bubbles).paint("#d1ebdd").material(0.022, 0.552, "#5ba899", 0.481)
        .opacity(opacity).castsShadow(false)
}
input froth: Mesh = crest(44, 0.881)
input foam: Mesh = crest(73, 0.53)
input fade: Mesh = crest(32, 0.203)

fn wake(s: Passage) -> List<Node3D> {
    var nodes: List<Node3D> = []
    for sample in s.trail {
        let age = s.tick - sample.tick
        let key = text(sample.tick % 24)
        var brush = froth
        if age > 6 { brush = foam }
        if age > 13 { brush = fade }
        for sign in [-1, 1] {
            let oscillation = sin(83deg * sample.tick + 12deg * age + sign * 62deg)
            let width = 1.052m + age * 0.038m + oscillation * 0.109m
            let at = sample.at.add(point3(sign * width, 0m, 0.742m + age * 0.016m).rotated(sample.yaw))
            let size = (0.947 + age * 0.019 + 0.152 * oscillation) * sample.strength
            let id = "wake" + text(sign + 1) + "_" + key
            nodes = nodes.append(object3d(id, brush, at, yaw = sample.yaw + 29deg * sign + 14deg * oscillation, scale = size))
        }
    }
    return nodes
}

fn steam() -> Mesh {
    let cloud = sphere(0.103m, 7, 4).scale(1.2, 0.835, 0.952)
    return merge([cloud, cloud.at(0.087m, 0.058m, 0m), cloud.at(-0.108m, 0.045m, 0.027m)])
        .paint("#eececa").opacity(0.479).castsShadow(false)
}
input cloud: Mesh = steam()

fn plume(s: Passage) -> List<Node3D> {
    var nodes: List<Node3D> = []
    for i in range(5) {
        let age = ((s.tick + i * 8) % 40) / 40
        let flutter = sin(i * 47deg + 140deg * age)
        let away = s.speed * 0.25m * age + 0.268m * age
        let clearance = smoothstep((abs(s.at.z / 1m) - 1) / 4.52)
        let rise = 1.012m + 0.566m * clearance
        let at = point3(-0.286m * age + flutter * 0.049m, 2.512m + rise * age, 0.551m + away)
        let size = 0.116 + 1.413 * sin(180deg * age)
        nodes = nodes.append(object3d("steam" + text(i), cloud, at, "ferry",
            yaw = 229deg * age, scale = size))
    }
    return nodes
}

input cabin: Mesh = Launch()
input paddle: Mesh = Paddle()

// A gull's elbow is above the shoulder. Roll the two wings about their roots
// with opposite signs. The long glide ends with a short burst of wingbeats.
fn wing(side: Int) -> Mesh {
    let leading = loft([
        section(0m, 0.229m, 0.064m),
        section(0.157m, 0.27m, 0.072m, y = 0.058m),
        section(0.358m, 0.213m, 0.045m, y = 0.127m),
        section(0.682m, 0.126m, 0.037m, x = side * -0.137m, y = 0.064m),
        section(0.812m, 0.012m, 0.012m, x = side * -0.268m, y = 0.015m)
    ], 7).rotate(0deg, 90deg, 0deg)
    let tips = fieldInput("x").smoothstep(0.526, 0.73)
    return leading.vertexColors(colorField("#f8ebe1").mix(colorField("#31233d"), tips))
}

input portWing: Mesh = wing(1)
input starWing: Mesh = wing(-1).rotate(0deg, 180deg, 0deg)
input gull: Mesh = merge([
    sphere(0.108m, 9).scale(0.823, 0.84, 2.251).paint("#fff9de"),
    sphere(0.074m, 8).paint("#fff8da").at(0m, 0.072m, -0.198m),
    cone(0.032m, 0.122m, 7).paint("#ffb333").rotate(-90deg, 0deg, 0deg).at(0m, 0.069m, -0.304m)
])

fn birds(tick: Int, whistle: Int) -> List<Node3D> {
    var flock: List<Node3D> = []
    for i in range(3) {
        let key = "gull" + text(i)
        let phase = 0.915deg * tick + 13deg * i - 85deg
        let beats = smoothstep(0.878 * sin(phase * 4) + 0.171)
        let rise = smoothstep((tick - whistle) / 23) * smoothstep((83 - tick + whistle) / 30)
        let lift = max(beats, rise) * 34deg * sin(21deg * tick + i * 89deg) + 6deg
        let height = 7.66m + rise * 2.846m + 0.224m * i + sin(phase * 3) * 0.639m
        let at = point3(7.321m * sin(phase), height, -6.719m + 7.321m * cos(phase))
        flock = flock.concat([
            object3d(key, gull, at, yaw = phase - 90deg, roll = 9deg),
            object3d(key + "L", portWing, point3(0.072m, 0.02m, 0m), key, roll = lift),
            object3d(key + "R", starWing, point3(-0.072m, 0.02m, 0m), key, roll = -lift)
        ])
    }
    return flock
}

pub fn heading(slip: Float) -> Angle { return -slip * 8.22deg }

pub fn crossing(s: Passage, view: View3D) -> Scene3D {
    let heave = 0.032m * sin(6deg * s.tick)
    let bow = 1.139deg * sin(4deg * s.tick) + s.speed * 0.274deg
    let list = 1.147deg * sin(7deg * s.tick) - s.slip * 1.181deg
    let boat = object3d("ferry", cabin, s.at.add(point3(0m, heave, 0m)),
        yaw = heading(s.slip), pitch = bow, roll = list)
    let port = object3d("leftPaddle", paddle, point3(-1.066m, 0.39m, 0.48m), "ferry", pitch = s.wheel)
    let starboard = object3d("rightPaddle", paddle, point3(1.066m, 0.39m, 0.48m), "ferry", pitch = s.wheel)
    let nodes = Village.concat(channel(s)).concat([boat, port, starboard]).concat(wake(s)).concat(plume(s)).concat(birds(s.tick, s.whistle))
    return dusk(nodes, view)
}
