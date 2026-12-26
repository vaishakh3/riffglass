use "wake.rg"
use "blackwater.rg"
use "car.rg"
use "heritage-car.rg"
use "spray.rg"
use "spray-detail.rg"

const zero = point3(0m, 0m, 0m)
const duration = seconds(87, 24fps)
const stageSpeed = 13.7

fn placement(i: Int) -> TireSpraySource {
    let z = 26m - i * 1.644m
    let drift = 0.92m * sin((i - 7) * 9.5deg)
    let heading = blackwaterRoad(z + 0.7m).yawTo(blackwaterRoad(z - 0.7m))
    let slip = 19deg * sin((i - 11) * 8.6deg)
    return TireSpraySource(blackwaterRoad(z, drift), heading + slip, stageSpeed)
}

record Chassis(at: Point3, yaw: Angle, pitch: Angle, roll: Angle)
fn chassis(i: Int) -> Chassis {
    let line = placement(i)
    let road = blackwaterRoad(line.at.z)
    let slope = road.pitchTo(blackwaterRoad(line.at.z - 0.5m))
    return Chassis(line.at, line.heading, slope - 0.72deg * cos(i * 11deg), -2.3deg * sin((i - 11) * 8.6deg))
}
const chassisTrack = range(31).map(i => chassis(i))

fn chassisAt(i: Int) -> Chassis {
    match chassisTrack.at(i) {
        Some(body) { return body }
        None { return chassis(30) }
    }
}

fn pose(i: Int) -> PoseKey {
    let body = chassisAt(i)
    return poseKey(120ms * i, body.at, body.yaw, pitch = body.pitch, roll = body.roll)
}

const pilot = group3d("bw-driver", zero).motion(range(31).map(i => pose(i)), rotation = "unwrapped")

// At twice the chassis key rate, solve each wheel's travel along the
// tilted chassis up axis against the very same terrain mesh that renders.
fn suspension(i: Int, x: Length, z: Length, steer: Angle) -> PoseKey {
    let first = roundDown(i / 2)
    let a = chassisAt(first)
    let b = chassisAt(first + 1)
    let blend = (i % 2) / 2
    let body = Chassis(a.at.mix(b.at, blend), a.yaw + (b.yaw - a.yaw) * blend,
        a.pitch + (b.pitch - a.pitch) * blend, a.roll + (b.roll - a.roll) * blend)
    let rest = point3(x, tireRadius, z)
    let at = body.at.add(rest.rotated(body.yaw, body.pitch, body.roll))
    let up = point3(0m, 1m, 0m).rotated(body.yaw, body.pitch, body.roll)
    let travel = (blackwaterHeight(at.x, at.z) + tireRadius - at.y) / (up.y / 1m)
    return poseKey(60ms * i, point3(x, tireRadius + travel, z), yaw = steer)
}

fn wheel(id: String, x: Length, z: Length, steer: Angle) -> Node3D {
    let spin = -57.295779513deg * (stageSpeed * 1m / tireRadius)
    let points = range(61).map(i => suspension(i, x, z, steer))
    return object3d(id, heritageWheel, point3(x, tireRadius, z), parent = "bw-driver")
        .motion(points).tumbling(spin)
}

// Integrate distance along the driven line before retiming the shots.
fn wheelTurns() -> List<Angle> {
    var angles = [0deg]
    var angle = 0deg
    var previous = chassisAt(0).at
    for i in range(30) {
        let next = chassisAt(i + 1).at
        angle = angle - 57.295779513deg * (previous.distanceTo(next) / tireRadius)
        angles = angles.append(angle)
        previous = next
    }
    return angles
}
const rolling = wheelTurns()
fn turnAt(i: Int) -> Angle {
    match rolling.at(i) {
        Some(angle) { return angle }
        None { return 0deg }
    }
}

