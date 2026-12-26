// Rear tires shed a sheet of water at the tread, a low mist that loses
// momentum to the air, and ballistic droplets that travel a little further.
use "spray.rg"

// Shear the spray along its direction of travel. The shell is shallow
// near the contact patch and folds into the air as it moves down the road.
// Sample both sides of every feathered edge with the same warp.
const x = fieldInput("x")
const y = fieldInput("y")
const z = fieldInput("z")
const bend = noiseField(x.scale(3.9), z.scale(3.2), 175).scale(2, -1)
const curl = noiseField(x.scale(3.7), z.scale(2.5), 182).scale(2, -1)
const billow = noiseField(x.scale(2.4), z.scale(3.6), 352).scale(2, -1)
const air = y.subtract(fieldInput("time").scale(0.55))
const across = x.add(z.scale(0.18))
const swirl = noiseField(across.scale(10), air.scale(17).add(z.scale(2)), 717)
const foam = noiseField(across.scale(47).add(swirl), air.scale(73).add(z.scale(8)), 72)
const scatter = swirl.scale(0.42, 0.11).add(foam.smoothstep(0.42, 0.81).scale(0.61))
const vapor = surface(colorField("#818e94")).withEmission(colorField("#e7ecf0").multiply(scatter))

fn band(i: Int) -> Mesh {
    let r = (i + 0.5) / 15
    let fade = 1 - r * r
    return disk(1m * (i + 1) / 15, 32, inner = 1m * i / 15)
        .opacity(max(0.001, 0.136 * fade * fade * fade))
}
const film = merge(range(15).map(i => band(i)))
    .warped(0.18m, bend, billow, curl).scale(0.71, 1.14, 1.66)
    .material(0, 1).withSurface(vapor).doubleSided().castsShadow(false)

// Crossing folds catch light from the low rail as well as the side.
const haze = merge([film, film.scale(0.76, 1.12, 0.81).rotate(23deg, 12deg, 31deg)])

// A narrow lozenge points down each droplet's path during exposure.
// Vary the tilt and length to soften the gaps between shutter samples.
fn drop(seed: Int, i: Int) -> Mesh {
    let size = seeded(seed, i)
    let radius = 0.00083m + size * size * 0.0014m
    let lateral = seeded(seed + 27, i) + seeded(seed + 87, i) - 1
    let lift = seeded(seed + 91, i) + seeded(seed + 32, i) - 1
    let depth = seeded(seed + 13, i) - 0.5
    let stretch = 5.7 + 8.9 * seeded(seed + 65, i)
    return disk(radius, 6).scale(1, 1, stretch)
        .rotate(-lift * 14deg, lateral * 21deg, 93deg * depth)
        .at(0.78m * lateral, 0.48m * lift, 1.57m * depth)
}
fn glints(seed: Int) -> Mesh {
    return merge(range(124).map(i => drop(seed, i))).paint("#b2bec6")
        .material(0.12, 0.29, "#e8f0ef", 1.2)
        .doubleSided().opacity(0.48).castsShadow(false)
}
const flecks = glints(3642)
const spindrift = glints(716)
const pebble = sphere(0.011m, 6, 3).scale(1.3, 0.71, 1.14)
    .paint("#392d20").material(0.03, 0.49).castsShadow(false)

fn between(a: TireSprayKey, b: TireSprayKey, t: Float) -> TireSprayKey {
    let yaw = a.source.heading + (b.source.heading - a.source.heading) * t
    let source = TireSpraySource(a.source.at.mix(b.source.at, t), yaw, a.source.speed)
    return TireSprayKey(a.time + (b.time - a.time) * t, source)
}

fn tread(source: TireSpraySource, side: Int) -> Point3 {
    return source.at.add(point3(side * 0.934m, 0.06m, 1.42m).rotated(source.heading))
}

const ribbon = film.scale(0.88, 0.58, 1.18).withSurface(surface(colorField("#7c8180"))
    .withEmission(colorField("#d1e2ea").multiply(scatter.scale(1.31))))
// The short trailing sheet has a shallow angle to the road. All detached
// material uses the wheel position and rotation at its own instant of launch.
fn sheet(keys: List<TireSprayKey>, side: Int) -> Node3D {
    var poses: List<PoseKey> = []
    var i = 0
    for key in keys {
        let source = key.source
        let tail = tread(source, side).add(point3(0.13m * side, 0.039m, 0.63m).rotated(source.heading))
        poses = poses.append(poseKey(key.time, tail, source.heading + side * 12deg,
            0.69 + 0.10 * seeded(641 + side, i), pitch = -5deg, roll = side * 9deg))
        i = i + 1
    }
    return object3d("sheet-" + text(side + 1), ribbon, point3(0m, 0m, 0m)).motion(poses)
}

