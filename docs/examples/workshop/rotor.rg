use "lib/fan.rg"
use "lib/set.rg"
use "lib/finishes.rg"
use "lib/book.rg"
use "lib/pencils.rg"

// Compare the single imported model with three separately pivoted meshes.
input Fan: Mesh = DeskFan()
input Travel: Mesh = DeskFan(fine = false)
export Fan to "fan.glb"
export Travel to "travel.glb"

input Stand: Mesh = FanStand()
input Head: Mesh = FanHead()
input Rotor: Mesh = FanRotor()
const wheel = fanNodes("fan", Stand, Head, Rotor, spin = 360deg)
const portrait = catalogueView(point3(0m, 0.187m, 0.033m), 0.997m, 29deg, 13deg, 26deg)
const studio = workshopLight(wheel, portrait)
video Spin { sequence [sceneShot(studio, 1s)] }
export Spin to "spin.mp4" at 24fps

// Afternoon on the desk. The glTF clip above only needs the fan.
const placed = object3d("fan", Fan, point3(0m, 0m, 0m))
const floor = ash(box(2.1m, 0.1m, 1.4m), "#eeb477")
const book = Sketchbook(0.147m, 0.188m, 0.021m, "#e45739", "#ffdfab")
const pencil = CedarPencil(0.153m, "#2d5b78").rotate(90deg, 0deg, 0deg)
const wall = box(3m, 1.5m, 0.042m).paint("#db9471").material(0, 0.72)
const screen = merge([
    box(0.08m, 2m, 0.035m).at(0m, 0.2m, 0.06m),
    box(0.08m, 2m, 0.035m).at(0m, 0.2m, -0.26m),
    box(0.04m, 0.056m, 2m).at(0m, 1.04m, 0m)
]).paint("#50483c")
const still = [
    placed, object3d("desk", floor, point3(0m, -0.05m, 0m)),
    object3d("wall", wall, point3(0m, 0.6m, -0.346m)),
    object3d("screen", screen, point3(-0.59m, 0m, 0m)),
    object3d("notebook", book, point3(-0.198m, 0m, 0.018m), yaw = 14deg),
    object3d("pencil", pencil, point3(-0.271m, 0.021m + 0.0045m * cos(30deg), -0.04m), yaw = 14deg)
]
const view = catalogueView(point3(-0.024m, 0.185m, 0.045m), 1.028m, 32deg, 14deg, 26deg)
const sun = scene3d(still, view, "#eee4d3")
    .lit(point3(-0.73m, 0.88m, 0.44m), "#ffedc7", 3.8, "#d4efff", 0.52)
    .withPanel(point3(-0.32m, 0.54m, 0.48m), point3(0m, 0.18m, 0m), 0.46m, 0.30m, "#ffecda", 2.05)
    .withPanel(point3(0.55m, 0.43m, 0.23m), point3(0m, 0.17m, 0m), 0.21m, 0.62m, "#ceefff", 3.4)
    .withGround("#d79f68").graded(0.61, "aces")
video Sunny { sequence [sceneShot(sun, 1s / 24).pathTraced(32, 2, seed = 50, clamp = 8, denoise = true, sunAngle = 2.15deg)] }
export Sunny to "sunny.mp4" at 24fps
