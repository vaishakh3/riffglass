use "blackwater.rg"
use "car.rg"
use "spray.rg"

input tempestCar: Mesh = meshFile("blackwater-assets/stage-car.glb")
input tempestWheel: Mesh = meshFile("blackwater-assets/stage-wheel.glb")

const companion = tempestCar.paintPart("body", "#69f4e0")
const tire = tempestWheel.scale(tireRadius / 0.335m, tireRadius / 0.335m, tireRadius / 0.335m)
const tickRate = 60
const cutTick = 240
const lampPower: Float = control(27, min = 0, max = 128, step = 1,
    label = "Tempest headlight power", description = "Photometric gain applied to the moving beams in the storm take.")

record TempestState(tick: Int = 0, leadTrail: List<TireSpraySource> = [], escortTrail: List<TireSpraySource> = [])
record TempestCarPose(source: TireSpraySource, distance: Length, steer: Angle, bank: Angle)
record TempestCamera(eye: Point3, view: View3D)

fn openingTurn(seconds: Float) -> Float {
    return smoothstep((seconds - 1.32) / 0.96) * (1 - smoothstep((seconds - 2.58) / 0.91))
}

fn contactHeight(at: Point3, yaw: Angle) -> Length {
    var sum = 0m
    for side in [-0.92m, 0.92m] {
        for axle in [-1.28m, 1.28m] {
            let corner = at.add(point3(side, 0m, axle).rotated(yaw))
            sum = sum + blackwaterHeight(corner.x, corner.z)
        }
    }
    return sum / 4 - 0.009m
}

fn tempestPosition(tick: Int, tail: Bool) -> Point3 {
    let seconds = tick / tickRate
    let run = (14.3 * seconds + 0.19 * seconds * seconds) * 1m
    let turn = openingTurn(seconds)
    if tail {
        let gap = 9.1m - 1.38m * smoothstep((seconds - 3.1) / 1.6)
        return blackwaterRoad(31m - run + gap, -0.95m + 2.05m * turn)
    }
    return blackwaterRoad(31m - run, 0.72m - 1.90m * turn + 0.24m * sin(tick * 1.37deg))
}

fn tempestPose(tick: Int, tail: Bool) -> TempestCarPose {
    let at = tempestPosition(tick, tail)
    let motion = tempestPosition(tick - 1, tail).yawTo(tempestPosition(tick + 1, tail))
    let turn = openingTurn(tick / tickRate)
    var slip = -14deg * turn * sin(tick * 2.1deg)
    if tail { slip = 6deg * turn }
    let ahead = motion + slip
    let height = contactHeight(at, ahead)
    let start = tempestPosition(0, tail)
    return TempestCarPose(
        TireSpraySource(point3(at.x, height, at.z), ahead, 14.3 + 0.38 * tick / tickRate),
        start.z - at.z, -slip * 0.67, slip * 0.18)
}

system tempestStep(state: TempestState, input: WorldInput) -> TempestState {
    let tick = state.tick + 1
    return TempestState(tick,
        pushTireSpray(state.leadTrail, tempestPose(tick, false).source, tickRate),
        pushTireSpray(state.escortTrail, tempestPose(tick, true).source, tickRate))
}

fn runningWheel(id: String, pose: TempestCarPose, x: Length, z: Length, front: Bool) -> Node3D {
    let at = pose.source.at.add(point3(x, 0m, z).rotated(pose.source.heading))
    let rest = point3(at.x, blackwaterHeight(at.x, at.z) + tireRadius - 0.006m, at.z)
    var steering = 0deg
    if front { steering = pose.steer }
    return object3d(id, tire, rest, yaw = pose.source.heading + steering,
        pitch = -57.295779513deg * (pose.distance / tireRadius))
}

