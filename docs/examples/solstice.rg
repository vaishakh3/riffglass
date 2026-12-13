// Solstice | Néroli
// A small citrus still life at the last sun of the day.
// All lettering, glass, fruit, surfaces and sound come from this file.

input stone: Texture = noise(512, 8, 73, "#9d6045", "#ffd9a0", 6, true)
input plaster: Texture = noise(512, 16, 891, "#024241", "#295d58", 5, true)
input grain: Texture = relief(noise(256, 32, 482, "#333333", "#dddddd", 3, true), 1.25)
input pores: Texture = relief(noise(256, 32, 482, "#333333", "#dddddd", 3, true), 3.4)
input skin: Texture = noise(256, 16, 117, "#dc4101", "#ffad0e", 4, true)
input pulp: Texture = noise(128, 16, 71, "#df4500", "#ffbe37", 3, true)
input veins: Texture = noise(256, 4, 83, "#163319", "#719427", 5, true)
input name: Mesh = textMesh("SOLSTICE", 0.087m, 0.0025m, tracking = 0.0185m, steps = 5)
input scent: Mesh = textMesh("NÉROLI", 0.048m, 0.0016m, tracking = 0.022m)
input origin: Mesh = textMesh("EAU DE PARFUM", 0.018m, 0.0013m, tracking = 0.006m, steps = 3)
input measure: Mesh = textMesh("50 ml    1.69 FL OZ", 0.015m, 0.0012m, tracking = 0.004m, steps = 3)

fn gilt(item: Mesh) -> Mesh {
    return item.paint("#fdd087").material(0.96, 0.21)
}

asset Seal() -> Mesh {
    var rays = [
        cylinder(0.043m, 0.003m, 28).smooth().rotate(90deg, 0deg, 0deg),
        box(0.242m, 0.003m, 0.003m).at(0m, -0.067m, 0m),
        box(0.151m, 0.003m, 0.003m).at(0m, -0.081m, 0m)
    ]
    for i in range(21) {
        let beam = box(0.0035m, 0.028m, 0.003m).at(0m, 0.072m, 0m).rotate(0deg, 0deg, i * 12deg - 120deg)
        rays = rays.append(beam)
    }
    return gilt(merge(rays))
}

asset Label() -> Mesh {
    let paper = roundedBox(0.961m, 0.85m, 0.011m, 0.005m, 2)
        .paint("#ffefd3").material(0, 0.78).withNormalMap(grain, 0.25, 4)
    let ink = merge([name.at(0m, 0.043m, 0m), scent.at(0m, -0.088m, 0m),
        origin.at(0m, -0.248m, 0m), measure.at(0m, -0.301m, 0m)])
        .paint("#142724").material(0, 0.61).at(0m, 0m, 0.0068m)
    let edges = gilt(merge([
        box(0.895m, 0.004m, 0.001m).at(0m, 0.391m, 0m),
        box(0.895m, 0.004m, 0.001m).at(0m, -0.391m, 0m),
        box(0.004m, 0.78m, 0.001m).at(0.4455m, 0m, 0m),
        box(0.004m, 0.78m, 0.001m).at(-0.4455m, 0m, 0m),
        box(0.102m, 0.003m, 0.001m).at(0m, -0.169m, 0m)
    ])).at(0m, 0m, 0.006m)
    return merge([paper, ink, edges, Seal().at(0m, 0.228m, 0.0076m)])
}