// Share each interpolated chassis pose across all four mounts. Every 30 ms,
// adjust steering against the slide while the tread rolls on its own axis.
record AxleSample(time: Time, body: Chassis, up: Float, rotation: Angle, correction: Angle)
fn axleSample(i: Int) -> AxleSample {
    let first = roundDown(i / 4)
    let a = chassisAt(first)
    let b = chassisAt(first + 1)
    let blend = (i % 4) / 4
    let body = Chassis(a.at.mix(b.at, blend), a.yaw + (b.yaw - a.yaw) * blend,
        a.pitch + (b.pitch - a.pitch) * blend, a.roll + (b.roll - a.roll) * blend)
    let up = point3(0m, 1m, 0m).rotated(body.yaw, body.pitch, body.roll)
    let angle = turnAt(first)
    let pitch = angle + (turnAt(first + 1) - angle) * blend
    return AxleSample(30ms * i, body, up.y / 1m, pitch, -12deg * sin((i / 4 - 11) * 8.6deg))
}
const axles = range(121).map(i => axleSample(i))
fn mounted(rig: AxleSample, rest: Point3) -> PoseKey {
    let body = rig.body
    let at = body.at.add(rest.rotated(body.yaw, body.pitch, body.roll))
    let travel = (blackwaterHeight(at.x, at.z) + tireRadius - at.y) / rig.up
    var steer = 0deg
    if rest.z < 0m { steer = rig.correction }
    return poseKey(rig.time, point3(rest.x, tireRadius + travel, rest.z), yaw = steer, pitch = rig.rotation)
}

fn railPose(i: Int) -> PoseKey {
    let z = 26m - i * 1.644m
    let road = blackwaterRoad(z)
    return poseKey(120ms * i, road, blackwaterRoad(z + 0.7m).yawTo(blackwaterRoad(z - 0.7m)))
}
const rail = group3d("bw-camera-rail", zero).motion(range(31).map(i => railPose(i)))
const spray = cinematicTireSpray(range(30).map(i => TireSprayKey(120ms * i, placement(i))),
    seed = 392, cameraOffset = point3(3.43m, 1.45m, 5.30m))

// Fine capillary ripples break up the highlight without disturbing the reflection plane.
fn waterSkin() -> Surface {
    let u = fieldInput("u")
    let v = fieldInput("v")
    let wind = noiseField(u.scale(22), v.scale(63), 89)
    let rings = noiseField(u.scale(72), v.scale(97), 401)
    return surface(colorField("#505050").mix(colorField("#b2b2b2"), wind.scale(0.67).add(rings.scale(0.33))))
}
input rippleNormal: Texture = relief(bakeSurface(waterSkin(), 256), 0.79)

fn trackPool(stage: Bool = false) -> Node3D {
    var at = blackwaterRoad(4.2m, 0.88m)
    if stage { at = blackwaterRoad(4.67m, 1.28m) }
    let x = fieldInput("x")
    let z = fieldInput("z")
    let warp = noiseField(x.scale(3), z.scale(4), 733).scale(2, -1)
    let contour = disk(0.90m, 68).scale(0.82, 1, 2.28).warped(0.31m, warp, fieldValue(0), warp.scale(0.37))
    var pool = contour
    if stage { pool = contour.scale(1.63, 1, 1.36) }
    if stage { pool = pool.withNormalMap(rippleNormal, 0.67, 2) }
    let water = pool.paint("#202b2c").material(0.07, 0.135).reflecting(1.2px).castsShadow(false)
    return object3d("bw-pool", water, at.add(point3(0m, 0.044m, 0m)))
}

const wheels = [
    wheel("bw-wheel-fl", -0.92m, -1.28m, -5deg), wheel("bw-wheel-fr", 0.92m, -1.28m, -5deg),
    wheel("bw-wheel-rl", -0.92m, 1.28m, 0deg), wheel("bw-wheel-rr", 0.92m, 1.28m, 0deg)]
const initial = perspective(point3(1.98m, 1.26m, 6.42m), point3(0.24m, 0.81m, -1.41m), 35deg).rolled(-1.25deg)
const finish = perspective(point3(3.06m, 1.47m, 5.90m), point3(0.13m, 0.93m, -1.33m), 39deg).rolled(1.82deg)

pub fn blackwaterPursuit(body: Mesh = heritageBody) -> Clip {
    let actor = object3d("bw-car", body, zero, parent = "bw-driver")
    let nodes = [pilot, rail, actor, trackPool()].concat(wheels).concat(spray)
    return sceneShot(blackwaterScene(nodes, initial), duration)
        .moveView(initial, finish, "inOut").mountedOn("bw-camera-rail").aimedAt("bw-car", 0.75m, 38ms)
        .withPanel(point3(3.14m, 2.12m, 2.91m), point3(-0.25m, 0.11m, -0.62m),
            4.75m, 1.82m, "#e3eaf0", 1.88, space = "target")
        .withShutter(108deg).shot("blackwater-pursuit")
}

