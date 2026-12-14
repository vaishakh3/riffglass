// Sidereal
// A mechanical study in blue enamel and warm gold.
// The watch faces +Z. Its one-meter case radius is a studio scale.

const x = fieldInput("u").scale(2, -1)
const y = fieldInput("v").scale(-2, 1)
const r = x.hypot(y)
const azimuth = y.atan2(x).scale(0.1591549431)
const curl = r.scale(9.5).add(azimuth.scale(12).wave().scale(0.4))
const left = azimuth.scale(48).add(curl).wave()
const right = azimuth.scale(-48).add(curl).wave()
const cut = left.min(right).scale(0.88, 0.12)
const radial = azimuth.scale(150).add(r.scale(0.2)).wave()
const rim = r.smoothstep(0.63, 0.71)
const grooves = cut.mix(radial, rim)
const stipple = noiseField(x.scale(390), y.scale(390), 87)
const blue = colorField("#020c27").mix(colorField("#126790"),
    grooves.scale(0.57, 0.09).add(stipple.scale(0.12)).multiply(rim.scale(-0.45, 1)))
const lacquer = surface(blue).withMetallic(fieldValue(0.29)).withRoughness(stipple.scale(0.054, 0.394))
input dialRelief: Texture = relief(bakeSurface(lacquer, 512), 2.5)
input hide: Texture = noise(256, 16, 167, "#040812", "#203040", 4, true)
input pores: Texture = relief(noise(256, 32, 982, "#101010", "#e0e0e0", 3, true), 1.65)
input brand: Mesh = textMesh("RIFFGLASS", 0.054m, 0.003m, tracking = 0.014m, steps = 5)
input model: Mesh = textMesh("SIDEREAL", 0.026m, 0.002m, tracking = 0.012m)
input movement: Mesh = textMesh("AUTOMATIC", 0.021m, 0.002m, tracking = 0.006m)

fn gold(item: Mesh) -> Mesh {
    return item.paint("#ffca83").material(0.96, 0.19)
}

fn satin(item: Mesh) -> Mesh {
    return item.paint("#e2a264").material(0.94, 0.32)
}

fn ivory(item: Mesh) -> Mesh {
    return item.paint("#fff4cd").material(0.16, 0.38, "#ffda9c", 0.15)
}

fn dark(item: Mesh) -> Mesh {
    return item.paint("#071126").material(0.51, 0.28)
}

fn ring(size: Length, wire: Length, depth: Length) -> Mesh {
    return torus(size, wire, 192, 12).smooth()
        .rotate(90deg, 0deg, 0deg).at(0m, 0m, depth)
}

fn plug(size: Length, thickness: Length, depth: Length) -> Mesh {
    return cylinder(size, thickness, 96).smooth()
        .rotate(90deg, 0deg, 0deg).at(0m, 0m, depth)
}

asset Case() -> Mesh {
    let bezel = revolve([
        point2(0.842m, -0.031m), point2(0.974m, -0.031m),
        point2(0.99m, -0.012m), point2(0.991m, 0.007m),
        point2(0.976m, 0.023m), point2(0.969m, 0.049m),
        point2(0.968m, 0.071m), point2(0.964m, 0.089m),
        point2(0.953m, 0.124m), point2(0.934m, 0.15m),
        point2(0.915m, 0.161m), point2(0.893m, 0.164m),
        point2(0.878m, 0.162m), point2(0.868m, 0.148m),
        point2(0.86m, 0.13m), point2(0.856m, 0.109m),
        point2(0.85m, 0.1m)
    ], 224).smooth(44deg).rotate(90deg, 0deg, 0deg)
    let wall = revolve([
        point2(0m, -0.306m), point2(0.887m, -0.306m),
        point2(0.967m, -0.25m), point2(0.992m, -0.214m),
        point2(1m, -0.19m), point2(1m, -0.061m),
        point2(0.993m, -0.04m), point2(0.972m, -0.02m),
        point2(0m, -0.02m)
    ], 256).smooth().rotate(90deg, 0deg, 0deg)
    return merge([gold(bezel), satin(wall), dark(ring(0.968m, 0.006m, 0.04m)),
        gold(ring(0.998m, 0.007m, -0.184m)), dark(ring(0.846m, 0.005m, 0.1m)),
        gold(ring(0.842m, 0.005m, 0.014m)), dark(ring(0.982m, 0.004m, -0.028m))])
}

