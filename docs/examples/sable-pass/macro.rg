use "forest.rg"

// The roadside camera looks from the bead to a car parked on the same grade.
pub fn rainMacro(vehicle: Mesh) -> Clip {
    let eye = roadAt(-10m, -3.2m).add(point3(0m, 0.72m, 0m))
    let carAt = roadAt(-17.2m, -0.7m)
    let carCentre = carAt.add(point3(0m, 0.68m, 0m))
    let depth = eye.distanceTo(carCentre)
    let direction = carCentre.subtract(eye).scale(0.65m / depth)
    let beadAt = eye.add(direction).add(point3(-0.06m, 0.02m, 0m))
    let water = sphere(0.064m, 36).smooth().scale(1, 1.11, 0.90)
        .paint("#ffffff").material(0, 0.025).glass(0.12m, 1.333).castsShadow(false)
    let rain = sphere(0.011m, 12).smooth().scale(0.78, 1.7, 0.76)
        .paint("#ffffff").material(0, 0.035).glass(0.031m, 1.333).castsShadow(false)

    var objects = [
        object3d("macro-car", vehicle, carAt, yaw = -31deg),
        object3d("macro-water", water, beadAt)
    ]
    for i in range(11) {
        let offset = point3((i % 5 - 2) * 0.18m + sin(i * 98deg) * 0.062m,
            -0.29m + (i % 7) * 0.101m, -0.52m + (i % 3) * 0.18m)
        let at = beadAt.add(offset)
        let down = at.add(point3(0.032m, -0.27m, 0m))
        objects = objects.append(object3d("macro-rain-" + text(i), rain, at, scale = 0.4 + (i % 4) * 0.19)
            .motion([poseKey(0s, at), poseKey(2s, down)]))
    }

    let view = perspective(eye, carCentre, 37deg).rolled(-4deg)
    let scene = passScene(objects, view).withShadows(0.72).withShadowMaps(512, 1)
        .withPanel(eye.add(point3(-0.46m, 0.75m, -0.32m)), beadAt, 0.21m, 1.2m, "#dcecff", 3.1)
    return sceneShot(scene, 2s).withLens(0.036m, focus = depth, samples = 12)
        .withFocus([focusKey(0s, depth), focusKey(0.35s, depth), focusKey(1.42s, 0.65m)])
}