asset Cap() -> Mesh {
    let collar = revolve([
        point2(0m, 0m), point2(0.191m, 0m), point2(0.205m, 0.017m),
        point2(0.205m, 0.078m), point2(0.196m, 0.087m), point2(0.177m, 0.087m),
        point2(0.177m, 0.119m), point2(0m, 0.119m)
    ], 56).smooth()
    let stopper = revolve([
        point2(0m, 0.119m), point2(0.306m, 0.119m), point2(0.322m, 0.124m),
        point2(0.332m, 0.138m), point2(0.332m, 0.552m), point2(0.325m, 0.566m),
        point2(0.306m, 0.574m), point2(0m, 0.574m)
    ], 64).smooth().paint("#102621").material(0.4, 0.24).clearcoat()
    var band = [collar,
        cylinder(0.335m, 0.022m, 64).smooth().at(0m, 0.176m, 0m),
        cylinder(0.335m, 0.009m, 64).smooth().at(0m, 0.202m, 0m),
        cylinder(0.335m, 0.012m, 64).smooth().at(0m, 0.532m, 0m),
        cylinder(0.255m, 0.005m, 64).smooth().at(0m, 0.574m, 0m)]
    for i in range(72) {
        let rod = cylinder(0.0105m, 0.318m, 8).smooth(61deg).at(0m, 0.367m, 0.331m)
        band = band.append(rod.rotate(0deg, i * 5deg, 0deg))
    }
    return merge([stopper, gilt(merge(band))])
}

asset SolsticeBottle() -> Mesh {
    let flask = roundedBox(1.30m, 1.42m, 0.74m, 0.15m, 7)
        .glass(0.74m, 1.52, "#fff9ef", 1m).at(0m, 0.71m, 0m)
    let essence = roundedBox(1.152m, 1.115m, 0.60m, 0.097m, 6)
        .glass(0.6m, 1.36, "#ff9d26", 0.59m).at(0m, 0.728m, 0m)
    return merge([flask, essence, Label().at(0m, 0.76m, 0.3756m), Cap().at(0m, 1.4195m, 0m)])
}

asset Leaf() -> Mesh {
    let blade = loft([
        section(-0.39m, 0.008m, 0.006m, y = -0.051m),
        section(-0.25m, 0.202m, 0.012m, y = 0.013m),
        section(-0.06m, 0.297m, 0.041m, x = 0.02m, y = 0.061m),
        section(0.1m, 0.274m, 0.038m, x = 0.016m, y = 0.062m),
        section(0.26m, 0.173m, 0.016m, y = 0.03m),
        section(0.39m, 0.006m, 0.003m, y = -0.01m)
    ], 8, 2).smooth(66deg).withTexture(veins).withNormalMap(grain, 0.2, 2).material(0, 0.32)
    let midrib = loft([
        section(-0.46m, 0.016m, 0.016m, y = -0.065m),
        section(-0.24m, 0.011m, 0.011m, y = 0.023m),
        section(-0.05m, 0.009m, 0.009m, x = 0.02m, y = 0.081m),
        section(0.1m, 0.008m, 0.008m, x = 0.016m, y = 0.082m),
        section(0.26m, 0.003m, 0.003m, y = 0.038m)
    ], 6, 2).smooth().paint("#9caa46")
    return merge([blade, midrib])
}

asset Fruit() -> Mesh {
    let peel = sphere(0.52m, 48).smooth().scale(1, 0.93, 1)
        .withTexture(skin).withNormalMap(pores, 0.78, 4).material(0, 0.5).clearcoat(0.27, 0.37)
    let stem = cone(0.037m, 0.169m, 10).paint("#687031").at(0m, 0.519m, 0m)
    let leaf = Leaf().rotate(-15deg, -115deg, 24deg).at(-0.383m, 0.617m, -0.15m)
    return merge([peel, stem, leaf])
}

asset Blossom() -> Mesh {
    let petal = sphere(0.076m, 12).smooth().scale(0.61, 0.19, 1).paint("#fff6da")
    var parts = [sphere(0.033m, 10).smooth().paint("#ffaf08")]
    for i in range(5) {
        parts = parts.append(petal.at(0m, -0.004m, 0.074m).rotate(-7deg - seeded(81, i) * 17deg, i * 72deg, 0deg))
    }
    for i in range(12) {
        let stem = cylinder(0.002m, 0.043m, 6).paint("#fffba1").at(0m, 0.022m, 0.014m)
        let dot = sphere(0.006m, 6).paint("#ff8d04").at(0m, 0.044m, 0.014m)
        parts = parts.append(merge([stem, dot]).rotate(-25deg + 51deg * (i % 2), i * 30deg, 0deg))
    }
    return merge(parts)
}

