use "song.rg"
use "reef.rg"

export Pelagic to "play/pelagic.html"
export Gold to "models/fusilier.glb"
export Grass to "models/grass.glb"
export TableCoral to "models/table.glb"
export Fan to "models/fan.glb"
export Violet to "models/sponges.glb"
export Manta to "models/manta.glb"
export Hero to "models/hero.glb"

const center = point3(0m, 0m, 0m)
const front = perspective(point3(-1.35m, 1.56m, -6.1m), point3(0m, 0.22m, 0m), 38deg)
const top = perspective(point3(0m, 7.76m, 0.08m), point3(0m, 0m, 0.75m), 44deg)
const below = perspective(point3(0.78m, -5.9m, -4.3m), point3(0m, 0m, 0.55m), 42deg)
const rear = perspective(point3(1m, 1.47m, 7.1m), point3(0m, 0.19m, 0.4m), 39deg)
const portrait = scene3d([object3d("ray", Hero, center).playing("cruise")], front, "#275164")
    .lit(point3(1m, 3m, -1m), "#fff3da", 2.9, "#ceeefa", 0.72)
    .withLamp(point3(-3m, 0.21m, 2.1m), "#5fe7ff", 19, 6m)
    .graded(0.86, "aces")

video MantaStudy {
    sequence [
        sceneShot(portrait, 2400ms),
        sceneShot(portrait, 2400ms).withView(top),
        sceneShot(portrait, 2400ms).withView(below),
        sceneShot(portrait, 2400ms).withView(rear)
    ]
}
export MantaStudy to "manta.mp4" at 25fps

const school = habitat().append(object3d("hero", Hero, point3(0m, -0.5m, 10m)).playing("cruise"))
const vista = perspective(point3(0m, 1.43m, 16.58m), point3(0m, 0.25m, 6m), 53deg)
const reef = lagoon(school, vista)
const face = perspective(point3(-2.4m, 0.83m, 5.4m), point3(0m, -0.34m, 10m), 39deg)
const sunward = perspective(point3(-0.92m, -3.37m, 12.74m), point3(0m, 0.63m, 9m), 52deg)
const deep = perspective(point3(4.38m, -1.63m, 0.4m), point3(-0.16m, -0.13m, -18m), 57deg)
video Reef { sequence [
    sceneShot(reef, 2400ms),
    sceneShot(reef, 2400ms).withView(face),
    sceneShot(reef, 2400ms).withView(sunward),
    sceneShot(reef, 2400ms).withView(deep)
] }
export Reef to "reef.mp4" at 25fps
