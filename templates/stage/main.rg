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
const near = orthographic(point3(-6m, 3.4m, 7m), point3(0m, 1.55m, 0m), height = 5.3m)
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

record DockState(x: Int, z: Int, armed: Bool = false, won: Bool = false)
event DockUnlocked()
event ModuleDocked(moveTick: Int)
sound DockPower = tone(265, 230ms, endHz = 530)
sound DockLock = tone(560, 310ms, endHz = 830)

system steerDock(state: DockState, input: WorldInput) -> DockState {
    if state.won { return state }
    var x = state.x
    var z = state.z
    if input.up { z = z - 1 }
    else {
        if input.down { z = z + 1 }
        else {
            if input.left { x = x - 1 }
            else { if input.right { x = x + 1 } }
        }
    }
    if x < -4 || x > 4 || z < -4 || z > 4 { return state }
    if x == 0 && (z != 1 || !state.armed) { return state }

    let armed = state.armed || (x == -2 && z == 1 && input.action)
    let docked = x == 3 && z == -2
    if armed && !state.armed {
        emit DockUnlocked()
        playSoundAt(DockPower, point3(-2m, 0m, 1m), radius = 36m)
    }
    if docked {
        emit ModuleDocked(input.tick)
        playSoundAt(DockLock, point3(3m, 0m, -2m), radius = 36m)
    }
    return DockState(x, z, armed, docked)
}

const bayView = orthographic(point3(9m, 10m, 12m), point3(0m, 0m, 0m), height = 11.6m)
const reviewView = perspective(point3(7m, 6m, 8m), point3(0.5m, 0m, 0m), fov = 57deg)
const bayDeck = merge([
    box(9m, 0.36m, 9m).at(0m, -0.27m, 0m).paint("#27243d"),
    box(9.15m, 0.14m, 9.15m).at(0m, -0.18m, 0m).paint("#7b6288")
])
const barricade = merge([
    box(0.34m, 0.65m, 5.88m).at(0m, 0.25m, -2m).paint("#774d7e"),
    box(0.34m, 0.65m, 2.88m).at(0m, 0.25m, 3m).paint("#774d7e"),
    box(0.38m, 0.06m, 5.88m).at(0m, 0.61m, -2m).paint("#c68fcb"),
    box(0.38m, 0.06m, 2.88m).at(0m, 0.61m, 3m).paint("#c68fcb")
])
const moduleMesh = merge([
    box(0.68m, 0.35m, 0.75m).at(0m, 0.24m, 0m).paint("#ffcb7d"),
    box(0.49m, 0.20m, 0.25m).at(0m, 0.48m, -0.09m).paint("#f9ecd2"),
    box(0.74m, 0.1m, 0.77m).at(0m, 0.08m, 0m).paint("#f08e5b")
])
const dockPad = merge([
    box(0.92m, 0.05m, 0.92m).paint("#70efe2"),
    box(0.68m, 0.02m, 0.68m).at(0m, 0.03m, 0m).paint("#305f6c")
])
const armedPad = box(0.72m, 0.08m, 0.72m).paint("#84f5c6")
const unarmedPad = box(0.72m, 0.08m, 0.72m).paint("#b28af0")
const barrierGate = box(0.49m, 0.6m, 0.8m).at(0m, 0.3m, 0m).paint("#ff77a5")

fn drawDock(state: DockState) -> Scene3D {
    var switchMesh = unarmedPad
    if state.armed { switchMesh = armedPad }
    var nodes = [
        object3d("deck", bayDeck, point3(0m, 0m, 0m)),
        object3d("background", floorMesh, point3(0m, -0.46m, 0m)),
        object3d("barricade", barricade, point3(0m, 0m, 0m)),
        object3d("switch", switchMesh, point3(-2m, 0.04m, 1m)),
        object3d("dock", dockPad, point3(3m, 0.04m, -2m)),
        object3d("cargo", moduleMesh, point3(state.x * 1m, 0.02m, state.z * 1m))
    ]
    if !state.armed { nodes = nodes.append(object3d("gate", barrierGate, point3(0m, 0m, 1m))) }
    return scene3d(nodes, bayView, background = "#171121")
}

game DockingBay {
    initial = DockState(-3, 2)
    step = steerDock
    draw = drawDock
    tickRate = 12
    saveVersion = 1
    instructions = "Move the gold module onto the violet switch and press Action. Cross the opened gate and reach the turquoise dock."
}

export DockingBay to "play/docking-bay.html"

input docking = takeFile("takes/final.take")

video DockReview {
    let arrival = docking.events<ModuleDocked>().exactlyOne()
    let shot = docking.window(arrival.time - 500ms, arrival.time + 750ms)
    sequence [shot.withView(reviewView).withCaption("MODULE DOCKED")]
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
