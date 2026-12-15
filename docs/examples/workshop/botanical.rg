use "lib/plant.rg"
use "lib/set.rg"

input Plant: Mesh = DeskPlant()
input Sprout: Mesh = DeskPlant(fine = false)
export Plant to "plant.glb"
export Sprout to "sprout.glb"

// One revolution in four seconds. Leave the camera and lights fixed.
const origin = point3(0m, 0m, 0m)
const focus = point3(0m, 0.133m, 0m)
const display = object3d("plant", Plant, origin)
    .motion([poseKey(0s, origin), poseKey(4s, origin, 360deg)], rotation = "unwrapped")
const lens = catalogueView(focus, 0.72m, -18deg, 17deg, 26deg)
const studio = workshopLight([display], lens, focus)
video Turntable { sequence [sceneShot(studio, 4s)] }
export Turntable to "turntable.mp4" at 24fps

// A second glaze, a little higher and further back.
input Ochre: Mesh = DeskPlant(fine = false, pot = "#e88820")
const tabletop = box(2m, 0.04m, 1m).paint("#c5845d").material(0, 0.54)
const wall = box(2m, 1.08m, 0.03m).paint("#1b717a").material(0, 0.79)
const pad = cylinder(0.096m, 0.014m, 56).smooth().paint("#ffeac2").material(0, 0.58)
const pillar = cylinder(0.073m, 0.083m, 56).smooth().paint("#d26a38").material(0, 0.55)
const screen = merge([
    box(0.044m, 1.1m, 0.035m).at(0m, 0.55m, -0.122m),
    box(0.044m, 1.1m, 0.035m).at(0m, 0.55m, 0.258m),
    box(0.044m, 0.037m, 0.49m).at(0.044m, 0.63m, 0.068m)
]).paint("#714c38")
const still = [
    object3d("plant", Plant, point3(0m, 0.014m, 0m), yaw = 15deg),
    object3d("ochre", Ochre, point3(-0.192m, 0.083m, -0.094m), yaw = -17deg, scale = 0.64),
    object3d("stand", pad, point3(0m, 0.007m, 0m)),
    object3d("pillar", pillar, point3(-0.192m, 0.0415m, -0.094m)),
    object3d("table", tabletop, point3(0m, -0.02m, 0m)),
    object3d("wall", wall, point3(0m, 0.54m, -0.297m)),
    object3d("screen", screen, point3(-0.46m, 0m, 0m))
]
const view = catalogueView(point3(-0.075m, 0.135m, -0.02m), 0.95m, -5deg, 19deg, 24deg)
const sun = scene3d(still, view, "#fae7bd")
    .lit(point3(-0.72m, 0.83m, 0.62m), "#fff0c9", 2.48, "#d8eeff", 0.61)
    .withPanel(point3(-0.31m, 0.28m, -0.18m), focus, 0.12m, 0.3m, "#ffefce", 3.6)
    .withPanel(point3(0.3m, 0.23m, 0.25m), focus, 0.18m, 0.39m, "#d8f2ff", 5.7)
    .withGround("#daae7d").graded(0.69, "aces")
video Botanical {
    sequence [sceneShot(sun, 1s / 24).pathTraced(24, 2, seed = 17, clamp = 8, denoise = true, sunAngle = 2.2deg)]
}
export Botanical to "botanical.mp4" at 24fps