fn lug(side: Float) -> Mesh {
    return loft([
        section(0.678m, 0.143m, 0.245m, x = 0.593m * side, y = 0.114m, exponent = 5),
        section(0.83m, 0.177m, 0.239m, x = 0.579m * side, y = 0.119m, exponent = 5),
        section(1.036m, 0.132m, 0.207m, x = 0.564m * side, y = 0.16m, exponent = 5),
        section(1.157m, 0.088m, 0.145m, x = 0.546m * side, y = 0.226m, exponent = 4),
        section(1.187m, 0.065m, 0.088m, x = 0.538m * side, y = 0.251m, exponent = 4)
    ], 20, 5).smooth().rotate(-90deg, 0deg, 0deg)
}

asset Crown() -> Mesh {
    let neck = merge([plug(0.081m, 0.12m, -0.064m), plug(0.129m, 0.088m, 0m),
        torus(0.116m, 0.014m, 96, 12).smooth().rotate(90deg, 0deg, 0deg).at(0m, 0m, 0.047m)])
    var flutes = [neck]
    let tooth = roundedBox(0.01m, 0.014m, 0.086m, 0.004m, 1).at(0m, 0.13m, 0m)
    for i in range(40) {
        flutes = flutes.append(tooth.rotate(0deg, 0deg, i * 9deg))
    }
    let jewel = sphere(0.104m, 48).scale(1, 1, 0.29).smooth().paint("#063e71")
        .material(0.78, 0.18).clearcoat().at(0m, 0m, 0.042m)
    return merge([gold(merge(flutes)), jewel]).rotate(0deg, 90deg, 0deg).at(1.08m, 0m, -0.116m)
}

asset Band() -> Mesh {
    let strap = loft([
        section(0.902m, 0.99m, 0.08m, y = 0.12m, exponent = 4),
        section(1.016m, 1m, 0.196m, y = 0.131m, exponent = 4),
        section(1.11m, 0.99m, 0.16m, y = 0.157m, exponent = 4),
        section(1.32m, 0.931m, 0.112m, y = 0.246m, exponent = 4),
        section(1.7m, 0.866m, 0.104m, y = 0.42m, exponent = 4),
        section(2.6m, 0.842m, 0.097m, y = 1.01m, exponent = 4),
        section(4m, 0.82m, 0.087m, y = 2.03m, exponent = 4)
    ], 24, 4).smooth().rotate(-90deg, 0deg, 0deg)
        .withTexture(hide).withNormalMap(pores, 0.75, 6).smoothTextures().material(0.05, 0.49)
    let pin = cylinder(0.031m, 1.16m, 28).smooth().rotate(0deg, 0deg, 90deg).at(0m, 1.021m, -0.152m)
    let stitch = roundedBox(0.009m, 0.052m, 0.01m, 0.004m, 1).rotate(-27deg, 0deg, 0deg)
    var thread: List<Mesh> = []
    for i in range(10) {
        let d = 0.081m * i
        let across = 0.423m - d * 0.079
        let z = -0.098m - d * 0.515
        thread = thread.append(stitch.at(across, 1.1m + d, z))
        thread = thread.append(stitch.at(0m - across, 1.1m + d, z))
    }
    let lugs = merge([lug(1), lug(-1), pin])
    return merge([strap, gold(lugs), merge(thread).paint("#aa7846").material(0.14, 0.59)])
}