fn wheelsFor(id: String, pose: TempestCarPose) -> List<Node3D> {
    return [
        runningWheel(id + "-fl", pose, -0.92m, -1.28m, true),
        runningWheel(id + "-fr", pose, 0.92m, -1.28m, true),
        runningWheel(id + "-rl", pose, -0.92m, 1.28m, false),
        runningWheel(id + "-rr", pose, 0.92m, 1.28m, false)
    ]
}

fn lights(scene: Scene3D, pose: TempestCarPose, color: String, gain: Float) -> Scene3D {
    var view = scene
    for side in [-1, 1] {
        let light = pose.source.at.add(point3(side * 0.49m, 0.675m, -2.19m)
            .rotated(pose.source.heading, 0deg, pose.bank))
        let aim = pose.source.at.add(point3(side * 1.17m, -1.02m, -20m)
            .rotated(pose.source.heading, 0deg, pose.bank))
        view = view.withSpot(light, aim, color, lampPower * gain, 41m, 20deg, 0.73, 0)
    }
    return view
}

fn stormSkyFinish() -> Surface {
    let u = fieldInput("u")
    let latitude = fieldInput("v").scale(-1, 0.5)
    let sheets = noiseField(u.scale(4.6), latitude.scale(13), 314)
    let knots = noiseField(u.scale(15), latitude.scale(39), 53)
    let coverage = sheets.scale(0.78).add(knots.scale(0.22)).smoothstep(0.29, 0.76)
    let stack = colorField("#304656").mix(colorField("#78858b"), coverage)
    return surface(colorField("#a2b1b5").mix(stack, latitude.smoothstep(-0.025, 0.31)))
}
input overcast: Texture = bakeSurface(stormSkyFinish(), 256)

const poolCenter = blackwaterRoad(5m)
fn puddle(i: Int) -> Mesh {
    let lane = 3.7m * (seeded(71, i) - 0.5)
    let z = 6.2m + (seeded(470, i) - 0.5) * 9.3m
    let at = blackwaterRoad(z, lane)
    let f = noiseField(fieldInput("x").scale(3.8), fieldInput("z").scale(3.2), 846).scale(2, -1)
    return disk(0.18m + 0.26m * seeded(621, i), 19)
        .scale(0.7 + seeded(416, i) * 0.65, 1, 1.35 + seeded(305, i) * 1.25)
        .warped(0.09m, f, fieldValue(0), f.scale(0.34))
        .at(at.x - poolCenter.x, 0m, at.z - poolCenter.z)
}
const water = merge(range(13).map(i => puddle(i))).paint("#2d3335").material(0.08, 0.19)
    .reflecting(3.9px).castsShadow(false)
const pools = object3d("tempest-pools", water, poolCenter.add(point3(0m, 0.028m, 0m)))

const singleRain = cylinder(0.0013m, 0.088m, 6).rotate(0deg, 0deg, -18deg)
    .paint("#aebec4").material(0.02, 0.45, "#bed5dc", 0.39).opacity(0.48).castsShadow(false)
// Moving scattered clusters fill the air between the tracking camera
// and the distant car. Offset the streaks in all three dimensions.
fn shower(i: Int) -> Mesh {
    let h = 0.46 + 0.73 * seeded(162, i)
    return singleRain.scale(h, h, h)
        .rotate(0deg, 0deg, (seeded(147, i) - 0.5) * 8deg)
        .at((seeded(84, i) - 0.5) * 3.8m, (seeded(149, i) - 0.5) * 2.3m, (seeded(287, i) - 0.5) * 1.18m)
}
const drizzle = merge(range(11).map(i => shower(i)))
const nearRain = cylinder(0.0015m, 0.16m, 6).rotate(0deg, 0deg, -24deg)
    .paint("#dfe7e8").material(0.02, 0.24, "#bcd7e9", 0.62).opacity(0.35).castsShadow(false)

fn sprayFleck(i: Int) -> Mesh {
    return sphere((0.0035 + 0.0045 * seeded(451, i)) * 1m, 6)
        .scale(0.78, 0.59, 2.4)
        .at((seeded(422, i) - 0.5) * 0.32m,
            (seeded(920, i) - 0.42) * 0.22m,
            (seeded(17, i) - 0.5) * 0.47m)
}

