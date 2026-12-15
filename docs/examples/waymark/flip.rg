// Rounded bakelite, a stamped twin shell and folded metal hinges.
// The front of the dial faces +Z. The shaft of each drum runs along X.
fn lacquer(s: Mesh, color: String) -> Mesh {
    return s.paint(color).material(0.12, 0.31).clearcoat(0.53, 0.16)
}

pub fn gold(s: Mesh) -> Mesh {
    return s.paint("#e8b264").material(0.86, 0.27)
}

fn graphite(s: Mesh) -> Mesh {
    return s.paint("#171721").material(0.22, 0.46)
}

// A shallow front panel with generous corners, formed before pressing it flat.
fn press(w: Length, h: Length, d: Length, r: Length) -> Mesh {
    return roundedBox(w, h, 0.032m, r, 4).scale(1, 1, d / 0.032m)
}

input logo: Mesh = textMesh("WAYMARK", 0.0053m, 0.001m, 0.0022m, 3)
input patent: Mesh = textMesh("MOD. 17", 0.0048m, 0.001m, 0.001m, 2)

fn windingKey() -> Mesh {
    let knurl = box(0.0016m, 0.0086m, 0.0013m).radial(32, 0.0138m)
    let crown = revolve([
        point2(0m, 0m), point2(0.017m, 0m), point2(0.017m, 0.002m),
        point2(0.0135m, 0.004m), point2(0.0135m, 0.014m), point2(0.011m, 0.016m),
        point2(0m, 0.016m)
    ], 48).smooth(49deg)
    let end = cylinder(0.009m, 0.001m, 40).smooth().at(0m, 0.0165m, 0m)
    let mark = box(0.0015m, 0.001m, 0.006m).at(0m, 0.017m, 0.0048m)
    return merge([
        gold(merge([knurl.at(0m, 0.009m, 0m), crown, mark])),
        lacquer(end, "#b53a20")
    ]).rotate(0deg, 0deg, -90deg).namedPart("crown").at(0.159m, 0.007m, 0.017m)
}

fn rear(color: String) -> Mesh {
    let vent = press(0.0045m, 0.047m, 0.002m, 0.0022m).row(11, 0.004m)
    let grille = vent.row(2, 0.063m).at(0m, 0.011m, -0.0478m)
    let plate = press(0.070m, 0.021m, 0.002m, 0.004m).at(0m, -0.033m, -0.048m)
    let screws = cylinder(0.0022m, 0.002m, 16).rotate(90deg, 0deg, 0deg)
        .row(2, 0.266m).row(2, 0.088m, "y").at(0m, 0m, -0.048m)
    return merge([
        lacquer(roundedBox(0.319m, 0.139m, 0.046m, 0.016m, 5).at(0m, 0m, -0.025m), color).namedPart("back"),
        graphite(merge([grille, plate])).namedPart("vents"),
        gold(merge([screws, patent.rotate(0deg, 180deg, 0deg).at(0m, -0.033m, -0.0494m)])).namedPart("stamps")
    ])
}

pub fn shell(color: String) -> Mesh {
    let case = roundedBox(0.32m, 0.14m, 0.053m, 0.016m, 5).at(0m, 0m, 0.0215m)
    let join = press(0.313m, 0.133m, 0.024m, 0.015m).at(0m, 0m, -0.002m)
    let lip = press(0.291m, 0.111m, 0.009m, 0.013m).at(0m, 0.004m, 0.048m)
    let rim = press(0.287m, 0.107m, 0.009m, 0.012m).at(0m, 0.004m, 0.049m)
    let recess = press(0.275m, 0.097m, 0.007m, 0.009m).at(0m, 0.004m, 0.0511m)
    let bead = cylinder(0.0042m, 0.003m, 32).smooth().rotate(90deg, 0deg, 0deg)
    let glass = sphere(0.0031m, 20, 10).scale(1, 1, 0.65)
        .paint("#ff8850").material(0.25, 0.22, "#ff4a14", 1.9)
    let colon = merge([gold(bead), glass.at(0m, 0m, 0.0016m)])
        .row(2, 0.0196m, "y").at(0m, 0.004m, 0.0556m)
    let label = merge([logo, box(0.044m, 0.001m, 0.001m).row(2, 0.067m)])
    let studs = cylinder(0.0016m, 0.0015m, 18).smooth().rotate(90deg, 0deg, 0deg).row(2, 0.237m)
    return merge([
        rear(color), windingKey(), graphite(join).namedPart("gasket"),
        lacquer(case, color).namedPart("face"),
        gold(lip).namedPart("pinstripe"), graphite(rim).namedPart("rim"),
        recess.paint("#090a0c").material(0, 0.78).namedPart("bed"),
        colon.namedPart("colon"),
        gold(merge([label, studs])).material(0.82, 0.33, "#ff9c43", 0.21).at(0m, -0.057m, 0.0484m).namedPart("crest")
    ])
}