asset Face() -> Mesh {
    var edge: List<Point2> = []
    for i in range(180) {
        edge = edge.append(point2(0.87m * cos(2deg * i), 0.87m * sin(2deg * i)))
    }
    return extrude(edge, 0.024m).withSurface(lacquer)
        .withNormalMap(dialRelief, 0.32).smoothTextures().clearcoat(0.07, 0.29).at(0m, 0m, -0.012m)
}

asset Index() -> Mesh {
    let major = roundedBox(0.039m, 0.14m, 0.024m, 0.008m, 2).at(0m, 0.709m, 0.014m)
    let lume = roundedBox(0.015m, 0.098m, 0.006m, 0.002m, 1).at(0m, 0.71m, 0.027m)
    let baton = merge([gold(major), ivory(lume)])
    var marks = [baton.at(-0.031m, 0m, 0m), baton.at(0.031m, 0m, 0m)]
    let minute = ivory(box(0.007m, 0.024m, 0.003m)).at(0m, 0.809m, 0.005m)
    let hour = gold(box(0.014m, 0.038m, 0.008m)).at(0m, 0.81m, 0.009m)
    for i in range(60) {
        let angle = i * 6deg
        if i % 5 == 0 {
            marks = marks.append(hour.rotate(0deg, 0deg, angle))
            if i > 0 {
                marks = marks.append(baton.rotate(0deg, 0deg, angle))
            }
        } else {
            marks = marks.append(minute.rotate(0deg, 0deg, angle))
        }
    }
    return merge([merge(marks), satin(ring(0.792m, 0.002m, 0.005m)),
        gold(ring(0.607m, 0.002m, 0.005m)), dark(ring(0.614m, 0.005m, 0.002m))])
}

asset Star() -> Mesh {
    return extrude([point2(0m, 0.028m), point2(0.004m, 0.005m),
        point2(0.021m, 0m), point2(0.004m, -0.005m),
        point2(0m, -0.028m), point2(-0.004m, -0.005m),
        point2(-0.021m, 0m), point2(-0.004m, 0.005m)], 0.003m)
}

asset Midnight() -> Mesh {
    let sky = plug(0.178m, 0.007m, 0.005m).paint("#071633").material(0.32, 0.28)
    let phase = plug(0.088m, 0.004m, 0.012m).paint("#ecb665").material(0.71, 0.29, "#f6b05b", 0.08).at(-0.041m, 0.017m, 0m)
    let shade = plug(0.083m, 0.004m, 0.017m).paint("#071633").material(0.32, 0.28)
        .at(0.001m, 0.049m, 0m).castsShadow(false)
    let star = Star()
    let stars = ivory(merge([
        star.at(0.072m, 0.023m, 0.022m),
        star.scale(0.66, 0.66, 1).at(0m, 0.094m, 0.022m),
        star.scale(0.55, 0.55, 1).at(0.117m, -0.043m, 0.022m),
        star.scale(0.53, 0.53, 1).at(0.034m, -0.083m, 0.022m),
        star.scale(0.37, 0.37, 1).at(-0.083m, -0.101m, 0.022m),
        star.scale(0.32, 0.32, 1).at(-0.107m, 0.089m, 0.022m),
        star.scale(0.29, 0.29, 1).at(-0.009m, -0.122m, 0.022m)
    ])).castsShadow(false)
    let frame = merge([dark(ring(0.184m, 0.012m, 0.006m)),
        gold(ring(0.175m, 0.006m, 0.012m)), satin(ring(0.199m, 0.002m, 0.005m))])
    return merge([sky, phase, shade, stars, frame]).at(0m, -0.363m, 0m)
}

asset Signed() -> Mesh {
    let mark = merge([Star().scale(2.1, 1.7, 1),
        Star().scale(1.13, 1, 1).rotate(0deg, 0deg, 45deg).at(0m, 0m, 0.003m)])
    let letters = merge([brand.at(0m, 0.322m, 0.006m), model.at(0m, 0.24m, 0.006m),
        movement.at(0m, -0.128m, 0.006m)])
    return merge([ivory(mark).at(0m, 0.452m, 0.007m),
        ivory(letters).castsShadow(false)])
}