// A breeze moves the whole branch, including every shadow it throws.
asset Bough() -> Mesh {
    let twig = loft([
        section(0m, 0.046m, 0.038m),
        section(0.49m, 0.037m, 0.033m, x = 0.06m, y = 0.02m),
        section(1.07m, 0.032m, 0.031m, x = -0.01m, y = -0.08m),
        section(1.52m, 0.021m, 0.023m, x = 0.17m, y = -0.23m),
        section(1.97m, 0.009m, 0.01m, x = 0.04m, y = -0.5m)
    ], 8, 4).smooth().paint("#3e3718").rotate(0deg, 90deg, 0deg)
    var parts = [twig]
    let leaf = Leaf().at(0m, 0.067m, 0.447m)
    for i in range(16) {
        let x = 0.19 + 1.76 * i / 15
        let side = 1 - 2 * (i % 2)
        let s = 0.63 + 0.56 * seeded(80, i)
        let turn = -21deg + seeded(18, i) * 90deg + side * 54deg
        let frond = leaf.scale(s, s, s).rotate(39deg + seeded(24, i) * 80deg, seeded(92, i) * 34deg, turn)
        parts = parts.append(frond.at(x * 1m, -0.065m * x * x * x, -0.07m))
    }
    let bloom = Blossom().rotate(102deg, 0deg, 14deg)
    return merge([merge(parts), bloom.at(1.72m, -0.321m, 0.052m), bloom.scale(0.68, 0.68, 0.68).at(1.6m, -0.42m, 0.084m)])
}

asset HalfOrange() -> Mesh {
    let peel = revolve([
        point2(0m, -0.46m), point2(0.15m, -0.437m), point2(0.28m, -0.367m),
        point2(0.37m, -0.279m), point2(0.438m, -0.154m), point2(0.46m, -0.028m),
        point2(0.46m, 0m), point2(0m, 0m)
    ], 56).smooth().withTexture(skin).withNormalMap(pores, 0.7, 4).material(0, 0.48)
    let pith = cylinder(0.45m, 0.01m, 56).smooth().paint("#ffdf94").at(0m, 0.004m, 0m)
    let segment = extrude([
        point2(0.052m, -0.009m), point2(0.377m, -0.115m), point2(0.398m, -0.107m),
        point2(0.409m, -0.069m), point2(0.414m, 0m), point2(0.408m, 0.073m),
        point2(0.398m, 0.107m), point2(0.375m, 0.114m), point2(0.048m, 0.008m)
    ], 0.009m).rotate(-90deg, 0deg, 0deg).material(0, 0.39).clearcoat(0.43)
    var pieces = [peel, pith]
    let cell = sphere(0.015m, 6).smooth(81deg).material(0, 0.26).clearcoat(0.35)
    for i in range(10) {
        let red = segment.withTexture(pulp).withNormalMap(pores, 0.55, 2)
        pieces = pieces.append(red.rotate(0deg, i * 36deg, 0deg).at(0m, 0.013m, 0m))
        for j in range(37) {
            let k = i * 37 + j
            let distance = 0.054m + 0.314m * sqrt(seeded(12, k))
            let angle = i * 36deg - 14.4deg + 28.8deg * seeded(90, k)
            var tint = "#ff9811"
            if seeded(4, k) <= 0.46 { tint = "#fd6f05" }
            let bead = cell.scale(1.2 + 1.4 * seeded(7, k), 0.36 + 0.36 * seeded(9, k), 0.8)
                .paint(tint)
            pieces = pieces.append(bead.at(distance, 0.016m, 0m).rotate(0deg, angle, 0deg))
        }
    }
    return merge(pieces)
}

asset Plinth() -> Mesh {
    let rim = revolve([
        point2(0m, -0.43m), point2(1.118m, -0.43m), point2(1.154m, -0.402m),
        point2(1.154m, -0.058m), point2(1.149m, -0.029m), point2(1.136m, -0.008m),
        point2(1.113m, 0m), point2(0m, 0m)
    ], 64).smooth().withTexture(stone).withNormalMap(grain, 0.75, 3).material(0, 0.84)
    let edge = gilt(cylinder(1.155m, 0.008m, 64).smooth().at(0m, -0.348m, 0m))
    let table = box(28m, 0.22m, 20m).at(0m, -0.54m, 0m)
        .withTexture(stone).repeatTextures(6, 5).withNormalMap(grain, 0.65, 4).material(0, 0.94)
    return merge([rim, edge, table])
}

