// A rotating brass mirror. The sphere and its thin halo form a single asset.
const origin = point3(0m, 0m, 0m)
const face = disk(1.38m, 128).reflecting(1.2px).rotate(90deg, 0deg, 0deg)
const rim = torus(1.43m, 0.064m, 128, 14).smooth().paint("#ffd59a").material(0.91, 0.22)
    .rotate(90deg, 0deg, 0deg)
// The normal of a disk points up. Turn a second disk over so we can
// also see the underside of the band in the mirror.
const band = disk(0.86m, 128, inner = 0.823m).paint("#ffc278").material(0.45, 0.25, "#ff862d", 1.6)
const moon = merge([
    sphere(0.54m, 72).smooth().paint("#ea4d19").material(0.26, 0.24),
    merge([band, band.rotate(180deg, 0deg, 0deg)]).rotate(42deg, 0deg, -16deg)
])
const pivot = point3(-0.8m, 0m, 0m)
const view = perspective(point3(0m, 0m, 6.16m), origin, 37deg)
const room = scene3d([
    object3d("mirror", merge([face, rim]), pivot).motion([
        poseKey(0s, pivot, 17deg), poseKey(2s, pivot, 32deg), poseKey(4s, pivot, 17deg)
    ], "smooth"),
    object3d("velvet", box(145m, 36m, 0.05m).paint("#071638").material(0, 1), point3(0m, 0m, 7m)),
    object3d("moon", moon, point3(1.23m, 0m, 2.12m))
], view, "#081626")
    .lit(point3(-4m, 5m, 3m), "#fff2e6", 1.6, "#e1f4ff", 0.52)
    .withGround("#52658e")
    .withPanel(point3(-1.7m, 2m, -1.31m), origin, 4m, 1m, "#9cdaff", 5)
    .withPanel(point3(3m, 3.6m, 3.7m), origin, 2.87m, 0.56m, "#ffd88f", 4)
    .withBloom(0.14, 1.25)
    .graded(0.92, "aces")

video Orbit {
    sequence [sceneShot(room, 4s)]
}
export Orbit to "orbit.mp4" at 24fps
