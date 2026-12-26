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

fn railPose(i: Int) -> PoseKey {
    let z = 26m - i * 1.644m
    let road = blackwaterRoad(z)
    return poseKey(120ms * i, road, blackwaterRoad(z + 0.7m).yawTo(blackwaterRoad(z - 0.7m)))
}
const rail = group3d("bw-camera-rail", zero).motion(range(31).map(i => railPose(i)))
const spray = cinematicTireSpray(range(30).map(i => TireSprayKey(120ms * i, placement(i))),
    seed = 392, cameraOffset = point3(3.43m, 1.45m, 5.30m))

fn trackPool() -> Node3D {
    let at = blackwaterRoad(4.2m, 0.88m)
    let x = fieldInput("x")
    let z = fieldInput("z")
    let warp = noiseField(x.scale(3), z.scale(4), 733).scale(2, -1)
    let contour = disk(0.90m, 68).scale(0.82, 1, 2.28).warped(0.31m, warp, fieldValue(0), warp.scale(0.37))
    let water = contour.paint("#202b2c").material(0.07, 0.135).reflecting(1.2px).castsShadow(false)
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
