use "car.rg"
use "heritage-car.rg"
use "blackwater.rg"
use "spray.rg"

// An overcast stage with lights drawn from the same poses as the vehicles.
const tickRate = 60
const roadSpeed = 13.8
const origin = point3(0m, 0m, 0m)
const headlightPower: Float = control(34, min = 0, max = 260, step = 2,
    label = "Headlight output", description = "Controls light scattered by the mist and incident light on the road.")

const nose = heritageBody
const sweepCar = rallyBody.paintPart("body", "#5a3633").paintPart("roof", "#beb9ad")
const lampCover = cylinder(0.105m, 0.12m, 18).rotate(90deg, 0deg, 0deg).smooth(38deg)
    .paint("#161f22").material(0.21, 0.32)
const lampGlass = cylinder(0.083m, 0.009m, 22).rotate(90deg, 0deg, 0deg).smooth(48deg)
    .paint("#eee8dc").material(0.08, 0.17, "#e7f4ff", 8.5).castsShadow(false)
fn pod() -> Mesh {
    var fixtures = [roundedBox(0.87m, 0.09m, 0.23m, 0.017m, 2).paint("#152022").material(0.21, 0.28)
        .at(0m, 0.93m, -1.63m)]
    for i in range(4) {
        let x = (i - 1.5) * 0.235m
        fixtures = fixtures.append(lampCover.at(x, 1.01m, -1.76m))
            .append(lampGlass.at(x, 1.01m, -1.827m))
    }
    return merge(fixtures)
}
const lightPod = pod()

record StormRun(tick: Int = 0, trail: List<TireSpraySource> = [])

fn leadZ(tick: Int) -> Length {
    return 18m - roadSpeed * (tick / tickRate) * 1m
}

fn chassisContact(at: Point3, heading: Angle) -> Point3 {
    var lowest = at.y
    for side in [-0.92m, 0.92m] {
        for axle in [-1.28m, 1.28m] {
            let wheel = at.add(point3(side, 0m, axle).rotated(heading))
            let road = blackwaterRoad(wheel.z)
            let contact = blackwaterRoad(wheel.z, wheel.x - road.x).y
            if contact < lowest { lowest = contact }
        }
    }
    return point3(at.x, lowest - 0.017m, at.z)
}

fn leadPose(tick: Int) -> TireSpraySource {
    let z = leadZ(tick)
    let line = blackwaterRoad(z, 0.45m + 0.24m * sin(tick * 1.9deg))
    let heading = blackwaterRoad(z + 0.62m).yawTo(blackwaterRoad(z - 0.62m)) - 6.7deg * sin(tick * 1.7deg)
    return TireSpraySource(chassisContact(line, heading), heading, roadSpeed)
}

fn sweeperPose(tick: Int) -> TireSpraySource {
    let z = leadZ(tick) + 8.9m
    let line = blackwaterRoad(z, -0.83m + 0.19m * cos(tick * 1.1deg))
    let heading = blackwaterRoad(z + 0.60m).yawTo(blackwaterRoad(z - 0.60m)) + 3.2deg * sin(tick * 1.1deg)
    return TireSpraySource(chassisContact(line, heading), heading, roadSpeed)
}

system stormStep(state: StormRun, input: WorldInput) -> StormRun {
    let tick = state.tick + 1
    return StormRun(tick, pushTireSpray(state.trail, leadPose(tick), tickRate))
}

// Lamps on each nose rotate with the chassis. Dropping the beam target under
// the nose sends the soft edge over the verge instead of levelling it at the sky.
fn stormBeam(scene: Scene3D, car: TireSpraySource, side: Float, power: Float, lampColor: String) -> Scene3D {
    let at = car.at.add(point3(side * 0.52m, 0.70m, -2.17m).rotated(car.heading))
    let aim = car.at.add(point3(side * 0.82m, -0.77m, -16m).rotated(car.heading))
    return scene.withSpot(at, aim, lampColor, power, 38m, 21deg, 0.68, 0)
}

fn wheelsFor(id: String, rim: Mesh, spin: Angle, steer: Angle) -> List<Node3D> {
    return [
        object3d(id + "-fl", rim, point3(-0.92m, tireRadius, -1.28m), id, yaw = steer, pitch = spin),
        object3d(id + "-fr", rim, point3(0.92m, tireRadius, -1.28m), id, yaw = steer, pitch = spin),
        object3d(id + "-rl", rim, point3(-0.92m, tireRadius, 1.28m), id, pitch = spin),
        object3d(id + "-rr", rim, point3(0.92m, tireRadius, 1.28m), id, pitch = spin)
    ]
}

fn stormCloud() -> Surface {
    let u = fieldInput("u")
    let latitude = fieldInput("v").scale(-1.0, 0.5)
    let low = noiseField(u.scale(3.2), latitude.scale(8), 826)
    let fine = noiseField(u.scale(8), latitude.scale(17), 167)
    let vapor = low.scale(0.72).add(fine.scale(0.21)).smoothstep(0.22, 0.78)
    let haze = latitude.smoothstep(0.0, 0.26)
    let highSky = colorField("#76868a").mix(colorField("#b5bfbd"), vapor)
    return surface(colorField("#b4c4c6").mix(highSky, haze))
}
input stormSky: Texture = bakeSurface(stormCloud(), 512)

