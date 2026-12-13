// Meridian. A brass orrery under a cold rim light. Focus travels from the small
// enamel moon in the foreground to the meridian of the larger globe.
input ocean: Texture = noise(512, 8, 27, "#01304d", "#63d2be", 6, true)
input grain: Texture = relief(noise(128, 8, 34, "#555555", "#aaaaaa", 4, true), 3)
input enamel: Texture = noise(128, 4, 89, "#8f3016", "#ffb454", 5, true)
input studio: Texture = daylight(point3(-2m, 0.7m, 1m), 4, 2)

fn brass(m: Mesh) -> Mesh {
    return m.paint("#db9049").material(0.97, 0.21)
}

asset Dial() -> Mesh {
    var parts = [
        torus(1.06m, 0.024m, 48).smooth(),
        torus(1.16m, 0.009m, 48).smooth(),
        torus(0.96m, 0.006m, 48).smooth()
    ]
    for i in range(72) {
        let mark = box(0.014m, 0.011m, 0.058m).at(0m, 0m, 1.09m)
        parts = parts.append(mark.rotate(0deg, i * 5deg, 0deg))
    }
    for i in range(12) {
        let gem = box(0.055m, 0.028m, 0.055m).rotate(0deg, 45deg, 0deg).at(0m, 0m, 1.16m)
        parts = parts.append(gem.rotate(0deg, i * 30deg, 0deg))
    }
    return brass(merge(parts)).rotate(63deg, -24deg, 12deg)
}

asset Axis() -> Mesh {
    return brass(merge([
        cylinder(0.023m, 2.25m, 20).smooth(),
        cylinder(0.09m, 0.08m, 24).smooth().at(0m, 0.69m, 0m),
        cylinder(0.09m, 0.08m, 24).smooth().at(0m, -0.69m, 0m),
        sphere(0.061m, 16).smooth().at(0m, 0.97m, 0m),
        sphere(0.061m, 16).smooth().at(0m, -0.97m, 0m),
        torus(0.89m, 0.014m, 48).smooth().rotate(90deg, 52deg, 0deg),
        torus(0.75m, 0.009m, 48).smooth(),
        torus(0.70m, 0.005m, 48).smooth().at(0m, 0.045m, 0m)
    ])).rotate(0deg, 0deg, -19deg)
}

asset Satellite() -> Mesh {
    return merge([
        sphere(0.204m, 36).smooth().withTexture(enamel).smoothTextures().material(0.05, 0.32).clearcoat(0.92, 0.19),
        brass(torus(0.217m, 0.007m, 36).smooth()),
        brass(torus(0.256m, 0.005m, 36).smooth().rotate(72deg, -18deg, 0deg)),
        brass(cylinder(0.009m, 0.60m, 12).smooth()),
        brass(sphere(0.021m, 12).smooth().at(0m, 0.26m, 0m)),
        brass(cylinder(0.017m, 1.4m, 12).smooth().at(0m, -0.96m, 0m))
    ]).rotate(-8deg, 0deg, 17deg)
}

asset Stars() -> Mesh {
    var pieces = [box(19m, 13m, 0.12m).at(0m, 0m, -10m).paint("#030911").material(0, 1)]
    for i in range(115) {
        let size = 0.009m + seeded(3, i) * 0.038m
        let star = sphere(size, 6).paint("#ffaa6a").material(0, 1, "#ffb66b")
        pieces = pieces.append(star.at(seeded(5, i) * 11m - 5.5m, seeded(6, i) * 6m - 3m, -2m - seeded(15, i) * 7m))
    }
    return merge(pieces)
}

const globe = sphere(0.68m, 56).smooth().withTexture(ocean).withNormalMap(grain, 0.8, 4).smoothTextures().material(0.32, 0.32).clearcoat(0.64, 0.24)
const center = point3(0.36m, 0m, 0m)
const origin = point3(0m, 0m, 0m)
const start = perspective(point3(-0.23m, 0.21m, 4.12m), origin, 36deg).rolled(-3deg)
const end = perspective(point3(0.24m, 0.35m, 4.22m), origin, 36deg).rolled(2.5deg)
const moon = object3d("moon", Satellite(), at = point3(-0.61m, -0.17m, 1.5m)).motion([
    poseKey(0s, point3(-0.61m, -0.17m, 1.5m), 0deg),
    poseKey(4s, point3(-0.49m, -0.09m, 1.55m), 85deg)
])
const stage = scene3d([
    object3d("sky", Stars(), origin),
    object3d("dial", Dial(), center),
    object3d("axle", Axis(), center),
    object3d("globe", globe, center).motion([poseKey(0s, center), poseKey(4s, center, 64deg)]),
    moon
], start, "#071322")
    .lit(point3(-4m, 3m, 1m), "#ffdda9", 2.2, "#b3daff", 0.65)
    .withSkyImage(studio, 0.6)
    .withLamp(point3(1.8m, 0.6m, -1.4m), "#61c4ff", 30, 6m)
    .withLamp(point3(-1.4m, -0.9m, 1.8m), "#f58e56", 1.7, 3m)
    .withLamp(point3(-2.3m, 0.7m, -7m), "#3681b1", 270, 6m)
    .graded(0.86, "aces")

// The chimes and their much quieter echoes follow the same four-second clock as the picture.
sound Glass = tone(880, 1.5s)
sound High = tone(1318.51, 1.75s)
sound Low = tune(120, [note("A2", 4), note("D3", 4)], "sine")
sound Pulse = tune(120, [
    note("A3", 0.75), rest(0.25), note("E4", 0.75), rest(0.25), note("B4", 1), note("E4", 1),
    note("D4", 1), note("A4", 0.75), rest(0.25), note("E5", 1), note("F#4", 1)
], "triangle")

video Meridian {
    let music = audioBus("music")
    let bells = audioBus("bells")
    sequence [
        sceneShot(stage, 4s)
            .withViews([viewKey(0s, start), viewKey(4s, end, "linear")])
            .withLens(0.088m, samples = 32, blades = 6)
            .withFocus([focusKey(1s, 2.51m), focusKey(3s, 3.66m)])
            .score(Low, gain = 0.36, bus = music)
            .score(Pulse, gain = 0.12, pan = 0.2, bus = music)
            .score(Glass, 0s, 0.24, -0.4, bells)
            .score(Glass, 375ms, 0.085, 0.5, bells)
            .score(High, 2s, 0.19, 0.3, bells)
            .score(High, 2375ms, 0.07, -0.5, bells)
            .audioGain(1, fadeIn = 50ms, fadeOut = 500ms)
    ]
}
export Meridian to "meridian.mp4" at 24fps
