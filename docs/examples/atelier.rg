// Atelier. A studio lit by one rectangular panel.
// No ambient light or direct lamps. Watch the warm and cool walls
// tint the white plaster in the shadows and reflect in the brass.
const room = merge([
    box(5m, 0.1m, 5m).at(0m, -0.05m, 0m).paint("#d1c9bb"),
    box(5m, 0.1m, 5m).at(0m, 3.25m, 0m).paint("#efe4d4"),
    box(5m, 3.2m, 0.1m).at(0m, 1.6m, -2.5m).paint("#e4d8c5"),
    box(0.1m, 3.2m, 5m).at(-2.5m, 1.6m, 0m).paint("#b83820"),
    box(0.1m, 3.2m, 5m).at(2.5m, 1.6m, 0m).paint("#237e89")
])
const panel = sheet(2m, 1.4m, 2, 2).paint("#000000").material(0, 1, "#ffeeda", 12)
const props = merge([
    cylinder(0.77m, 0.8m, 48).smooth().at(-0.72m, 0.4m, -0.48m).paint("#e4d8c5"),
    sphere(0.74m, 48).smooth().at(-0.72m, 1.54m, -0.48m).paint("#f3b354").material(1, 0.18),
    sphere(0.64m, 48).smooth().at(0.82m, 0.64m, 0.47m).paint("#066975").material(0, 0.31).clearcoat(),
    sphere(0.33m, 32).smooth().at(-0.23m, 0.33m, 1.02m).paint("#d64318").material(0, 0.48)
])
const origin = point3(0m, 0m, 0m)
const camera = perspective(point3(0m, 1.54m, 5.4m), point3(0m, 1.22m, 0m), 36deg)
const studio = scene3d([
    object3d("walls", room, origin),
    object3d("panel", panel, point3(-0.46m, 3.18m, 0.63m)),
    object3d("props", props, origin)
], camera, "#111111")
    .lit(point3(0m, 1m, 0m), sunStrength = 0, skyStrength = 0)
    .graded(0.82, "aces")

video Atelier {
    sequence [sceneShot(studio, 1s).pathTraced(samples = 64, bounces = 4, seed = 72, clamp = 16, denoise = true)]
}
export Atelier to "atelier.mp4" at 24fps