const wheelWater = merge(range(21).map(i => sprayFleck(i))).smooth()
    .paint("#c3d5da").material(0.05, 0.42, "#b4c8d0", 0.12).opacity(0.56).castsShadow(false)

fn wheelWake(id: String, tick: Int, trail: List<TireSpraySource>) -> List<Node3D> {
    var spray: List<Node3D> = []
    var birth = tick - trail.length() + 1
    for source in trail {
        let age = (tick - birth) / tickRate
        for side in [-1, 1] {
            if (birth + side + 1) % 3 == 0 && age < 0.31 {
                let spread = (1.30 + seeded(332, birth) * 1.85) * age
                let height = max(0.02, 0.082 + (1.75 + seeded(16, birth) * 1.65) * age - 4.9 * age * age)
                let carry = 1.46 - (3.2 + seeded(837, birth) * 1.9) * age
                let at = source.at.add(point3(side * (0.92 + spread) * 1m, height * 1m, carry * 1m)
                    .rotated(source.heading))
                let gain = max(0.02, min(1, age * 26) * min(1, (0.31 - age) * 10))
                spray = spray.append(object3d(id + "-spray-" + text(birth) + "-" + text(side), wheelWater, at,
                    yaw = source.heading + side * 26deg, pitch = 23deg - age * 130deg, scale = gain * (0.68 + age * 4)))
            }
        }
        birth = birth + 1
    }
    return spray
}

fn rain(camera: Point3, direction: Float, clock: Float, i: Int) -> Node3D {
    let cycle = clock * (1.39 + seeded(879, i) * 0.37) + seeded(623, i)
    let fall = cycle - roundDown(cycle)
    let travel = seeded(733, i) - camera.z / 19m
    let distance = 1.12m + 19m * (travel - roundDown(travel))
    let drift = (seeded(512, i) - 0.5) * (distance * 0.62 + 2.8m) + (fall - 0.5) * 1.63m
    let height = 3.8m - fall * 5.4m
    var mesh = drizzle
    if i % 11 == 0 { mesh = nearRain }
    return object3d("tempest-rain-" + text(i), mesh,
        camera.add(point3(drift, height, direction * distance)),
        yaw = seeded(190, i) * 38deg - 19deg, scale = 0.67 + seeded(98, i) * 0.89)
}

fn trackingView(tick: Int, lead: Point3, follow: Point3) -> TempestCamera {
    let t = tick / tickRate
    let move = smoothstep((t - 0.32) / 2.06)
    let recover = smoothstep((t - 2.6) / 1.35)
    let road = blackwaterRoad(lead.z - (9.31m - move * 3.33m + recover * 1.71m),
        -3.48m + move * 1.52m - recover * 0.46m)
    let eye = road.add(point3(0m, 1.32m - 0.60m * move + 0.18m * recover, 0m))
    let look = lead.mix(follow, 0.15 + 0.07 * recover).add(point3(0.13m, 0.86m, 0m))
    return TempestCamera(eye, perspective(eye, look, 36deg + 4.5deg * move)
        .rolled(-2.1deg + 3.7deg * move - 2.3deg * recover))
}

fn exitView(tick: Int, lead: Point3) -> TempestCamera {
    let seconds = tick / tickRate - cutTick / tickRate
    let verge = blackwaterRoad(-26.5m, 3.99m)
    let eye = verge.add(point3(0m, 0.68m + 0.5m * smoothstep(seconds / 1.45), 0m))
    let reading = blackwaterRoad(-39m, 0.28m)
    let aim = lead.mix(reading, 0.65 * smoothstep(seconds / 1.89))
        .add(point3(0m, 0.89m, -2.15m * smoothstep(seconds / 1.2)))
    return TempestCamera(eye, perspective(eye, aim, 53deg - 9deg * smoothstep(seconds / 1.86)).rolled(-1.6deg))
}

