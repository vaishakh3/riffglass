// SOLSTICE • Néroli
// One continuous 9:16 product shot. The 5 s cut uses frames 0–119.
use "solstice.rg"
use "bottle.rg"

const duration = seconds(199, 24fps)
const originPoint = point3(0m, 0m, 0m)
const inscriptionPlane = point3(0m, 0.95m, 0.395m)
const center = point3(0m, 0.973m, 0m)
const warm: String = control("#f8dfc2", label = "Window light", format = "hex6")
const blush: String = control("#80504a", label = "Plaster", format = "hex6")
input travertine: Texture = noise(256, 8, 48, "#bba38c", "#ffedd4", 5, true)

// Blurred contact under the fixed foot and the three blossoms, baked once.
fn tabletop() -> Surface {
    let x = fieldInput("u").scale(2.224, -1.112)
    let z = fieldInput("v").scale(2.224, -1.112)
    let foot = x.abs().scale(1.65).power(6).add(z.abs().scale(2.78).power(6))
    let contact = foot.smoothstep(0.48, 2.51).scale(0.77, 0.23)
    let cast = x.scale(1.18, -0.075).hypot(z.scale(1.77, 0.043))
    let veil = cast.smoothstep(0.41, 1.31).scale(0.46, 0.54)
    let left = x.scale(1, 0.621).hypot(z.scale(1.19, -0.521))
    let bud = x.scale(1, 0.511).hypot(z.scale(1.19, -0.729))
    let right = x.scale(1, -0.69).hypot(z.scale(1.19, -0.453))
    let flowers = left.min(bud).min(right).smoothstep(0.01, 0.176).scale(0.54, 0.46)
    let grain = noiseField(x.scale(68), z.scale(177), 173).scale(0.114, 0.938)
    let stone = colorField("#ead5ba").multiply(grain)
    return surface(stone.multiply(contact.multiply(veil).multiply(flowers)))
}
input table: Texture = bakeSurface(tabletop(), 256)

asset Plinth() -> Mesh {
    let core = revolve([
        point2(0m, -1.4m), point2(1.154m, -1.4m),
        point2(1.154m, -0.137m), point2(1.149m, -0.123m),
        point2(1.157m, -0.102m), point2(1.157m, -0.034m),
        point2(1.151m, -0.015m), point2(1.137m, -0.003m),
        point2(1.112m, 0m)
    ], 96).smooth().withTexture(travertine).material(0, 0.59)
    let inlay = cylinder(1.156m, 0.014m, 96).at(0m, -0.123m, 0m)
        .smooth().paint("#c8904d").material(0.87, 0.31).brushed(0.44)
    let top = disk(1.112m, 96).withTexture(table).smoothTextures()
    return merge([core, inlay, top])
}

// Soft window edges on a distant wall keep the label in sharp relief.
asset Plaster() -> Mesh {
    let x = fieldInput("x")
    let height = fieldInput("z").scale(-1)
    let wash = x.scale(-0.73).add(height).smoothstep(-1.52, 1.56)
    let edge = x.scale(1.26).add(height).smoothstep(-1.97, -0.89)
    let tone = colorField(blush).mix(colorField("#f4c69b"), wash)
    let finish = tone.multiply(edge.scale(0.55, 0.45))
    return sheet(12m, 8m, 40, 34).vertexColors(finish).rotate(90deg, 0deg, 0deg)
}

asset Neroli() -> Mesh {
    let flower = Blossom()
    return merge([
        flower.rotate(39deg, -23deg, 5deg).at(-0.621m, 0.092m, 0.438m),
        flower.scale(0.69, 0.69, 0.69).rotate(18deg, 12deg, 3deg).at(-0.511m, 0.046m, 0.613m),
        flower.scale(0.60, 0.60, 0.60).rotate(42deg, -31deg, -4deg).at(0.69m, 0.064m, 0.381m)
    ])
}

const opening = perspective(point3(1.311m, 1.537m, 5.219m), inscriptionPlane, 34deg)
const landing = perspective(point3(-0.751m, 1.15m, 4.906m), inscriptionPlane, 33.1deg)
const display = scene3d([
    object3d("flacon", Flacon.at(0m, -0.507m, 0m), point3(0m, 0.507m, 0m)),
    object3d("plinth", Plinth(), originPoint),
    object3d("blossoms", Neroli(), originPoint),
    object3d("plaster", Plaster(), point3(0m, 1.08m, -2.61m))
], opening, "#ebcaaa")
    .lit(point3(2.51m, 0.76m, 0.57m), warm, 1.74, "#f7efe6", 0.415)
    .withGround("#d3b6ac")
    .withLamp(point3(1.13m, 2.37m, -1.56m), "#ffeee0", 12.2, 3.2m)
    .graded(0.98, "aces")

fn insert() -> Clip {
    let window = [
        panelKey(0s, point3(-2.261m, 1.984m, 1.292m), center, 0.52m, 2.56m, "#fff2df", 7.36, 6deg),
        panelKey(duration, point3(-0.643m, 1.51m, 2.381m), center, 0.76m, 2.77m, "#fff6e8", 4.1, -6deg, "linear")
    ]
    return sceneShot(display, duration).withPanelTrack(window)
        .withViews([viewKey(0s, opening), viewKey(duration, landing, "linear")])
}

video Insert { sequence [insert()] }
export Insert to "solstice.mp4" at 24fps
