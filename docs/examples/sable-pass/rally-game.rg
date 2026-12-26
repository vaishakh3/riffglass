use "car.rg"
use "forest.rg"
use "spray.rg"

// Distance follows the road towards -Z. Speeds are in metres per second.
const tickRate = 24
const startZ = 34m
const finishZ = -44m
const distanceToFinish = (startZ - finishZ) / 1m
const roadLimit = 2.45
const coastTicks = 24

record Drive(
    tick: Int = 0, distance: Float = 0, offset: Float = 0, lateral: Float = 0,
    speed: Float = 8, heading: Angle = 0deg, finishTick: Int = -1, finishSeconds: Float = 0,
    spray: List<TireSpraySource> = []
)
pub event FinishLine(seconds: Float, fraction: Float)

fn location(distance: Float, offset: Float) -> Point3 {
    return roadAt(startZ - distance * 1m, offset * 1m)
}

system drive(s: Drive, input: WorldInput) -> Drive {
    let tick = s.tick + 1
    var target = 15.0
    if input.up { target = 24.0 }
    if input.down { target = 8.0 }
    if s.finishTick >= 0 { target = 0 }
    var steer = 0.0
    if s.finishTick < 0 {
        if input.left { steer = steer - 1 }
        if input.right { steer = steer + 1 }
    }

    let grip = 1 - 0.35 * clamp((abs(s.offset) - 1.65) / (roadLimit - 1.65), 0, 1)
    let speed = lerp(s.speed, target * grip, 0.09)
    let lateral = lerp(s.lateral, steer * speed * 0.30, 0.23)
    let offset = clamp(s.offset + lateral / tickRate, -roadLimit, roadLimit)
    let distance = s.distance + speed / tickRate
    let from = location(s.distance, s.offset)
    let at = location(distance, offset)
    let heading = s.heading + angleDelta(s.heading, from.yawTo(at)) * 0.28
    let spray = pushTireSpray(s.spray, TireSpraySource(at, heading, speed), tickRate)
    var finishTick = s.finishTick
    var finishSeconds = s.finishSeconds
    if finishTick < 0 && distance >= distanceToFinish {
        let fraction = (distanceToFinish - s.distance) / (distance - s.distance)
        finishTick = tick
        finishSeconds = (s.tick + fraction) / tickRate
        emit FinishLine(finishSeconds, fraction)
    }
    return Drive(tick, distance, offset, lateral, speed, heading, finishTick, finishSeconds, spray)
}

const finishMarker = merge([
    box(0.13m, 1.45m, 0.13m).at(0m, 0.725m, 0m).paint("#da6938").material(0, 0.53),
    box(0.145m, 0.16m, 0.145m).at(0m, 1.12m, 0m).paint("#fff0d0").material(0, 0.27, "#ffa864", 0.45),
    box(0.145m, 0.16m, 0.145m).at(0m, 0.83m, 0m).paint("#fff0d0").material(0, 0.27, "#ffa864", 0.45)
])
const finishPosts = [
    object3d("finish-left", finishMarker, roadAt(finishZ, -3.12m)),
    object3d("finish-right", finishMarker, roadAt(finishZ, 3.12m))
]

fn rollingWheels(distance: Float, steer: Angle) -> List<Node3D> {
    let spin = (distance * 1m / tireRadius) * -57.295779513deg
    return [
        object3d("wheel-fl", rallyWheel, point3(-0.92m, tireRadius, -1.28m), "rally-car", yaw = steer, pitch = spin),
        object3d("wheel-fr", rallyWheel, point3(0.92m, tireRadius, -1.28m), "rally-car", yaw = steer, pitch = spin),
        object3d("wheel-rl", rallyWheel, point3(-0.92m, tireRadius, 1.28m), "rally-car", pitch = spin),
        object3d("wheel-rr", rallyWheel, point3(0.92m, tireRadius, 1.28m), "rally-car", pitch = spin)
    ]
}

