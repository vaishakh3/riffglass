
// Daybreak. Start on a single vein, then lift over the stamens.
// Each grain leaves an anther with an outward velocity and drifts on the air.
const dust = sphere(0.0075m, 6).smooth().paint("#ffdc79").material(0.2, 0.4, "#ffc436", 1.8)

fn grain(i: Int) -> Node3D {
    let t = 365ms + 28ms * (i % 53)
    let a = 360deg * ((i * 5) % 13) / 13
    let p = point3(0m, 0.677m, 0.143m).rotated(a)
    let drift = point3(-0.73m, 0.32m + 0.65m * seeded(711, i), 0.19m)
    let velocity = point3(0m, 0m, 0.41m + 0.819m * seeded(183, i)).rotated(a + 63deg * seeded(821, i))
    let size = 0.41 + 0.79 * seeded(626, i)
    let lift = p.add(drift.scale(0.34)).add(velocity.scale(0.49))
    let high = p.add(drift.scale(0.69)).add(velocity.scale(0.82))
    let end = p.add(drift).add(velocity)
    return object3d("dust" + text(i), dust, p).motion([
        poseKey(t, p, scale = 0.02),
        poseKey(t + 629ms, lift, scale = size),
        poseKey(t + 1260ms, high, scale = size * 0.93),
        poseKey(t + 1900ms, end, scale = 0.02)
    ])
}

const flower = object3d("flower", Crown, origin)
    .shaping("spread", [shapeKey(250ms, 0), shapeKey(2880ms, 1)], "smooth")
const close = perspective(point3(-0.564m, 1.01m, 1.315m), point3(-0.035m, 0.573m, 0.184m), 26.7deg).rolled(-8deg)
const retreat = perspective(point3(0.552m, 3.169m, 2.327m), point3(-0.053m, -0.037m, 0m), 34.7deg).rolled(3deg)
const dawn = scene3d([flower].concat(range(61).map(i => grain(i))), close)
    .lit(point3(-2m, 1.426m, 0.8m), "#ffd8ae", 0.4, "#bfd5ff", 0.32)
    .withSkyImage(dusk, 0.42, true, blur = 0.075, shownAt = 1.23)
    .withShadows().withBloom(0.31, 0.68).graded(1.13, "aces")
    .withPanel(point3(-0.83m, 0.91m, -1.6m), origin, 2.5m, 0.48m, "#ff6a16", 2.86)

fn glow(note: String) -> Sound {
    return resonate(note, 1530ms, [
        overtone(1, 1, 537ms), overtone(2.004, 0.29, 310ms),
        overtone(3.02, 0.12, 165ms), overtone(4.29, 0.12, 140ms)
    ], attack = 54ms, release = 670ms)
}

video Daybreak {
    let light = [
        panelKey(0s, point3(1.2m, 1.68m, -2.6m), origin, 1m, 0.73m, "#b5d5ff", 1.4, -21deg),
        panelKey(1780ms, point3(1.25m, 1.45m, 0.05m), origin, 2.34m, 1.21m, "#ffab6b", 4.28, 24deg),
        panelKey(3110ms, point3(1.36m, 1.83m, 1.31m), origin, 2.38m, 1.42m, "#fff0d6", 3.22, 16deg)
    ]
    let shot = sceneShot(dawn, 3.5s)
        .withViews([viewKey(0s, close), viewKey(3.28s, retreat)])
        .withPanelTrack(light)
        .withLens(0.035m, samples = 4, blades = 7, sampling = "joint")
        .withFocus([focusKey(0s, 0.961m), focusKey(780ms, 1.577m),
        focusKey(1610ms, 2.153m, "linear"), focusKey(3.16s, 3.527m)])
        .withShutter(156deg)
    let air = noiseBand(574, 3.39s, 2640, q = 0.58, seed = 14, attack = 1.21s, release = 1.71s)
    let score = shot.score(air, 0s, 0.023).score(glow("F3"), 41ms, 0.34, -0.18)
        .score(glow("C4"), 430ms, 0.202, 0.19)
        .score(glow("A4"), 790ms, 0.179, -0.34)
        .score(glow("G4"), 1061ms, 0.165, 0.27)
        .score(glow("C5"), 1450ms, 0.188, 0.14)
        .score(glow("F4"), 1620ms, 0.137, -0.29)
        .score(glow("F5"), 1830ms, 0.113, 0.36)
    sequence [score.audioGain(1, fadeOut = 370ms)]
}
export Daybreak to "daybreak.mp4" at 24fps