// Several shallow films share one reflection plane. The broken silhouettes
// leave exposed aggregate between the glints.
const rippleX = fieldInput("x")
const rippleZ = fieldInput("z")
const wetWave = noiseField(rippleX.scale(4.0), rippleZ.scale(1.1), 822)
fn shallowRipple() -> Surface {
    let u = fieldInput("u")
    let v = fieldInput("v")
    let broad = noiseField(u.scale(21), v.scale(34), 47)
    let fine = noiseField(u.scale(75), v.scale(101), 481)
    let height = broad.scale(0.74).add(fine.scale(0.26))
    return surface(colorField("#585858").mix(colorField("#989898"), height))
}
input wetNormal: Texture = relief(bakeSurface(shallowRipple(), 128), 0.77)
fn stormPuddles() -> Node3D {
    let center = blackwaterRoad(3m, -0.24m)
    var pools: List<Mesh> = []
    for i in range(24) {
        let lateral = (seeded(447, i) - 0.5) * 5.0m
        let along = (seeded(475, i) - 0.5) * 20m
        let radius = 0.095m + seeded(417, i) * 0.21m
        let at = blackwaterRoad(center.z + along, lateral).subtract(center)
        let shape = disk(radius, 18).scale(0.84 + seeded(27, i), 1, 1.45 + 1.66 * seeded(741, i))
            .warped(0.16m, wetWave.scale(1.9, -0.92), fieldValue(0),
                noiseField(rippleX.scale(2.8), rippleZ.scale(3.3), 556).scale(1.9, -0.92))
            .rotate(0deg, 9deg * (seeded(729, i) - 0.5), 0deg)
            .at(at.x, 0m, at.z)
        pools = pools.append(shape)
    }
    let film = merge(pools).paint("#343b3c").material(0.006, 0.17)
        .withNormalMap(wetNormal, 0.76, 2).mirroring(19).castsShadow(false)
    return object3d("storm-puddles", film, center.add(point3(0m, 0.024m, 0m)))
}
const shallowWater = stormPuddles()

const rainStreak = cylinder(0.0020m, 0.082m, 6).rotate(0deg, 0deg, -22deg)
    .paint("#b9cbd0").material(0.11, 0.48, "#b8ccd6", 0.22).opacity(0.35).castsShadow(false)

fn stormRain(camera: Point3, tick: Int) -> List<Node3D> {
    return range(94).map(i => rainDrop(camera, tick, i))
}

fn rainDrop(camera: Point3, tick: Int, i: Int) -> Node3D {
    let travel = tick / tickRate
    let cycle = travel * 1.04 + seeded(870, i)
    let fall = cycle - roundDown(cycle)
    let x = (seeded(461, i) - 0.55) * 15m + fall * 1.6m
    let y = 3.7m - fall * 4.9m
    let depth = seeded(251, i) + travel * roadSpeed / 17.8
    let z = 0.95m + 17.8m * (depth - roundDown(depth))
    let amount = 0.51 + 0.93 * seeded(821, i)
    return object3d("storm-rain-" + text(i), rainStreak, camera.add(point3(x, y, z)),
        yaw = -7deg + 13deg * seeded(513, i), scale = amount)
}

fn stormDraw(state: StormRun) -> Scene3D {
    let driver = leadPose(state.tick)
    let sweeper = sweeperPose(state.tick)
    let z = leadZ(state.tick)
    let ahead = blackwaterRoad(z - 5.9m, -2.1m + 0.34m * sin(state.tick * 0.83deg))
    let camera = ahead.add(point3(0m, 0.53m + 0.028m * sin(state.tick * 3.5deg), 0m))
    let aim = driver.at.mix(sweeper.at, 0.20).add(point3(0.28m, 0.74m, 0m))
    let view = perspective(camera, aim, 46deg).rolled(1.8deg + 0.4deg * sin(state.tick * 1.3deg))

    let turn = -57.295779513deg * (roadSpeed * state.tick / tickRate * 1m / tireRadius)
    let steer = 4.7deg * sin(state.tick * 1.7deg)
    let lead = object3d("storm-lead", nose, driver.at, yaw = driver.heading, roll = steer * 0.18)
    let sweep = object3d("storm-sweeper", sweepCar, sweeper.at, yaw = sweeper.heading)
    let lamps = object3d("storm-pod", lightPod, origin, "storm-lead")
    let spray = tireSprayAt(state.tick, tickRate, state.trail, halfTrack = 0.92m, rearAxle = 1.28m)
    let nodes = [lead, sweep, lamps, shallowWater].concat(wheelsFor("storm-lead", heritageWheel, turn, steer))
        .concat(wheelsFor("storm-sweeper", rallyWheel, turn + 42deg, 0deg)).concat(spray).concat(stormRain(camera, state.tick))

    let scene = blackwaterSet(nodes, view, "#99a8ac")
        .lit(point3(3m, 8m, 12m), "#d7e2eb", 0.51, "#b2c4ce", 0.41)
        .withGround("#34423f").withShadows(0.84).withShadowMaps(1024, 2)
        .withShadowSphere("storm-lead-fl", tireRadius * 0.91, 0.78)
        .withShadowSphere("storm-lead-fr", tireRadius * 0.91, 0.78)
        .withSkyImage(stormSky, 0.16, true, shownAt = 1.04)
        .withMist(51m, "#d4e4e8", 0.36, 30, 0.14m, 2.0m)
        .withBloom(0.14, 1.35).graded(0.88, "aces")
    let leader = stormBeam(stormBeam(scene, driver, -1, headlightPower, "#e9f5ff"),
        driver, 1, headlightPower, "#e9f5ff")
    return stormBeam(stormBeam(leader, sweeper, -1, headlightPower * 0.66, "#fff0d4"),
        sweeper, 1, headlightPower * 0.66, "#fff0d4")
}

pub game SableStormRun {
    initial = StormRun()
    step = stormStep
    draw = stormDraw
    tickRate = 60
    saveVersion = 1
}

input stormTake = takeFile("takes/sable-storm.take")
pub video SableStorm {
    sequence [stormTake.window(450ms, 3450ms).interpolated().shot("storm")]
}