asset Hand() -> Mesh {
    let blade = extrude([point2(-0.032m, -0.09m), point2(0.032m, -0.09m),
        point2(0.041m, 0.33m), point2(0m, 0.705m), point2(-0.041m, 0.33m)], 0.012m)
    let inlay = extrude([point2(-0.014m, 0.1m), point2(0.014m, 0.1m),
        point2(0.018m, 0.33m), point2(0m, 0.57m), point2(-0.018m, 0.33m)], 0.003m)
    let edge = roundedBox(0.006m, 0.418m, 0.006m, 0.002m, 1).at(-0.029m, 0.152m, 0.006m)
    return merge([gold(blade), satin(edge), ivory(inlay.at(0m, 0m, 0.007m))])
}

asset Sweep() -> Mesh {
    let needle = merge([box(0.008m, 0.923m, 0.006m).at(0m, 0.3215m, 0m),
        torus(0.027m, 0.005m, 64, 10).smooth().rotate(90deg, 0deg, 0deg).at(0m, -0.128m, 0m)])
    return merge([needle.paint("#ff5626").material(0.43, 0.23, "#ff2f04", 0.16),
        gold(plug(0.031m, 0.014m, 0.006m)), dark(plug(0.017m, 0.006m, 0.014m))])
}

const band = Band()
const shell = merge([Case(), Crown(), Face(), Index(), Midnight(), Signed(), band,
    band.rotate(0deg, 0deg, 180deg)]).namedPart("case")
const minute = Hand().scale(0.77, 1.06, 0.8).at(0m, 0m, 0.063m).namedPart("minute")
const hour = Hand().scale(1.1, 0.71, 1).at(0m, 0m, 0.042m).namedPart("hour")
const second = Sweep().at(0m, 0m, 0.081m).namedPart("second")
const Watch = merge([shell, minute.rotate(0deg, 0deg, -54deg),
    hour.rotate(0deg, 0deg, 55.5deg), second.rotate(0deg, 0deg, -102deg)])
export Watch to "watch.glb"

const origin = point3(0m, 0m, 0m)
const beat = 125ms
const pairs = 32
const beats = pairs * 2
const runtime = beat * beats

// Eight beats per second. Each release advances 3/4 of a degree.
// Every camera uses this clock, including during the cut to the crown.
fn escapement() -> List<PoseKey> {
    var track: List<PoseKey> = []
    for i in range(beats) {
        let start = beat * i
        let angle = -102deg - i * 0.75deg
        track = track.append(poseKey(start, origin, roll = angle))
        track = track.append(poseKey(start + 38ms, origin, roll = angle - 0.75deg))
    }
    return track
}

const start = perspective(point3(1.58m, -1.31m, 2.93m), origin, 34deg).rolled(32deg)
const finish = perspective(point3(0.46m, -0.39m, 3.93m), origin, 36deg).rolled(17deg)
const wash = fieldInput("x").scale(0.116, 0.36)
    .hypot(fieldInput("y").scale(0.121, -0.19)).oneMinus().saturate().power(2.7)
const navy = colorField("#040913").mix(colorField("#235679"), wash)
const sweep = box(29m, 29m, 0.02m)
    .material(1, 1).withSurface(surface(colorField("#000000")).withEmission(navy)).castsShadow(false)
const set = scene3d([
    object3d("case", shell, origin),
    object3d("hours", hour, origin).motion([
        poseKey(0s, origin, roll = 55.5deg), poseKey(runtime, origin, roll = 55.433333deg)
    ]),
    object3d("minutes", minute, origin).motion([
        poseKey(0s, origin, roll = -54deg), poseKey(runtime, origin, roll = -54.8deg)
    ]),
    object3d("seconds", second, origin).motion(escapement(), "smooth"),
    object3d("sweep", sweep, point3(0m, 0m, -2.4m))
], finish, "#040913")
    .lit(point3(-5m, 3.7m, 3.38m), "#ffecd2", 1.44, "#dae9ff", 0.1)
    .withShadows()
    .withPanel(point3(-2.6m, 1.8m, 0.6m), origin, 1m, 4m, "#ffd39b", 4.7, 16deg)
    .withPanel(point3(1.85m, 1.2m, -0.65m), origin, 0.68m, 3m, "#a6d8ff", 6, -18deg)
    .withPanel(point3(0.73m, -2.2m, 1.8m), origin, 3m, 0.34m, "#f5e3d1", 3, 5deg)
    .withBloom(0.125, 1.4)
    .graded(0.87, "aces")

