asset Base() -> Mesh {
    return merge([
        box(8m, 0.96m, 6m).paint("#211c3a"),
        box(5m, 0.24m, 4m).at(0m, 0.6m, 0m).paint("#634989"),
        box(5.15m, 0.08m, 4.15m).at(0m, 0.48m, 0m).paint("#68f5db"),
        box(0.66m, 1.2m, 0.66m).at(0m, 1.25m, 0m).paint("#3e335c")
    ])
}

asset Lattice() -> Mesh {
    return merge([
        box(3.5m, 0.2m, 0.38m).at(0m, 0.65m, 0m).paint("#ddaddb"),
        box(3.5m, 0.2m, 0.38m).at(0m, -0.65m, 0m).paint("#ddaddb"),
        box(0.28m, 1.2m, 0.38m).at(-1.62m, 0m, 0m).paint("#975ac6"),
        box(0.28m, 1.2m, 0.38m).at(1.62m, 0m, 0m).paint("#975ac6"),
        box(1.08m, 0.86m, 0.85m).paint("#f89a69"),
        box(1.13m, 0.11m, 0.9m).paint("#feeabc")
    ])
}

asset Floor() -> Mesh {
    var pieces = [box(34m, 0.06m, 34m).at(0m, -0.55m, 0m).paint("#1e1a31")]
    for index in range(17) {
        let offset = (index - 8) * 2m
        pieces = pieces.append(box(34m, 0.02m, 0.018m).at(0m, -0.51m, offset).paint("#4d3e62"))
        pieces = pieces.append(box(0.018m, 0.02m, 34m).at(offset, -0.51m, 0m).paint("#4d3e62"))
    }
    return merge(pieces)
}

const far = perspective(point3(8m, 5.4m, 9m), point3(0m, 1.05m, 0m), fov = 43deg)
const nearHeight: Length = control(5.3m, min = 3m, max = 8m, step = 0.1m,
    label = "Orthographic height", description = "Sets how much of the installation the close shot can see.")
const near = orthographic(point3(-6m, 3.4m, 7m), point3(0m, 1.55m, 0m), height = nearHeight)
const pedestal = Base()
const lattice = Lattice()
const floorMesh = Floor()

fn installation(view: View3D) -> Scene3D {
    let rig = group3d("pivot", at = point3(0m, 2.28m, 0m)).motion([
        poseKey(0s, at = point3(0m, 2.28m, 0m), yaw = 330deg),
        poseKey(1s, at = point3(0m, 2.67m, 0m), yaw = 65deg, scale = 1.14),
        poseKey(2s, at = point3(0m, 2.38m, 0m), yaw = 170deg),
        poseKey(3s, at = point3(0m, 2.28m, 0m), yaw = 270deg)
    ], easing = "smooth")
    return scene3d([
        object3d("grid", floorMesh, at = point3(0m, 0m, 0m)),
        object3d("pedestal", pedestal, at = point3(0m, 0m, 0m)),
        object3d("rotor", lattice, at = point3(0m, 0m, 0m), parent = "pivot"),
        object3d("counter", lattice, at = point3(0m, 0m, 0m), parent = "pivot", yaw = 90deg, scale = 0.76),
        rig
    ], view, background = "#161120")
}

video KineticSignal {
    let reveal = sceneShot(installation(far), duration = 3s)
    let closeup = sceneShot(installation(near), duration = 3s).trim(750ms, 2750ms)
    sequence [reveal, closeup.withCaption("KINETIC SIGNAL")]
}

export KineticSignal to "film/kinetic-signal.mp4" at 30fps

record DockState(x: Length, z: Length, armed: Bool = false, won: Bool = false)
record DockStateV1(x: Int, z: Int, armed: Bool, won: Bool)

fn upgradeDockSave(old: DockStateV1) -> Result<DockState, String> {
    if old.x < -4 || old.x > 4 || old.z < -4 || old.z > 4 {
        return Result.Err("The saved cargo is outside the old deck.")
    }
    if old.x == 0 && (old.z != 1 || !old.armed) {
        return Result.Err("The saved cargo is inside the old barricade.")
    }
    return Result.Ok(DockState(old.x * 1m, old.z * 1m, old.armed, old.won))
}

