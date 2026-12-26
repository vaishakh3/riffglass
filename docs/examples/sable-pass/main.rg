use "corners.rg"
use "bead.rg"
use "tempest.rg"
use "blackwater.rg"
use "blackwater-macro.rg"
use "blackwater-shot.rg"
use "heritage-car.rg"
use "heritage-cabin.rg"
use "storm.rg"
use "car.rg"
use "forest.rg"
use "macro.rg"
use "rally-game.rg"
use "spray.rg"

const zero = point3(0m, 0m, 0m)
const length = 6s
const start = 34m
const advance = 1.625m

fn line(i: Int) -> TireSpraySource {
    let z = start - advance * i
    let offset = 0.96m * sin(8.8deg * i - 42deg)
    let heading = roadAt(z + 0.5m).yawTo(roadAt(z - 0.5m))
    let slip = 19deg * sin(7.5deg * (i - 22))
    return TireSpraySource(roadAt(z, offset), heading + slip, 13)
}

fn pose(i: Int) -> PoseKey {
    let source = line(i)
    return poseKey(125ms * i, source.at, source.heading,
        pitch = -0.85deg * cos(6.0deg * i), roll = -2.8deg * sin(7.5deg * (i - 22)))
}

const driver = group3d("driver", zero).motion(range(49).map(i => pose(i)))
const body = object3d("car", rallyBody, zero, parent = "driver")

fn tire(id: String, x: Length, z: Length, steer: Angle = 0deg) -> Node3D {
    let spin = -57.295779513deg * (13m / tireRadius)
    return object3d(id, rallyWheel, point3(x, tireRadius, z), parent = "driver", yaw = steer)
        .tumbling(spin)
}

const actors = [driver, body,
    tire("tire-fl", -0.92m, -1.28m, -6deg), tire("tire-fr", 0.92m, -1.28m, -6deg),
    tire("tire-rl", -0.92m, 1.28m), tire("tire-rr", 0.92m, 1.28m)]

const target = point3(-0.24m, 0.77m, -0.08m)
const first = perspective(point3(-5.85m, 1.94m, -5.6m), target, 37deg).rolled(-3deg)
const near = perspective(point3(-5.20m, 0.97m, -2.85m), target, 38deg).rolled(2deg)
const chase = perspective(point3(4.44m, 1.60m, 5.62m), point3(0.15m, 0.70m, -1.04m), 38deg).rolled(1.1deg)
const end = perspective(point3(2.72m, 2.45m, 7.35m), point3(-0.30m, 0.66m, -1.42m), 40deg).rolled(-1.7deg)
const spray = tireSprayTracks(range(48).map(i => TireSprayKey(125ms * i, line(i))), 0.92m, 1.28m)
const master = sceneShot(passScene(actors.concat(spray).append(passPuddle()), first), length)

video SablePass {
    let lead = master.trim(0s, 2.5s).moveView(first, near).mountedOn("driver")
        .withPanel(point3(-2.1m, 2.6m, 1.24m), point3(0m, 0m, -1.6m),
            3.85m, 1.27m, "#ffd1a0", 0.87, space = "target")
        .shot("lead")
    let tail = master.trim(2.5s, 6s).moveView(chase, end).mountedOn("driver")
        .withPanel(point3(2.82m, 1.28m, 2.65m), point3(0m, 0m, -1.1m),
            2.55m, 0.95m, "#d9e9f5", 0.7, space = "target")
        .shot("tail")
    sequence [lead, tail]
}
video SableMacro { sequence [rainMacro(SableCar).shot("rain-bead")] }

export SableCar to "models/sable-04.glb"
export SablePass to "film/sable-pass.mp4" at 24fps
export SableMacro to "film/sable-macro.mp4" at 24fps
export SableTrial to "play/sable-trial.html"
export SableReplay to "film/sable-replay.mp4" at 24fps
export SableReplayPortrait to "film/sable-replay-portrait.mp4" at 24fps

export HeritageCar to "models/sable-rs.glb"
export BlackwaterPursuit to "film/blackwater-pursuit.mp4" at 24fps
export BlackwaterOptics to "film/blackwater-optics.mp4" at 30fps
export SableStormRun to "play/sable-storm.html"
export SableStorm to "film/sable-storm.mp4" at 30fps

export glazedHeritageBody to "models/glazed-coupe.glb"

input fidelityBody: Mesh = meshFile("blackwater-assets/glazed-coupe.glb")
video BlackwaterFidelity {
    sequence [blackwaterPursuit(fidelityBody)
        .withShadowSphere("bw-wheel-fl", tireRadius).withShadowSphere("bw-wheel-fr", tireRadius)
        .withShadowSphere("bw-wheel-rl", tireRadius).withShadowSphere("bw-wheel-rr", tireRadius)
        .graded(0.83, "aces").withShutter(270deg)]
}
export BlackwaterFidelity to "film/blackwater-fidelity.mp4" at 60fps

video BlackwaterPursuit60 {
    sequence [blackwaterPursuit().withShutter(270deg)]
}
export BlackwaterPursuit60 to "film/blackwater-pursuit-60.mp4" at 60fps
export BlackwaterOpticsSoft to "film/blackwater-optics-soft.mp4" at 30fps
export BlackwaterRun to "film/blackwater-run.mp4" at 60fps
export BlackwaterCanopy to "film/blackwater-canopy.mp4" at 24fps
export BlackwaterRS to "film/blackwater-rs.mp4" at 60fps
export BlackwaterCoupe to "models/blackwater-rs.glb"

export BlackwaterContact to "film/blackwater-contact.mp4" at 60fps
export Bead to "film/bead.mp4" at 60fps
export BlackwaterRoll to "film/blackwater-roll.mp4" at 60fps
export TempestRun to "play/tempest.html"
export Tempest to "film/tempest.mp4" at 60fps
