// Mira's left lid is target nine on the face. Select it before target eight.
input face: Mesh = meshFile("face.glb", shapes = ["blinkLeft", "blinkRight"])

const wink = object3d("mira", face, point3(0m, 0m, 0m))
    .shaping("blinkleft", [
        shapeKey(0s, 0), shapeKey(0.25s, 0), shapeKey(0.375s, 1), shapeKey(0.58s, 0),
        shapeKey(1.5s, 0), shapeKey(1.625s, 1), shapeKey(1.8s, 0), shapeKey(2s, 0)
    ], "smooth")
    .shaping("blinkright", [
        shapeKey(0s, 0), shapeKey(0.875s, 0), shapeKey(1s, 1), shapeKey(1.205s, 0),
        shapeKey(1.5s, 0), shapeKey(1.625s, 1), shapeKey(1.8s, 0), shapeKey(2s, 0)
    ], "smooth")

const focus = point3(0m, 0.729m, 0.12m)
const lens = orthographic(point3(0m, 0.729m, 1.31m), focus, 0.071m)
const detail = scene3d([wink], lens, "#817269")
    .lit(point3(-0.36m, 0.44m, 0.65m), "#ffe2d0", 0.04, "#d6e4ff", 0.24)
    .withPanel(point3(-0.53m, 1.072m, 0.596m), focus, 0.64m, 0.85m, "#fff2e3", 4.84)
    .withPanel(point3(0.53m, 0.84m, 0.5m), focus, 0.32m, 0.72m, "#d5e8ff", 1.27)
    .graded(0.96, "aces")

video Wink { sequence [sceneShot(detail, 2s)] }
export Wink to "wink.mp4" at 24fps