event DockUnlocked()
event ModuleDocked(moveTick: Int)
sound DockPower = tone(265, 230ms, endHz = 530)
sound DockLock = tone(560, 310ms, endHz = 830)

system steerDock(state: DockState, input: WorldInput) -> DockState {
    if state.won { return state }
    var dx = 0m
    var dz = 0m
    if input.up { dz = -1m }
    else {
        if input.down { dz = 1m }
        else {
            if input.left { dx = -1m }
            else { if input.right { dx = 1m } }
        }
    }
    var space = closedBay
    if state.armed { space = openBay }
    let motion = space.moveBox(point3(state.x, 0.32m, state.z), cargoHalf, point3(dx, 0m, dz))
    var armed = state.armed
    if input.action {
        for id in space.overlapBox(motion.at, cargoHalf, mask = 4, sensors = true) {
            if id == "switch" { armed = true }
        }
    }
    var docked = false
    for id in motion.triggers {
        if id == "dock" { docked = true }
    }
    if armed && !state.armed {
        emit DockUnlocked()
        playSoundAt(DockPower, point3(-2m, 0m, 1m), radius = 36m)
    }
    if docked {
        emit ModuleDocked(input.tick)
        playSoundAt(DockLock, point3(3m, 0m, -2m), radius = 36m)
    }
    return DockState(motion.at.x, motion.at.z, armed, docked)
}

const bayView = orthographic(point3(9m, 10m, 12m), point3(0m, 0m, 0m), height = 11.6m)
const reviewView = perspective(point3(7m, 6m, 8m), point3(0.5m, 0m, 0m), fov = 57deg)
const bayDeck = merge([
    box(9m, 0.36m, 9m).at(0m, -0.27m, 0m).paint("#27243d"),
    box(9.15m, 0.14m, 9.15m).at(0m, -0.18m, 0m).paint("#7b6288")
])
const barricade = merge([
    box(0.34m, 0.65m, 4.95m).at(0m, 0.25m, -2.025m).paint("#774d7e"),
    box(0.34m, 0.65m, 2.95m).at(0m, 0.25m, 3.025m).paint("#774d7e"),
    box(0.38m, 0.06m, 4.95m).at(0m, 0.61m, -2.025m).paint("#c68fcb"),
    box(0.38m, 0.06m, 2.95m).at(0m, 0.61m, 3.025m).paint("#c68fcb")
])
const moduleMesh = merge([
    box(0.68m, 0.35m, 0.75m).at(0m, 0.24m, 0m).paint("#ffcb7d"),
    box(0.49m, 0.20m, 0.25m).at(0m, 0.48m, -0.09m).paint("#f9ecd2"),
    box(0.74m, 0.1m, 0.77m).at(0m, 0.08m, 0m).paint("#f08e5b")
])
const ModuleRig = rigidRig("cargo-module", [socket3d("handle", point3(0m, 0.58m, -0.09m))])
const dockPad = merge([
    box(0.92m, 0.05m, 0.92m).paint("#70efe2"),
    box(0.68m, 0.02m, 0.68m).at(0m, 0.03m, 0m).paint("#305f6c")
])
const armedPad = box(0.72m, 0.08m, 0.72m).paint("#84f5c6")
const unarmedPad = box(0.72m, 0.08m, 0.72m).paint("#b28af0")
const barrierGate = box(0.49m, 0.6m, 0.8m).at(0m, 0.3m, 0m).paint("#ff77a5")
const cargoHalf = point3(0.37m, 0.3m, 0.385m)
const bayBoxes = meshColliders("wall", barricade, point3(0m, 0m, 0m))
    .append(boxCollider("west", point3(-4.75m, 0.4m, 0m), point3(0.25m, 0.4m, 4.5m)))
    .append(boxCollider("east", point3(4.75m, 0.4m, 0m), point3(0.25m, 0.4m, 4.5m)))
    .append(boxCollider("north", point3(0m, 0.4m, -4.75m), point3(4.5m, 0.4m, 0.25m)))
    .append(boxCollider("south", point3(0m, 0.4m, 4.75m), point3(4.5m, 0.4m, 0.25m)))
    .append(boxCollider("switch", point3(-2m, 0.25m, 1m), point3(0.1m, 0.25m, 0.1m), layer = 4, sensor = true))
    .append(boxCollider("dock", point3(3m, 0.25m, -2m), point3(0.08m, 0.25m, 0.08m), layer = 4, sensor = true))