// Every wake parcel shares the same expansion and fade envelope.
record Sample(phase: Float, fade: Float, pitch: Angle)
fn exposure(t: Float) -> Sample {
    return Sample(t, smoothstep(t * 9) * smoothstep((1 - t) * 3.55), -12deg + t * 13deg)
}
const envelope = range(6).map(i => exposure(i / 5))

fn release(key: TireSprayKey, side: Int, code: Int, layer: Int) -> List<PoseKey> {
    let source = key.source
    let flow = source.speed / 13.7
    let origin = tread(source, side)
    var life = 0.358 + 0.041 * seeded(712, code)
    var lift = 0.92 + 0.84 * seeded(125, code)
    var lateral = 1.23 + 1.55 * seeded(530, code)
    var forward = 3.17
    var gravity = 4.2
    var drag = 2.16
    var spread = 0.93
    if layer == 1 {
        life = 0.252 + 0.039 * seeded(325, code)
        lift = 1.94 + 1.99 * seeded(679, code)
        lateral = 1.95 + 2.52 * seeded(410, code)
        forward = 4.3
        gravity = 9.81
        drag = 1.32
        spread = 1.04
    }
    if layer == 2 {
        life = 0.31
        lift = 1.81
        lateral = 3.94
        forward = 1.44
        gravity = 9.81
        drag = 0.24
    }
    let velocity = point3(side * lateral * 1m, 0m, -forward * 1m).rotated(source.heading)
    let size = 0.86 + 0.34 * seeded(293, code)
    let turn = 21deg * (seeded(808, code) - 0.5)
    var poses: List<PoseKey> = []
    let yaw = source.heading + side * 14deg
    for sample in envelope {
        let phase = sample.phase
        let age = life * phase
        let travel = age * flow / (1 + drag * age)
        let up = age * (lift * flow - 0.5 * gravity * age)
        let at = origin.add(velocity.scale(travel)).add(point3(0m, up * 1m, 0m))
        var width = 0.51 + spread * phase
        var roll = side * (turn + 11deg * (1 - phase))
        if layer == 2 {
            width = 1
            roll = side * 560deg * age
        }
        let time = key.time + 1s * age
        if time >= 0s {
            poses = poses.append(poseKey(time, at, yaw, max(0.001, sample.fade * width * size),
                pitch = sample.pitch, roll = roll))
        }
    }
    return poses
}

// Reuse a motion track every 480 ms, once its previous burst has dissipated.
// Sample the 120 ms chassis track at 60 ms to keep the spray continuous.
pub fn waterWake(keys: List<TireSprayKey>) -> List<Node3D> {
    var nodes: List<Node3D> = []
    // Extrapolate the opening wheel velocity for one cycle of pre-roll.
    // Complete the last interval so the sheet follows the final chassis pose.
    var prior: List<TireSprayKey> = []
    var track = keys
    if keys.length() < 2 { return nodes }
    for i in [0, keys.length() - 2] {
        match keys.at(i) {
            Some(a) {
                match keys.at(i + 1) {
                    Some(b) {
                        if i == 0 { prior = range(4).map(j => between(a, b, j - 4)) }
                        if i == keys.length() - 2 { track = keys.append(between(a, b, 2)) }
                    }
                    None {}
                }
            }
            None {}
        }
    }
    let launches = prior.concat(track)
    for side in [-1, 1] {
        nodes = nodes.append(sheet(track, side))
        for slot in range(8) {
            var fog: List<PoseKey> = []
            var spray: List<PoseKey> = []
            var grit: List<PoseKey> = []
            var i = 0
            for key in launches {
                if i % 4 == roundDown(slot / 2) && i + 1 < launches.length() {
                    var birth = key
                    let fraction = (slot % 2) / 2
                    match launches.at(i + 1) {
                        Some(next) { birth = between(key, next, fraction) }
                        None {}
                    }
                    let code = i * 41 + slot * 3 + side + 1
                    fog = fog.concat(release(birth, side, code, 0))
                    spray = spray.concat(release(birth, side, code, 1))
                    if slot == side + 1 { grit = grit.concat(release(birth, side, code, 2)) }
                }
                i = i + 1
            }
            let name = "wake-" + text(side + 1) + "-" + text(slot)
            let zero = point3(0m, 0m, 0m)
            var drops = flecks
            if (slot + roundDown(slot / 2)) % 2 == 0 { drops = spindrift }
            if fog.length() > 0 {
                nodes = nodes.append(object3d(name, haze, zero).motion(fog))
                    .append(object3d(name + "-drops", drops, zero).motion(spray))
            }
            if grit.length() > 0 {
                nodes = nodes.append(object3d(name + "-grit", pebble, zero).motion(grit))
            }
        }
    }
    return nodes
}
