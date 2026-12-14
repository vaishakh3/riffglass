use "moth.rg"

// Both versions span 14 cm and use the same 250 ms flight cycle.
input Luna: Mesh = MoonMoth(0.14m, 8, 1)
input Selene: Mesh = MoonMoth(0.14m, 16, 3)
export Luna to "models/luna.glb"
export Selene to "models/selene.glb"

const center = point3(0m, 0m, 0m)
const flutter = object3d("selene", Selene, center).playing("flight")
    .motion([
        poseKey(0s, point3(0.009m, -0.001m, 0.008m), 6deg, roll = -4deg),
        poseKey(750ms, point3(0.002m, 0.004m, 0.006m), 3deg, pitch = 2deg),
        poseKey(1.5s, point3(-0.009m, 0.001m, 0.003m), -7deg, roll = 5deg),
        poseKey(2.25s, point3(-0.003m, -0.005m, 0.004m), -4deg, pitch = -2deg),
        poseKey(3s, point3(0.009m, -0.001m, 0.008m), 6deg, roll = -4deg)
    ], "smooth")
const macro = perspective(point3(-0.034m, 0.173m, -0.081m), point3(0.009m, -0.007m, 0.003m), 49deg)
const study = scene3d([flutter], macro, "#111b29")
    .lit(point3(0.3m, 1m, -1.1m), "#fff0df", 1.23, "#c4edf3", 0.37)
    .graded(0.75, "aces")

video Wingbeat { sequence [sceneShot(study, 3s)] }
export Wingbeat to "wingbeat.mp4" at 60fps