const moon = perspective(point3(-0.81m, -1.05m, 0.98m), point3(-0.05m, -0.352m, 0.014m), 23deg).rolled(-12deg)
const star = perspective(point3(-0.43m, -1.3m, 1.39m), point3(0.05m, -0.294m, 0.025m), 21deg).rolled(-6deg)
const crown = perspective(point3(2.13m, -0.37m, 0.32m), point3(1.109m, -0.014m, -0.114m), 28deg).rolled(53deg)
const bezelView = perspective(point3(1.9m, 0.28m, 0.965m), point3(0.964m, 0.012m, -0.058m), 28deg).rolled(41deg)

fn picture() -> Clip {
    let all = sceneShot(set, runtime)
    let detail = all.withViews([viewKey(0s, moon), viewKey(2s, star, "linear")])
        .withLens(0.057m, samples = 8, blades = 7, sampling = "joint")
        .trim(0s, 2s)
        .withPanelTrack([
        panelKey(0s, point3(0.4m, 0.54m, 2m), origin, 0.42m, 3m, "#c5efff", 3.4, 18deg),
        panelKey(2s, point3(1.82m, 1.38m, 2.06m), origin, 0.67m, 3.4m, "#ffedba", 2.5, 11deg)
    ])
    let jewel = all.withViews([viewKey(2s, crown), viewKey(3.5s, bezelView, "linear")])
        .withLens(0.042m, samples = 8, blades = 7, sampling = "joint")
        .trim(2s, 3.5s)
        .withPanelTrack([
        panelKey(0s, point3(2.6m, -1.6m, -0.3m), origin, 0.31m, 3m, "#ffd99a", 4, 34deg),
        panelKey(1.5s, point3(3m, 1.2m, 1.4m), origin, 0.55m, 2.7m, "#cae9ff", 4, 43deg)
    ])
    let hero = all.withViews([viewKey(3.5s, start), viewKey(runtime, finish, "out")])
        .trim(3.5s, runtime)
        .withPanelTrack([
        panelKey(0s, point3(-2.5m, 1.58m, 1.34m), origin, 0.53m, 3.3m, "#ffdda1", 1.4, -23deg),
        panelKey(2s, point3(-0.05m, 1.5m, 2.67m), origin, 0.44m, 3.2m, "#fff1d6", 1.39, -21deg),
        panelKey(4.5s, point3(2.78m, 0.23m, 1.24m), origin, 0.33m, 3m, "#d5f4ff", 5, -7deg)
    ])
    return compose([detail.shot("moon"), jewel.shot("crown"), hero.shot("sidereal")])
}

// The two faces of the escapement tick on opposite sides of the mix.
// Their fundamental and metal transients change in alternating pairs.
sound Tick = resonate("E5", 104ms, [
    overtone(1, 0.26, 15ms), overtone(3.96, 0.82, 8ms), overtone(7.43, 0.58, 4ms),
    overtone(9.89, 0.22, 3ms)
], attack = 1ms, release = 40ms)
sound Tock = resonate("B4", 104ms, [
    overtone(1, 0.38, 18ms), overtone(4.87, 0.79, 8ms), overtone(7.21, 0.8, 5ms),
    overtone(14.15, 0.31, 4ms)
], attack = 1ms, release = 40ms)
sound Leaf = noiseBand(5900, 28ms, 1900, q = 0.72, seed = 378, attack = 1ms, release = 26ms)

