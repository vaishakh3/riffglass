const Finch = merge([
    roundedBox(1.8m, 1.16m, 1.06m, 0.48m).paint("#1e958a").material(0.3, 0.34).namedPart("body"),
    torus(0.575m, 0.057m, 32).rotate(0deg, 0deg, 90deg).at(-0.30m, 0m, 0m).paint("#ffcb69").material(0.6, 0.27).namedPart("band"),
    cone(0.52m, 0.76m).rotate(0deg, 0deg, -90deg).scale(1, 1.18, 0.23).at(-1.08m, 0m, 0m).paint("#f2784e").namedPart("tail"),
    sphere(0.19m).at(0.41m, 0.14m, 0.50m).paint("#13263e").namedPart("port"),
    sphere(0.19m).at(0.41m, 0.14m, -0.50m).paint("#13263e").namedPart("starboard"),
    roundedBox(0.54m, 0.49m, 0.12m, 0.05m).rotate(0deg, 0deg, 32deg).at(-0.38m, 0.58m, 0m).paint("#ffcb69").namedPart("fin")
])
export Finch to "models/finch.glb"

const center = point3(0m, 0m, 0m)
const swimmer = object3d("fish", Finch, center).motion([
    poseKey(0s, center), poseKey(0.5s, center, yaw = 90deg),
    poseKey(1s, center, yaw = 180deg), poseKey(1.5s, center, yaw = 270deg),
    poseKey(2s, center, yaw = 360deg)
])
const pool = scene3d([swimmer], perspective(point3(0m, 1.1m, 4.1m), center, 39deg), "#163448")
    .lit(point3(1m, 2m, 2m), sun = "#fff3e3", sunStrength = 2, sky = "#a3dfff", skyStrength = 0.65)
    .graded(1, "aces")
video Eddy {
    sequence [sceneShot(pool, 2s)]
}
export Eddy to "films/eddy.mp4" at 30fps