asset Room() -> Mesh {
    let wall = box(25m, 8m, 0.5m).at(0m, 2m, -5.5m)
        .withTexture(plaster).repeatTextures(4, 3).withNormalMap(grain, 0.38, 2)
    let left = box(0.014m, 4.5m, 1.32m).at(-3.4m, 2.25m, 1.8m)
        .paint("#000000").material(0, 1, "#fff4e0", 6.7)
    let right = box(0.014m, 3.92m, 1.1m).at(3.34m, 2.2m, 1.1m)
        .paint("#000000").material(0, 1, "#d9f6ff", 5)
    let bounce = box(3.6m, 2.4m, 0.015m).at(0m, 3.3m, 5.76m)
        .paint("#000000").material(0, 1, "#fff4e6", 6)
    return merge([wall, left, right, bounce])
}

const center = point3(0m, 0m, 0m)
const front = point3(0m, 0.91m, 0.23m)
const ember = perspective(point3(1.48m, 0.72m, 1.78m), point3(0.612m, 0.116m, 0.552m), 26deg).rolled(-9deg)
const script = perspective(point3(0.63m, 0.965m, 2.31m), point3(0.046m, 0.795m, 0.385m), 26deg).rolled(-3deg)
const start = perspective(point3(1.38m, 1.3m, 5.45m), front, 31deg)
const end = perspective(point3(-0.51m, 1.14m, 5.16m), front, 30deg)
const branches = Bough()
const overhead = point3(-3.3m, 2.7m, 0.34m)
const studio = scene3d([
    object3d("branch", branches, overhead).motion([
        poseKey(0s, overhead, -7deg, roll = -7deg),
        poseKey(2s, overhead, 4deg, roll = -3deg),
        poseKey(4s, overhead, -4deg, roll = -5deg)
    ]),
    object3d("shade", branches.rotate(-40deg, 98deg, 20deg).scale(1.6, 1.6, 1.6), point3(-3.3m, 3m, 0.75m)),
    object3d("flower", Blossom().rotate(34deg, 19deg, 4deg), point3(0.652m, 0.103m, 0.661m)),
    object3d("bud", Blossom().scale(0.79, 0.79, 0.79).rotate(47deg, -18deg, -9deg), point3(0.857m, 0.097m, 0.502m)),
    object3d("stem", Leaf().rotate(6deg, -49deg, 3deg), point3(0.695m, 0.017m, 0.562m)),
    object3d("bokeh", branches.rotate(20deg, 180deg, 11deg), point3(3.54m, 2.61m, 1.3m)),
    object3d("bottle", SolsticeBottle(), point3(0m, 0.001m, 0m)),
    object3d("table", Plinth(), center),
    object3d("walls", Room(), center),
    object3d("fruit", Fruit().rotate(0deg, 22deg, 8deg), point3(-1.64m, 0.058m, -0.19m)),
    object3d("slice", HalfOrange().rotate(38deg, -29deg, -10deg), point3(1.60m, 0.024m, 0.07m)),
    object3d("leaf", Leaf().rotate(11deg, -67deg, 9deg), point3(-1.32m, -0.342m, 0.94m))
], start, "#163432")
    .lit(point3(-2.35m, 3.4m, -1.63m), "#ffe5bf", 2.65, "#e1efff", 0.32)
    .withGround("#ecb074")
    .withLamp(point3(-1.8m, 2.7m, -3.65m), "#bbece1", 7.5, 6m)
    .graded(0.78, "aces")