const markerBody = roundedBox(0.092m, 1.15m, 0.11m, 0.01m).paint("#7d7f6b")
const markerTop = box(0.093m, 0.11m, 0.112m).at(0m, 0.37m, 0m).paint("#ca562c")
    .material(0.12, 0.40, "#b62f18", 0.23)
const post = merge([markerBody, markerTop]).at(0m, 0.54m, 0m)
fn vergePost(i: Int) -> Node3D {
    let side = (i % 2) * 2 - 1
    let z = 23m - roundDown(i / 2) * 5.15m
    return object3d("tempest-marker-" + text(i), post, blackwaterRoad(z, side * 3.17m))
}
// Leave a gap in the delineators where the roadside lens follows the exit.
const signs = range(21).map(i => vergePost(i)).concat(range(8).map(i => vergePost(i + 22)))

fn drawTempest(state: TempestState) -> Scene3D {
    let a = tempestPose(state.tick, false)
    let b = tempestPose(state.tick, true)
    var view = trackingView(state.tick, a.source.at, b.source.at)
    var direction = 1.0
    var beams = 1.0
    if state.tick >= cutTick {
        view = exitView(state.tick, a.source.at)
        direction = -1
        beams = 0.88
    }
    let lead = object3d("tempest-lead", tempestCar, a.source.at, yaw = a.source.heading, roll = a.bank)
    let follow = object3d("tempest-escort", companion, b.source.at, yaw = b.source.heading, roll = b.bank)
    let curtains = range(144).map(i => rain(view.eye, direction, state.tick / tickRate, i))
    let body = [lead, follow, pools].concat(wheelsFor("tempest-lead", a)).concat(wheelsFor("tempest-escort", b))
        .concat(signs).concat(wheelWake("tempest-lead", state.tick, state.leadTrail))
        .concat(wheelWake("tempest-escort", state.tick, state.escortTrail)).concat(curtains)

    // The cool sky fills the wet road and the red vinyl stays visible
    // as the two pairs of headlight beams turn toward the camera.
    let landscape = runScene(body, view.view, reducedForest = true)
        .lit(point3(-5.1m, 6.2m, 14.5m), "#a9c1d5", 0.83, "#bfccd5", 0.51)
        .withGround("#343637").withShadows(0.86).withShadowMaps(1024, 2)
        .withSkyImage(overcast, 0.48, true, shownAt = 0.73)
        .withFog("#657b89", 19m, 91m, "linear", "smooth")
        .withMist(46m, "#d3e3e7", 0.34, 32, 0.25m, 3.8m)
        .withBloom(0.19, 1.12).graded(1.11, "aces")
        .withShadowSphere("tempest-lead-fl", tireRadius * 0.89, 0.83)
        .withShadowSphere("tempest-lead-fr", tireRadius * 0.89, 0.83)
        .withShadowSphere("tempest-lead-rl", tireRadius * 0.89, 0.83)
        .withShadowSphere("tempest-lead-rr", tireRadius * 0.89, 0.83)
    return lights(lights(landscape, a, "#e2f2ff", beams), b, "#fff0d5", beams * 0.78)
}

pub game TempestRun {
    initial = TempestState()
    step = tempestStep
    draw = drawTempest
    tickRate = 60
    saveVersion = 1
}

input tempestTake = takeFile("takes/tempest.take")
pub fn tempestOpening() -> Clip {
    // Interpolate the cars and tracking move while holding the last eye
    // when the recorded camera jumps to the verge across the hard cut.
    return tempestTake.window(350ms, 4s).interpolated(maxDistance = 1.5m).withShutter(164deg).shot("storm-approach")
}
pub fn tempestExit() -> Clip {
    return tempestTake.window(4s, 6350ms).interpolated(maxDistance = 1.5m).withShutter(147deg).shot("storm-exit")
}
pub video Tempest { sequence [tempestOpening(), tempestExit()] }