const openBay = collisionWorld(bayBoxes)
const closedBay = collisionWorld(bayBoxes.concat(meshColliders("gate", barrierGate, point3(0m, 0m, 1m))))

fn drawDock(state: DockState) -> Scene3D {
    var switchMesh = unarmedPad
    if state.armed { switchMesh = armedPad }
    var nodes = [
        object3d("deck", bayDeck, point3(0m, 0m, 0m)),
        object3d("background", floorMesh, point3(0m, -0.46m, 0m)),
        object3d("barricade", barricade, point3(0m, 0m, 0m)),
        object3d("switch", switchMesh, point3(-2m, 0.04m, 1m)),
        object3d("dock", dockPad, point3(3m, 0.04m, -2m)),
        object3d("cargo", moduleMesh, point3(state.x, 0.02m, state.z)).withRig(ModuleRig)
    ]
    if !state.armed { nodes = nodes.append(object3d("gate", barrierGate, point3(0m, 0m, 1m))) }
    return scene3d(nodes, bayView, background = "#171121")
}

game DockingBay {
    initial = DockState(-3m, 2m)
    step = steerDock
    draw = drawDock
    tickRate = 12
    saveVersion = 2
    saveMigrations = [saveMigration(1, 2, upgradeDockSave)]
    instructions = "Move the gold module onto the violet switch and press Action. Cross the opened gate and reach the turquoise dock."
}

export DockingBay to "play/docking-bay.html"

input docking = takeFile("takes/final.take")

video DockReview {
    let arrival = docking.events<ModuleDocked>().exactlyOne()
    let shot = docking.window(arrival.time - 500ms, arrival.time + 750ms)
    sequence [shot.withView(reviewView).withCaption("MODULE DOCKED").withAudioBus(audioBus("effects"))]
}

export DockReview to "film/dock-review.mp4" at 24fps

video SignalBroadcast {
    let wide = sceneShot(installation(far), duration = 3s)
    let detail = sceneShot(installation(near), duration = 3s)
    let inset = wide.overlay(detail, at = 0s, x = 0.68, y = 0.05, width = 0.29, height = 0.30)
    let edit = dissolve(inset, detail, overlap = 500ms)
    let title = label("KINETIC SIGNAL", duration = 5s, color = "#d7fa86", size = 21px)
    sequence [edit.overlay(title, at = 250ms, x = 0.03, y = 0.06, width = 0.32, height = 0.10)]
}

export SignalBroadcast to "film/signal-broadcast.mp4" at 30fps

const scopeFeather: Float = control(0.025, min = 0, max = 0.15, step = 0.005, label = "Scope feather")
const scopeWidth: Float = control(0.37, min = 0.15, max = 0.9, step = 0.01, label = "Scope width")
const scopeHeight: Float = control(0.65, min = 0.15, max = 0.9, step = 0.01, label = "Scope height")
const scopeTop: Float = control(0.09, min = 0, max = 0.55, step = 0.01, label = "Scope top")
const scopeTitleWidth: Float = control(0.32, min = 0.25, max = 0.8, step = 0.01, label = "Scope title width")
const scopeGlass = ellipseMask(x = 0.027, y = 0.027, width = 0.946, height = 0.946, feather = scopeFeather)
const tagOutline = polygonMask([
    maskPoint(0, 0), maskPoint(1, 0), maskPoint(1, 0.73),
    maskPoint(0.91, 1), maskPoint(0, 1)
])

video SignalScope {
    let wide = sceneShot(installation(far), duration = 3s)
    let detail = sceneShot(installation(near), duration = 3s)
    let scope = shape(ellipseMask(), 3s, fill = "#ae8be7")
        .overlay(detail, at = 0s, mask = scopeGlass)
    let tag = shape(tagOutline, 3s, fill = "#27203c")
        .overlay(label("SIGNAL SCOPE", 3s, color = "#e0ff8d", size = 19px), at = 0s)
    let combined = wide.overlay(scope, at = 0s, x = 0.94 - scopeWidth, y = scopeTop, width = scopeWidth, height = scopeHeight)
    sequence [combined.overlay(tag, at = 0s, x = 0.05, y = 0.075, width = scopeTitleWidth, height = 0.10)]
}

export SignalScope to "film/signal-scope.mp4" at 30fps