// Pair each glass strike with a quieter reflection off the opposite wall.
// The upper partials decay first, leaving just the body of the note.
fn chime(film: Clip, at: Time, hz: Float, level: Float, pan: Float) -> Clip {
    let glass = audioBus("glass")
    let note = tone(hz, 2.24s)
    return film
        .score(note, at, level, pan, glass)
        .score(tone(hz * 1.0021, 1.74s), at + 2ms, level * 0.31, pan * -0.57, glass)
        .score(tone(hz * 2.734, 483ms), at, level * 0.14, pan, glass)
        .score(tone(hz * 5.122, 171ms), at, level * 0.055, pan, glass)
        .score(note, at + 188ms, level * 0.21, pan * -1, glass)
        .score(note, at + 375ms, level * 0.09, pan, glass)
}

fn score(film: Clip) -> Clip {
    let breeze = audioBus("breeze")
    let strings = audioBus("strings")
    let leaves = film
        .score(noiseBand(830, 5s, 310, q = 0.52, seed = 97, attack = 1.3s, release = 2s), 0s, 0.046, -0.75, breeze)
        .score(noiseBand(192, 5s, 1050, q = 0.66, seed = 865, attack = 2.5s, release = 2.3s), 0s, 0.048, 0.75, breeze)
        .score(noiseBand(322, 1480ms, 4600, seed = 143, attack = 980ms, release = 500ms), 730ms, 0.056, 0.24, breeze)
        .score(noiseBand(2060, 1.48s, 261, seed = 998, attack = 190ms, release = 1.29s), 1550ms, 0.072, -0.36, breeze)
    let pad = leaves
        .score(tone(146.83, 3.7s), 0s, 0.21, -0.15, strings)
        .score(tone(220, 3.1s), 0s, 0.13, 0.17, strings)
        .score(tone(369.99, 2.7s), 0s, 0.08, -0.33, strings)
        .score(tone(117.1, 296ms, 48.5), 1750ms, 0.16, 0, strings)
        .score(tone(73.42, 3.25s), 1750ms, 0.22, 0, strings)
        .score(tone(146.88, 3.25s), 1751ms, 0.21, -0.1, strings)
        .score(tone(220, 3.244s), 1756ms, 0.18, 0.34, strings)
        .score(tone(277.18, 3.205s), 1795ms, 0.08, -0.43, strings)
        .score(tone(329.63, 3.158s), 1842ms, 0.08, 0.18, strings)
    var mix = chime(pad, 65ms, 587.33, 0.16, -0.32)
    mix = chime(mix, 625ms, 880, 0.128, 0.44)
    mix = chime(mix, 1s, 1108.73, 0.094, -0.17)
    mix = chime(mix, 1750ms, 739.99, 0.19, 0.09)
    mix = chime(mix, 2500ms, 659.25, 0.112, -0.48)
    mix = chime(mix, 2875ms, 880, 0.091, 0.37)
    mix = chime(mix, 3250ms, 1174.66, 0.082, 0.16)
    return mix.audioGain(1, fadeIn = 180ms, fadeOut = 970ms)
}

// Use eight shutter poses for the final five-second film.
// Each pose contributes a different part of the same sample sequence.
video Solstice {
    let detail = sceneShot(studio, 1.75s)
        .withViews([viewKey(0s, ember), viewKey(1.75s, script)])
        .withLens(0.128m, blades = 8)
        .withFocus([focusKey(0s, 1.51m), focusKey(0.38s, 1.59m),
            focusKey(1.32s, 1.965m), focusKey(1.75s, 2.02m)])
        .pathTraced(samples = 3, bounces = 2, seed = 342, clamp = 16, denoise = true,
            photons = 131072, radius = 0.01m, sunAngle = 3deg)
    let wide = sceneShot(studio, 3.25s)
        .withViews([viewKey(0s, start), viewKey(3.25s, end)])
        .withLens(0.28m, blades = 8)
        .pathTraced(samples = 3, bounces = 2, seed = 342, clamp = 16, denoise = true,
            photons = 98304, radius = 0.015m, sunAngle = 3deg)
    let edit = compose([detail.shot("blossom"), wide.shot("solstice")])
    sequence [score(edit)]
}
export Solstice to "solstice.mp4" at 24fps
export SolsticeBottle to "bottle.glb"