pub fn supports() -> Mesh {
    let base = cylinder(0.015m, 0.005m, 32).smooth().at(0m, 0.0025m, 0m)
    let stool = revolve([point2(0m, 0.005m), point2(0.015m, 0.005m), point2(0.014m, 0.009m),
        point2(0.009m, 0.015m), point2(0.012m, 0.032m), point2(0m, 0.032m)], 32).smooth(53deg)
    return merge([gold(stool), graphite(base)]).namedPart("foot")
        .row(2, 0.192m).row(2, 0.013m, "z")
}

// Thin type-metal inlays on either side of the hinge. Use the same outlines
// for the resting asset and for each side of the moving leaf.
pub fn typeMetal(n: Int) -> Mesh {
    return textMesh(text(n), 0.071m, 0.001m, steps = 5).scale(1.06, 1, 0.28)
}

pub fn flap(type: Mesh, card: String, top: Bool) -> Mesh {
    var side = -1
    if top { side = 1 }
    let y = 0.022m * side
    let half = press(0.057m, 0.0424m, 0.0012m, 0.004m).at(0m, y, 0m)
    let mask = box(0.067m, 0.0424m, 0.009m).at(0m, y, 0m)
    let glyph = type.intersect(mask).at(0m, 0m, 0.00072m)
    let stock = colorField(card)
    let light = stock.red().scale(0.213).add(stock.green().scale(0.715)).add(stock.blue().scale(0.072))
    let ink = colorField("#fff1cd").mix(colorField("#151c23"), light.smoothstep(0.156, 0.226))
    return merge([
        half.paint(card).material(0, 0.52).namedPart("card"),
        glyph.vertexColors(ink).material(0.03, 0.46).namedPart("ink")
    ])
}

// The lacquered center pin and retainers stay fixed on the chassis.
pub fn drum() -> Mesh {
    let axle = cylinder(0.00115m, 0.060m, 16).smooth().rotate(0deg, 0deg, 90deg)
    let clips = roundedBox(0.004m, 0.0095m, 0.0035m, 0.0016m, 2).row(2, 0.052m)
    let pins = cylinder(0.001m, 0.002m, 12).smooth().rotate(90deg, 0deg, 0deg)
        .row(2, 0.054m).at(0m, 0m, 0.0013m)
    let stops = box(0.04m, 0.002m, 0.003m).row(2, 0.0868m, "y").at(0m, 0m, -0.003m)
    return merge([graphite(merge([axle, stops, clips])), gold(pins)]).namedPart("pins")
}

pub fn leaf(top: Mesh, bottom: Mesh) -> Mesh {
    let rear = bottom.rotate(180deg, 0deg, 0deg).at(0m, 0m, -0.00061m)
    return merge([top.at(0m, 0m, 0.00061m).namespaceParts("before"), rear.namespaceParts("after")])
}

pub fn pivot(id: String, face: Mesh, pos: Point3, landing: Time) -> Node3D {
    // Slow release from the detent, free fall and a small rebound.
    return object3d(id, face, pos, "housing").motion([
        poseKey(landing - 360ms, pos),
        poseKey(landing - 288ms, pos, pitch = 8deg),
        poseKey(landing - 213ms, pos, pitch = 30deg),
        poseKey(landing - 147ms, pos, pitch = 67deg),
        poseKey(landing - 84ms, pos, pitch = 116deg),
        poseKey(landing, pos, pitch = 180deg),
        poseKey(landing + 38ms, pos, pitch = 174deg),
        poseKey(landing + 88ms, pos, pitch = 180deg)
    ])
}

// A shallow circular shop window, with a copper reveal between tabletop and base.
pub fn plinth(r: Length, paint: String) -> Mesh {
    let disk = revolve([point2(0m, -0.055m), point2(r - 0.006m, -0.055m), point2(r, -0.052m),
        point2(r, -0.005m), point2(r - 0.005m, 0m), point2(0m, 0m)], 128).smooth(52deg)
    let rim = torus(r, 0.0018m, 128, 8).smooth().row(2, 0.024m, "y")
    let seam = torus(r - 0.013m, 0.001m, 128, 8).smooth()
    return merge([
        lacquer(disk, paint), gold(rim.at(0m, -0.027m, 0m)), gold(seam.at(0m, -0.0003m, 0m))
    ])
}

