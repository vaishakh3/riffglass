use "gallery.rg"
use "night.rg"
use "lib/book.rg"
use "lib/file.rg"
use "lib/finishes.rg"
use "lib/lamp.rg"
use "lib/pencils.rg"
use "lib/set.rg"

const fine: Bool = control(true, label = "Fine curves")
const lacquer: String = control("#df4923", label = "Lamp enamel")
const glaze: String = control("#2854ba", label = "Cup glaze")
const cabinet: String = control("#167372", label = "Flat file")
const seed: Int = control(21, min = 1, max = 1000, step = 1, label = "Pencil set")
const grouped: Bool = control(false, label = "Group pencils by material")
const opening: Float = control(0.76, min = 0, max = 0.94, step = 0.02, label = "Open top drawer")

input Cup: Mesh = PencilCup(seed = seed, color = glaze, fine = fine, grouped = grouped)
input Pencil: Mesh = CedarPencil()
input Cabinet: Mesh = FlatFile(color = cabinet, fine = fine)
input Lamp: Mesh = ArcLamp(height = 0.366m, reach = 0.208m, tilt = -25deg, color = lacquer, fine = fine)
input Book: Mesh = Sketchbook(fine = fine)

export Cup to "cup.glb"
export Pencil to "pencil.glb"
export Cabinet to "cabinet.glb"
export Lamp to "lamp.glb"
export Book to "book.glb"

const desk = ash(box(1.8m, 0.065m, 1.2m))
const wall = box(3m, 1.4m, 0.06m).paint("#b5c3c4")
const sash = merge([
    box(0.058m, 1.8m, 0.064m).at(-1m, 0.94m, -0.118m),
    box(0.058m, 1.8m, 0.064m).at(-1m, 0.94m, 0.623m),
    box(0.044m, 0.068m, 2m).at(-1m, 1.05m, 0m)
]).paint("#292433")
const drawer = object3d("cabinet", Cabinet.shaped("slide", opening), point3(-0.154m, 0m, -0.048m), yaw = -10deg)
const pencilOnDesk = Pencil.paintPart("body", cabinet).rotate(90deg, 0deg, 0deg).at(0m, 0.0045m * cos(30deg), -0.0885m)
const collection = [
    object3d("lamp", Lamp, point3(0.303m, 0m, -0.084m), yaw = 27deg),
    drawer,
    object3d("cup", Cup, point3(-0.223m, 0.16m, -0.059m)),
    object3d("book", Book, point3(0.114m, 0m, 0.135m), yaw = -24deg),
    object3d("pencil", pencilOnDesk, point3(0.289m, 0m, 0.152m), yaw = -38deg),
    object3d("window", sash, point3(0m, 0m, 0m)),
    object3d("desk", desk, point3(0m, -0.0325m, 0m)),
    object3d("wall", wall, point3(0m, 0.68m, -0.484m))
]
const view = catalogueView(point3(0.006m, 0.195m, 0.028m), 1.57m, 9deg, 21deg, 26deg)
const stage = workshopLight(collection, view)

// One exposure. Edit the camera or the object list above, then render frame 0.
video Workshop {
    sequence [sceneShot(stage, 1s / 24).pathTraced(32, 2, seed = 50, clamp = 8, denoise = true, sunAngle = 2.7deg)]
}
export Workshop to "workshop.mp4" at 24fps

video AfterHours { sequence [night()] }
export AfterHours to "after-hours.mp4" at 24fps

game Gallery {
    initial = Visit()
    step = browse
    draw = exhibit
    hud = caption
    presentation = entrance
    tickRate = 30
    saveVersion = 1
    instructions = "Pick with 1–5 or ↑ ↓. Turn with a drag or ← →. Use 6 or Space to spin. Pick again to reset."
}
export Gallery to "play/gallery.html"
