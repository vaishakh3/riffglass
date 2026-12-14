use "manta.rg"

input Manta: Mesh = ReefManta(6, 1)
input Hero: Mesh = ReefManta()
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