fn bell(note: String, length: Time) -> Sound {
    return resonate(note, length, [
        overtone(1, 0.815, 830ms), overtone(2.007, 0.39, 370ms),
        overtone(3.91, 0.18, 243ms), overtone(6.82, 0.076, 71ms),
        overtone(9.2, 0.02, 38ms)
    ], attack = 3ms, release = 390ms)
}

fn strike(film: Clip, at: Time, note: String, level: Float, pan: Float) -> Clip {
    let crystal = audioBus("crystal")
    let chime = bell(note, 2.36s)
    return film.score(chime, at, level, pan, crystal)
        .score(chime, at + 187ms, level * 0.18, pan * -0.82, crystal)
        .score(chime, at + 375ms, level * 0.077, pan * 0.62, crystal)
}

fn music(film: Clip) -> Clip {
    let movement = audioBus("movement")
    let air = audioBus("air")
    let bass = audioBus("bass")
    var mix = film
    for i in range(pairs) {
        let at = beat * i * 2
        var level = 0.32
        if i >= 8 { level = 0.26 }
        if i >= 14 { level = 0.14 }
        if i % 4 == 0 { level = level * 1.24 }
        mix = mix.score(Tick, at, level, -0.32, movement)
            .score(Leaf, at, level * 0.11, -0.13, movement)
            .score(Tock, at + beat, level * 0.83, 0.31, movement)
            .score(Leaf, at + beat, level * 0.09, 0.17, movement)
    }
    mix = mix
        .score(noiseBand(330, 2s, 1420, q = 0.91, seed = 21, attack = 1.65s, release = 0.35s), 0s, 0.064, -0.32, air)
        .score(noiseBand(8600, 1.56s, 1490, q = 0.48, seed = 92, attack = 612ms, release = 510ms), 1.487s, 0.026, 0.57, air)
        .score(noiseBand(261, 2.5s, 1770, q = 0.67, seed = 13, attack = 1.5s, release = 1s), 2s, 0.083, 0.41, air)
        .score(noiseBand(695, 4.4s, 203, q = 0.57, seed = 893, attack = 615ms, release = 2s), 3.5s, 0.089, -0.21, air)
        .score(tone(82.41, 3.52s), 0s, 0.19, -0.1, bass)
        .score(tone(123.47, 3.46s), 12ms, 0.134, 0.12, bass)
        .score(tone(155.56, 1480ms), 2s, 0.123, 0.3, bass)
        .score(tone(117, 510ms, 42), 3.5s, 0.24, 0, bass)
        .score(tone(65.406, 4.41s), 3.5s, 0.24, 0, bass)
        .score(tone(130.81, 4.46s), 3.51s, 0.15, 0.24, bass)
        .score(tone(196, 4.4s), 3.55s, 0.114, -0.24, bass)
    mix = strike(mix, 250ms, "B4", 0.21, -0.3)
    mix = strike(mix, 1s, "F#5", 0.152, 0.31)
    mix = strike(mix, 1.5s, "E5", 0.125, -0.41)
    mix = strike(mix, 2s, "B5", 0.195, 0.18)
    mix = strike(mix, 2.75s, "D#5", 0.152, -0.26)
    mix = strike(mix, 3s, "F#5", 0.136, 0.41)
    mix = strike(mix, 3.5s, "E4", 0.29, -0.1)
    mix = strike(mix, 3.56s, "B4", 0.136, 0.45)
    mix = strike(mix, 4.5s, "G5", 0.107, 0.21)
    mix = strike(mix, 5s, "E5", 0.137, -0.31)
    mix = strike(mix, 5.75s, "B4", 0.105, 0.32)
    mix = strike(mix, 6.5s, "C5", 0.139, 0)
    return mix.audioGain(1, fadeIn = 89ms, fadeOut = 1.27s)
}

video Sidereal {
    sequence [music(picture())]
}
export Sidereal to "sidereal.mp4" at 24fps
