// NÉROLI • A 63-frame closing shot. The first 17 pictures may carry speech.
use "solstice.rg"
use "bottle.rg"

const duration = seconds(63, 24fps)
const plum: String = control("#240f1c", label = "Velvet", format = "hex6")
const honey: String = control("#90492e", label = "Amber light", format = "hex6")
const center = point3(0m, 1.35m, 0m)

// Warm spill behind the fluting, falling away under the lettering.
asset Velvet() -> Mesh {
    let x = fieldInput("x")
    let y = fieldInput("z").scale(-1)
    let pool = x.scale(0.733, -0.337).hypot(y.scale(1.26, 0.25))
    let glow = pool.smoothstep(0.11, 1.73).scale(-1, 1)
    let fold = x.scale(1.17).add(y.scale(0.62)).smoothstep(-0.89, 0.26)
    let tone = colorField(plum).mix(colorField(honey), glow.multiply(fold.scale(0.63, 0.37)))
    return sheet(9m, 7m, 52, 42).vertexColors(tone).rotate(90deg, 0deg, 0deg)
}

// Keep the lockup on the front label plane as the camera draws back.
asset Signature() -> Mesh {
    let rule = box(0.105m, 0.0065m, 0.001m)
    let house = merge([
        name.fitSize(0.338m, "width"),
        rule.at(-0.253m, 0m, 0m), rule.at(0.253m, 0m, 0m)
    ]).paint("#000000").material(0, 1, "#f0bb7a", 1.05).namedPart("house")
    let scent = inscription.fitSize(0.665m, "width").at(0m, -0.139m, 0m)
        .paint("#000000").material(0, 1, "#ffeeda", 1.48).namedPart("perfume")
    return merge([house, scent]).castsShadow(false)
}

const first = perspective(point3(-0.455m, 1.821m, 3.578m), point3(-0.025m, 1.797m, 0.371m), 26.19deg).rolled(-1.36deg)
const last = perspective(point3(0.14m, 1.523m, 4.561m), point3(0m, 1.382m, 0.37m), 31.87deg)
const studio = scene3d([
    object3d("flacon", Flacon.at(0m, -0.507m, 0m), point3(0m, 0.507m, 0m)),
    object3d("velvet", Velvet(), point3(0m, 1.437m, -1.562m)),
    object3d("signature", Signature(), point3(0m, 2.313m, 0.375m))
], first, "#2d1420")
    .lit(point3(-1.83m, 1.76m, 1.32m), "#ffddbc", 1.42, "#eedbea", 0.296)
    .withGround("#ae8067")
    .withPanel(point3(1.47m, 1.416m, -1.28m), center, 1.1m, 2.18m, "#ffd69e", 7.29)
    .withPanel(point3(-0.192m, 3.363m, 0.38m), center, 1.86m, 0.52m, "#ffebd3", 3.48)
    .graded(0.94, "aces")

fn close() -> Clip {
    let window = [
        panelKey(0s, point3(1.53m, 1.8m, 1.72m), center, 0.515m, 2.65m, "#ffe3c9", 5.1, -9deg),
        panelKey(duration, point3(-1.55m, 1.6m, 1.845m), center, 0.638m, 2.32m, "#ffeedd", 4.4, 3deg, "linear")
    ]
    return sceneShot(studio, duration).withPanelTrack(window)
        .withViews([viewKey(0s, first), viewKey(duration, last, "inOut")])
}

video EndCard { sequence [close()] }
export EndCard to "neroli.mp4" at 24fps