pub video BlackwaterPursuit { sequence [blackwaterPursuit()] }

input raceCar: Mesh = meshFile("blackwater-assets/stage-car.glb")
const wake = waterWake(range(30).map(i => TireSprayKey(120ms * i, placement(i))))
const pack = object3d("bw-car", raceCar, zero, parent = "bw-driver")
// Four sections of the sump guard block both sky and the tracking softbox.
// The wheels shade their own patches independently as the suspension travels.
const skid = box(1.36m, 0.061m, 1.005m).at(0m, -0.396m, 0m).paint("#181914").material(0.24, 0.72)
fn guard(i: Int) -> Node3D {
    let pos = point3(0m, 0.682m, -1.51m + i * 1.01m)
    return object3d("bw-guard-" + text(i), skid, pos, parent = "bw-driver")
}
input stageWheel: Mesh = meshFile("blackwater-assets/stage-wheel.glb")
const runRim = stageWheel.scale(tireRadius / 0.335m, tireRadius / 0.335m, tireRadius / 0.335m)
fn roadWheel(id: String, x: Length, z: Length) -> Node3D {
    let rest = point3(x, tireRadius, z)
    return object3d(id, runRim, rest, parent = "bw-driver")
        .motion(axles.map(rig => mounted(rig, rest)), rotation = "unwrapped")
}
const runWheels = [
    roadWheel("bw-wheel-fl", -0.92m, -1.28m), roadWheel("bw-wheel-fr", 0.92m, -1.28m),
    roadWheel("bw-wheel-rl", -0.92m, 1.28m), roadWheel("bw-wheel-rr", 0.92m, 1.28m)]
const runners = [pilot, rail, pack, trackPool(true)].concat(range(4).map(i => guard(i)))
    .concat(runWheels).concat(wake)
const lineUp = perspective(point3(0.85m, 1.47m, 7.77m), zero, 34deg).rolled(-2.4deg)
const sweep = perspective(point3(3.23m, 1.04m, 5.49m), zero, 36deg).rolled(1.8deg)
const low = perspective(point3(2.55m, 0.93m, 6.62m), zero, 34deg).rolled(2deg)
const catchUp = perspective(point3(1.95m, 1.41m, 5.97m), zero, 37deg).rolled(2.6deg)
const release = perspective(point3(3.58m, 1.43m, 5.92m), zero, 33deg).rolled(-2.2deg)

// A few large, backlit beads leave the contact patch while the wheel
// passes the pool. Speeds include the forward component of the tire.
const beadlet = sphere(0.0045m, 7, 4).smooth().paint("#918271")
    .material(0.38, 0.11, "#f9e2b3", 1.49).clearcoat(1, 0.08).opacity(0.84).castsShadow(false)
fn companion(i: Int) -> Mesh {
    let r = 0.26 + seeded(112, i) * 0.64
    return beadlet.scale(r, 1.6 * r, r)
        .at((seeded(83, i) - 0.5) * 0.11m, seeded(362, i) * 0.23m, (seeded(47, i) - 0.5) * 0.49m)
}
const dew = merge([beadlet].concat(range(9).map(i => companion(i))))
const grit = sphere(0.011m, 6, 3).scale(1.24, 0.65, 0.86)
    .paint("#403932").material(0.11, 0.37).clearcoat(0.42, 0.22)