pub fn porcelain(s: Mesh) -> Mesh {
    return s.paint("#fff0d6").material(0.14, 0.43, "#ffca8b", 0.35)
}

pub fn amber(s: Mesh) -> Mesh {
    return s.paint("#ffc26b").material(0.16, 0.36, "#ff7827", 1.75)
}

pub fn sunrise() -> Mesh {
    let y = fieldInput("y")
    let warm = colorField("#c3331b").mix(colorField("#ffcc6b"), y.smoothstep(-0.21, 0.21))
    let shade = disk(0.224m, 128).rotate(90deg, 0deg, 0deg)
        .vertexColors(warm).material(0, 0.65, "#ff5420", 0.17)
    let hoop = torus(0.235m, 0.0018m, 128, 8).smooth().rotate(90deg, 0deg, 0deg)
    return merge([gold(hoop), shade])
}

pub fn alcove(paint: String) -> Mesh {
    let reed = cylinder(0.025m, 0.98m, 12).smooth().at(0m, 0.3m, 0m)
    let stack = reed.radial(120, 0.965m)
    let light = box(0.0035m, 0.98m, 0.0035m).at(0m, 0.3m, 0m).radial(24, 0.939m)
    let backdrop = box(0.22m, 1m, 0.01m).at(0m, 0.3m, 0m).radial(32, 1m)
    return merge([
        lacquer(stack, paint), backdrop.paint(paint).material(0, 0.84),
        light.paint("#ef8046").material(0.26, 0.31, "#ffc15d", 1.6)
    ])
}

pub fn stationTiles(paint: String) -> Mesh {
    let tile = roundedBox(0.083m, 0.051m, 0.012m, 0.005m, 1).row(10, 0.003m)
    let courses = merge([tile, tile.at(0.043m, 0.054m, 0m)]).row(4, 0.003m, "y")
    let inset = box(0.89m, 0.017m, 0.023m).at(0m, 0.103m, 0.007m)
    let band = box(0.89m, 0.007m, 0.024m).at(0m, 0.08m, 0.003m)
    let grout = box(1m, 0.72m, 0.02m).at(0m, 0m, -0.013m)
    return merge([
        lacquer(courses, paint), lacquer(inset, "#257575"),
        grout.paint("#140f1c").material(0.24, 0.57), gold(band)
    ])
}

pub fn marquee(title: Mesh) -> Mesh {
    let trim = press(0.244m, 0.041m, 0.009m, 0.008m)
    let board = press(0.239m, 0.036m, 0.009m, 0.006m).at(0m, 0m, 0.0012m)
    let bolt = sphere(0.002m, 16).smooth().row(2, 0.218m).at(0m, 0m, 0.0057m)
    let stem = cylinder(0.0028m, 0.19m, 20).smooth().row(2, 0.156m).at(0m, 0.114m, 0m)
    return merge([
        gold(merge([trim, bolt, stem])), lacquer(board, "#092226"),
        porcelain(title.fitWithin(0.185m, 0.021m).place(board, "front")).namedPart("type")
    ])
}

pub fn brackets() -> Mesh {
    let arms = roundedBox(0.006m, 0.012m, 0.061m, 0.002m, 2).row(2, 0.19m).at(0m, 0m, -0.024m)
    let caps = cylinder(0.0042m, 0.011m, 24).smooth().rotate(0deg, 0deg, 90deg).row(2, 0.183m)
    return merge([graphite(arms), gold(caps)])
}

pub fn ticket(title: Mesh) -> Mesh {
    let edge = press(0.185m, 0.03m, 0.009m, 0.005m)
    let face = press(0.179m, 0.024m, 0.009m, 0.004m).at(0m, 0m, 0.0013m)
    let typeface = title.fitWithin(0.15m, 0.015m).place(face, "front")
    return merge([gold(edge), graphite(face), amber(typeface).namedPart("type")])
}

// Physical sounds follow the stop rather than the start of a card.
fn felt(pitch: String) -> Sound {
    return resonate(pitch, 1630ms, [
        overtone(1, 1, 770ms), overtone(1.004, 0.31, 660ms), overtone(2.001, 0.42, 420ms),
        overtone(3.012, 0.084, 131ms), overtone(4.016, 0.116, 245ms),
        overtone(6.046, 0.058, 124ms), overtone(8.074, 0.037, 67ms)
    ], attack = 5ms, release = 422ms)
}