fn draw(s: Drive) -> Scene3D {
    let at = location(s.distance, s.offset)
    let heading = location(s.distance, 0).yawTo(location(s.distance + 1, 0))
    let grade = location(s.distance, 0).pitchTo(location(s.distance + 1, 0))
    let chase = at.add(point3(0m, 2.21m, 5.47m).rotated(heading))
    let look = at.add(point3(0m, 0.79m, -2.1m).rotated(heading))
    let view = perspective(chase, look, 52deg).rolled(s.lateral * -0.42deg)
    let spray = tireSprayAt(s.tick, tickRate, s.spray, halfTrack = 0.92m, rearAxle = 1.28m)
    let car = object3d("rally-car", rallyBody, at, yaw = s.heading, pitch = grade, roll = s.lateral * -0.60deg)
    let wheels = rollingWheels(s.distance, s.lateral * -3deg)
    return passScene([car].concat(finishPosts).concat(wheels).concat(spray), view)
}

fn panel(s: Drive) -> List<HudItem> {
    var seconds = s.tick / tickRate
    if s.finishTick >= 0 { seconds = s.finishSeconds }
    return [
        hudText("STAGE   /   01", 0.04, 0.054, 12px, "#ffb873"),
        hudText(text(seconds, 2) + " s", 0.04, 0.10, 22px, "#f5f0e4"),
        hudText(text(s.speed * 3.6, 0) + " km/h", 0.96, 0.10, 18px, "#f5f0e4", "right"),
        hudBar(clamp(s.distance / distanceToFinish, 0, 1), 0.04, 0.155, 0.18, 0.010, "#ffb873", "#172522")
    ]
}

fn result(s: Drive) -> Option<GameResult> {
    if s.finishTick < 0 || s.tick - s.finishTick < coastTicks { return Option.None() }
    return Option.Some(gameResult("Stage complete", "Finish line crossed", s.finishSeconds, "s", 2, lower = true))
}

const cover = draw(Drive())
pub game SableTrial {
    initial = Drive(heading = location(0, 0).yawTo(location(1, 0)))
    step = drive
    draw = draw
    hud = panel
    result = result
    presentation = titleScreen("Sable Pass", "Wet forest   /   timed stage", "#ffb873", cover, "Drive")
    tickRate = 24
    saveVersion = 1
    instructions = "Hold Up to accelerate, Down to brake, and Left or Right to steer. The shoulders slow you down. Cross the last pair of posts to set a time."
}

input recorded = takeFile("takes/sable-trial.take")
fn tracking(eye: Point3, lens: Angle) -> View3D {
    return perspective(eye, point3(0m, 0.65m, 0m), lens)
}

fn replayCut(chase: View3D, approach: View3D, departure: View3D) -> List<Clip> {
    let finish = recorded.events<FinishLine>().exactlyOne()
    let cut = finish.timeAt(finish.fraction)
    let pursuit = recorded.window(0s, cut).interpolated()
        .withView(chase)
        .travelingWith("rally-car").aimedAt("rally-car", 0.67m)
        .shot("pursuit")
    let exit = recorded.window(cut, cut + 750ms).interpolated()
        .withViews([viewKey(0s, approach), viewKey(750ms, departure)])
        .travelingWith("rally-car").aimedAt("rally-car", 0.67m)
        .shot("finish")
    return [pursuit, exit]
}

pub video SableReplay {
    sequence replayCut(
        tracking(point3(-0.90m, 1.49m, 5.1m), 49deg),
        tracking(point3(2.78m, 0.88m, -4.05m), 48deg),
        tracking(point3(3.89m, 1.64m, -2.16m), 50deg)
    )
}

pub video SableReplayPortrait {
    // Back up on the narrow canvas and keep closer to the road axis in the finish.
    sequence replayCut(
        tracking(point3(-0.20m, 2.48m, 9.4m), 53deg),
        tracking(point3(2.32m, 1.48m, -8.8m), 49deg),
        tracking(point3(3.73m, 1.95m, -7.8m), 50deg)
    )
}