fn sprayDetail(i: Int) -> Node3D {
    let j = 11 + i % 5
    let fraction = seeded(81, i)
    let a = chassisAt(j)
    let b = chassisAt(j + 1)
    let born = j * 120ms + 120ms * fraction
    let rotation = a.yaw + (b.yaw - a.yaw) * fraction
    let source = a.at.mix(b.at, fraction).add(point3(1.02m, 0.047m, 1.45m).rotated(rotation))
    let lateral = 2.1m + 4.3m * seeded(833, i)
    let launch = point3(lateral, 0m, -3.4m + seeded(387, i) * 2.43m).rotated(rotation)
    let up = 1.49m + seeded(372, i) * 4.27m
    let scale = 0.34 + seeded(445, i) * 1.13
    var mesh = dew
    if i % 9 == 0 { mesh = grit }
    var keys: List<PoseKey> = []
    for k in range(6) {
        let age = k * 0.052
        let at = source.add(launch.scale(age / (1 + age * 0.45))).add(point3(0m, age * (up - age * 4.90m), 0m))
        var size = scale
        if k == 0 || k == 5 { size = 0.001 }
        keys = keys.append(poseKey(born + k * 52ms, at, k * 75deg, size, roll = k * 52deg))
    }
    return object3d("droplet-" + text(i), mesh, source).motion(keys)
}
pub fn runShot(splash: Bool = false) -> Clip {
    var cast = runners
    if splash { cast = runners.concat(range(68).map(i => sprayDetail(i))) }
    return sceneShot(runScene(cast, lineUp), duration)
        .withViews([viewKey(0s, lineUp), viewKey(1.32s, sweep, "linear"),
            viewKey(1.77s, low, "linear"), viewKey(2.56s, catchUp, "linear"), viewKey(duration, release, "linear")], "curved")
        .mountedOn("bw-camera-rail").aimedAt("bw-car", 0.49m, 29ms)
        .withShadowSphere("bw-wheel-fl", tireRadius).withShadowSphere("bw-wheel-fr", tireRadius)
        .withShadowSphere("bw-wheel-rl", tireRadius).withShadowSphere("bw-wheel-rr", tireRadius)
        .withShadowSphere("bw-guard-0", 1.02m).withShadowSphere("bw-guard-1", 1.03m)
        .withShadowSphere("bw-guard-2", 1.03m).withShadowSphere("bw-guard-3", 1.02m)
        .withPanel(point3(4.1m, 2.4m, 3.7m), point3(0m, 0.52m, 0m),
            4.5m, 2.6m, "#e1edff", 3.4, space = "target")
        .withPanel(point3(-2.1m, 2.8m, 4.3m), point3(0m, 0.57m, 0m),
            3.9m, 1.6m, "#fce6d3", 2.2, space = "target")
        .withLens(0.032m, samples = 8, blades = 7, smooth = false, sampling = "joint")
        .focusedOn("bw-wheel-rr", 0.33m).withShutter(152deg)
}

pub video BlackwaterRun { sequence [runShot().trim(0s, 3.6s).shot("blackwater-run")] }

// Stay on the same side of the coupe and cut at 0.9 s on the source clock.
// A faster second shot lets the car pull away out of the bend.
pub video BlackwaterRS {
    let master = runShot()
    let approach = perspective(point3(0.62m, 1.28m, -6.22m), zero, 35deg).rolled(1.9deg)
    let flank = perspective(point3(3.92m, 1.59m, -3.94m), zero, 37deg).rolled(-2.4deg)
    let lead = master.trim(0s, 0.9s).moveView(approach, flank, "linear")
        .mountedOn("bw-driver").aimedAt("bw-car", 0.75m, 18ms)
        .focusedOn("bw-wheel-fr", 0.48m)
        .withPanel(point3(-4.2m, 2.85m, 2.1m), point3(0m, 0.57m, 0m),
            4.63m, 1.47m, "#d0e6ff", 5.8, space = "target")
        .withPanel(point3(0.70m, 2.45m, -3.7m), point3(0m, 0.32m, 0m),
            3.35m, 0.73m, "#ffdfab", 4.5, space = "target")
        .graded(1.23, "aces").withBloom(0.19, 0.91)
        .retime(3, 5).shot("approach")
    let chase = master.trim(0.9s, 3.6s).retime(3, 4).shot("pursuit")
    sequence [lead, chase]
}

// Rest pose for inspection and interchange. The film drives each wheel independently.
pub const BlackwaterCoupe = merge([raceCar,
    runRim.at(-0.92m, tireRadius, -1.28m).namespaceParts("rs-front-left"),
    runRim.at(0.92m, tireRadius, -1.28m).namespaceParts("rs-front-right"),
    runRim.at(-0.92m, tireRadius, 1.28m).namespaceParts("rs-rear-left"),
    runRim.at(0.92m, tireRadius, 1.28m).namespaceParts("rs-rear-right")
])