fn bell(pitch: String) -> Sound {
    return resonate(pitch, 1390ms, [
        overtone(1, 1, 840ms), overtone(1.006, 0.39, 643ms), overtone(2.034, 0.393, 764ms),
        overtone(3.141, 0.19, 402ms), overtone(4.737, 0.260, 163ms),
        overtone(6.179, 0.22, 124ms), overtone(8.269, 0.107, 205ms)
    ], attack = 3ms, release = 568ms)
}

pub fn strike(p: Clip, at: Time, pan: Float) -> Clip {
    let route = audioBus("clockwork")
    let slap = resonate("G3", 129ms, [
        overtone(1, 1, 34ms), overtone(2.39, 0.79, 46ms), overtone(5.21, 0.49, 26ms),
        overtone(9.9, 0.34, 31ms), overtone(18.3, 0.4, 13ms)
    ], attack = 1ms, release = 46ms)
    let latch = noiseBand(5600, 42ms, 1810, q = 0.94, seed = 179, attack = 1ms, release = 35ms)
    let rush = noiseBand(1450, 270ms, 247, q = 1.38, seed = 85, attack = 182ms, release = 83ms)
    let cup = noiseBand(794, 93ms, 194, seed = 81, attack = 2ms, release = 76ms)
    return p.score(latch, at - 361ms, 0.084, pan, route).score(rush, at - 254ms, 0.048, pan, route)
        .score(slap, at, 0.385, pan, route).score(latch, at, 0.171, pan, route)
        .score(cup, at + 4ms, 0.142, pan, route).score(slap, at + 88ms, 0.122, pan, route)
        .score(latch, at + 117ms, 0.036, -pan, route)
}

record Tone(at: Float, note: String, gain: Float, pan: Float)
pub fn morning(p: Clip, span: Time) -> Clip {
    let music = audioBus("morning")
    let stereo = audioBus("glass")
    var take = p
    for n in [
        Tone(0.015, "D3", 0.27, -0.18), Tone(0.04, "A3", 0.19, 0.46),
        Tone(0.092, "C#4", 0.14, -0.39), Tone(0.133, "F#4", 0.19, 0.17),
        Tone(0.208, "E4", 0.16, -0.17), Tone(0.29, "A4", 0.19, 0.43),
        Tone(0.365, "G3", 0.246, -0.14), Tone(0.387, "D4", 0.147, -0.53),
        Tone(0.411, "B4", 0.19, 0.42), Tone(0.53, "A4", 0.17, -0.17),
        Tone(0.604, "F#4", 0.205, 0.15), Tone(0.74, "D3", 0.285, -0.09),
        Tone(0.78, "D4", 0.19, -0.39), Tone(0.814, "F#4", 0.143, 0.38)
    ] {
        let note = felt(n.note)
        take = take.score(note, span * n.at, n.gain, n.pan, music)
            .score(note, span * n.at + 141ms, n.gain * 0.124, -n.pan, stereo)
    }
    return take.score(bell("A5"), span * 0.29, 0.115, -0.42, stereo)
        .score(bell("D5"), span * 0.744, 0.163, 0.27, stereo)
        .audioGain(1.16, fadeIn = 5ms, fadeOut = span * 0.144)
}


// Two overlapping passes keep individual noise beds below five seconds
// even when the director doubles the duration.
fn passing(p: Clip, at: Time, span: Time, side: Float, seed: Int) -> Clip {
    let tracks = audioBus("rails")
    let air = noiseBand(348, span, 149, q = 1.67, seed = seed, attack = span * 0.21, release = span * 0.47)
    let hiss = noiseBand(1310, span, 550, q = 0.43, seed = seed + 1, attack = span * 0.47, release = span * 0.41)
    let rumble = noiseBand(96, span, 55, q = 3.72, seed = seed + 2, attack = span * 0.19, release = span * 0.48)
    return p.score(air, at, 0.082, side, tracks).score(hiss, at, 0.051, -side, tracks)
        .score(rumble, at, 0.191, side * 0.43, tracks)
}

pub fn platform(p: Clip, span: Time) -> Clip {
    let signal = audioBus("signal")
    let train = passing(p, 0s, span * 0.625, -0.37, 347)
    return passing(train, span * 0.375, span * 0.625, 0.49, 83)
        .score(felt("B2"), 0s, 0.23, -0.08, signal)
        .score(felt("F#3"), span * 0.08, 0.118, 0.37, signal)
        .score(bell("E5"), span * 0.13, 0.079, -0.46, signal)
        .score(felt("G3"), span * 0.493, 0.132, -0.3, signal)
        .score(bell("B4"), span * 0.631, 0.18, -0.16, signal)
        .score(bell("F#4"), span * 0.711, 0.17, 0.27, signal)
        .audioGain(1.19, fadeIn = 7ms, fadeOut = span * 0.164)
}
