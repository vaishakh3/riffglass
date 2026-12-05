use "kit.rg"

const wheelRadius: Length = control(0.29m, min = 0.20m, max = 0.45m, step = 0.01m,
    label = "Wheel radius", description = "Sets the wheel size shared by the rover assets, play builds, and authored shots.")
const roadWidth = 5.8m
const Scout = scout(radius = wheelRadius)
const ScoutGame = scout(radius = wheelRadius, sides = 8)
const ScoutRig = rigidRig("scout", [socket3d("roof", point3(0m, 0.62m, 0.12m))])
const Gate = arch(roadWidth, 2.1m)
const Sunset = track(gates = [3m, 6m, 9m, 15m, 21m], width = roadWidth, finish = 24m, seed = 718)

event CheckpointPassed(racer: EntityId, number: Int)

record GateCrossing(entered: Int, expected: Int)
enum GateDecision { Ignore, Count(number: Int) }

fn decide(crossing: GateCrossing) -> GateDecision {
    if crossing.entered == crossing.expected {
        return GateDecision.Count(crossing.entered)
    }
    return GateDecision.Ignore()
}

on EnterTrigger(racer: EntityId, number: Int, next: Int) {
    match decide(GateCrossing(number, next)) {
        Ignore {}
        Count(passed) { emit CheckpointPassed(racer, passed) }
    }
}

game TimeTrial3D = rally(Scout, Sunset, EnterTrigger, gameMesh = ScoutGame, arch = Gate).withRig(ScoutRig)
game TimeTrial2D = rally(Scout, Sunset, EnterTrigger, view = "top", gameMesh = ScoutGame, arch = Gate).withRig(ScoutRig)

input race = takeFile("takes/final.take")

video CheckpointShot {
    let racer = race.entity("Scout")
    let pass = race.events<CheckpointPassed>()
        .where(e => e.racer == racer.id && e.number == 3)
        .exactlyOne()
    let clip = race.window(pass.time - 1s, pass.time + 2s)
    sequence [clip.withCamera(follow(racer, distance = 4m, angle = -22deg))]
}

video CheckpointRefresh {
    let racer = race.entity("Scout")
    let pass = race.events<CheckpointPassed>().where(e => e.racer == racer.id && e.number == 3).exactlyOne()
    let updated = race.rebind(racer, Scout, ScoutRig)
    let clip = updated.window(pass.time - 1s, pass.time + 2s)
    sequence [clip.withCamera(follow(racer, distance = 6m, angle = -18deg, socket = "roof"))]
}

// Cut from whichever run is in takes/final.take. `riffglass capture TimeTrial3D --input drive.json` records the run that weaves and boosts.
video Trailer {
    let racer = race.entity("Scout")
    let third = race.events<CheckpointPassed>().where(e => e.number == 3).exactlyOne()
    let last = race.events<CheckpointPassed>().where(e => e.number == 5).exactlyOne()
    let launch = race.window(0s, 2s)
    let slalom = race.window(1s, 4s)
    let gate = race.window(third.time - 0.5s, third.time + 0.5s)
    let sprint = race.window(third.time + 0.5s, third.time + 2s)
    let flank = race.window(last.time - 1.5s, last.time)
    let finish = race.window(last.time, last.time + 1.25s)
    sequence [
        card("Rover Rally", "SCOUT / SUNSET CIRCUIT", 3s),
        showcase(Scout, 5s).withCaption("SCOUT / CINEMATIC MESH"),
        launch.withCameras([cameraKey(0s, follow(racer, distance = 2.6m, angle = 4deg)), cameraKey(2s, follow(racer, distance = 5m, angle = 14deg), "out")]).shot("launch"),
        slalom.withCameras([cameraKey(0s, follow(racer, distance = 8m, angle = 38deg)), cameraKey(3s, follow(racer, distance = 4.2m, angle = 8deg), "out")]).shot("slalom"),
        gate.retime(1, 3).withCamera(follow(racer, distance = 3.7m, angle = -30deg)).withCaption("CHECKPOINT THREE / CLEAR").shot("checkpoint"),
        sprint.withCamera(follow(racer, distance = 3.2m, angle = 10deg)),
        flank.withCamera(follow(racer, distance = 6m, angle = 25deg)),
        finish.retime(1, 2).withCameras([cameraKey(0s, follow(racer, distance = 4.8m, angle = -20deg)), cameraKey(2.5s, follow(racer, distance = 9m, angle = 24deg))]).withCaption("FINISH").shot("pull-back"),
        showcase(ScoutGame, 4.5s).withCaption("SCOUT / GAME MESH"),
        card("One more run?", "RIFFGLASS", 4s)
    ]
}

export Scout to "assets/scout.glb"
export ScoutGame to "assets/scout-game.glb"
export Gate to "assets/arch.glb"
export TimeTrial2D to "play/rally-2d.html"
export TimeTrial3D to "play/rally-3d.html"
export CheckpointShot to "film/checkpoint.mp4" at 30fps
export CheckpointRefresh to "film/checkpoint-refresh.mp4" at 30fps
export Trailer to "film/trailer.mp4" at 30fps
