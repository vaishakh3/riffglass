use "song.rg"
use "reef.rg"

export Pelagic to "play/pelagic.html"
export Gold to "models/fusilier.glb"
export Grass to "models/grass.glb"
export TableCoral to "models/table.glb"
export Fan to "models/fan.glb"
export Violet to "models/sponges.glb"
export Manta to "models/manta.glb"
export Hero to "models/hero.glb"

const center = point3(0m, 0m, 0m)
const front = perspective(point3(-1.35m, 1.56m, -6.1m), point3(0m, 0.22m, 0m), 38deg)
const top = perspective(point3(0m, 7.76m, 0.08m), point3(0m, 0m, 0.75m), 44deg)
const below = perspective(point3(0.78m, -5.9m, -4.3m), point3(0m, 0m, 0.55m), 42deg)
const rear = perspective(point3(1m, 1.47m, 7.1m), point3(0m, 0.19m, 0.4m), 39deg)
const portrait = scene3d([object3d("ray", Hero, center).playing("cruise")], front, "#275164")
    .lit(point3(1m, 3m, -1m), "#fff3da", 2.9, "#ceeefa", 0.72)
    .withLamp(point3(-3m, 0.21m, 2.1m), "#5fe7ff", 19, 6m)
    .graded(0.86, "aces")

video MantaStudy {
    sequence [
        sceneShot(portrait, 2400ms),
        sceneShot(portrait, 2400ms).withView(top),
        sceneShot(portrait, 2400ms).withView(below),
        sceneShot(portrait, 2400ms).withView(rear)
    ]
}
export MantaStudy to "manta.mp4" at 25fps

const school = habitat().append(object3d("hero", Hero, point3(0m, -0.5m, 10m)).playing("cruise"))
const vista = perspective(point3(0m, 1.43m, 16.58m), point3(0m, 0.25m, 6m), 53deg)
const reef = lagoon(school, vista)
const face = perspective(point3(-2.4m, 0.83m, 5.4m), point3(0m, -0.34m, 10m), 39deg)
const sunward = perspective(point3(-0.92m, -3.37m, 12.74m), point3(0m, 0.63m, 9m), 52deg)
const deep = perspective(point3(4.38m, -1.63m, 0.4m), point3(-0.16m, -0.13m, -18m), 57deg)
video Reef { sequence [
    sceneShot(reef, 2400ms),
    sceneShot(reef, 2400ms).withView(face),
    sceneShot(reef, 2400ms).withView(sunward),
    sceneShot(reef, 2400ms).withView(deep)
] }
export Reef to "reef.mp4" at 25fps

input recorded = takeFile("takes/call.take")

// Keep the simulation and its sound. The lights and rings visible only to
// the player leave the frame. Restore all three levels of sunlight.
fn clean(clip: Clip) -> Clip {
    return clip.interpolated().withoutObjects(["beacon0", "beacon1", "beacon2", "arrival", "call", "echo"])
        .withShadowMaps()
        .underwater(8m, 19m, "#05546c", 0.83, 0.97, 6.25m, 0.82)
        .withLamp(point3(-2.56m, 1.47m, 3.11m), "#c8fcff", 12.4, 8.62m, space = "target")
        .withBloom(0.138, 1.18).graded(1.08, "aces")
}

fn look(width: Angle, bank: Angle = 0deg) -> View3D {
    return perspective(point3(0m, 0m, 1m), center, width).rolled(bank)
}

// Three musical voices. The fundamentals stay separate from the longer,
// nearly unison upper modes. A small detuning makes them beat slowly.
fn bow(pitch: String) -> Sound {
    let modes = [
        overtone(1, 1, 4s), overtone(1.0041, 0.53, 5s),
        overtone(2, 0.41, 2s), overtone(3.002, 0.31, 2300ms),
        overtone(4.017, 0.081, 870ms), overtone(5.006, 0.046, 1930ms)
    ]
    return resonate(pitch, 3650ms, modes, attack = 740ms, release = 1660ms)
}

fn waterglass(pitch: String) -> Sound {
    return resonate(pitch, 2520ms, [
        overtone(1, 1, 970ms), overtone(1.0017, 0.35, 730ms),
        overtone(2.011, 0.21, 381ms), overtone(2.752, 0.23, 209ms),
        overtone(5.406, 0.093, 136ms), overtone(9.17, 0.032, 55ms)
    ], attack = 12ms, release = 830ms)
}

fn swell(pitch: String) -> Sound {
    return resonate(pitch, 2560ms, [
        overtone(1, 1, 1750ms), overtone(2.001, 0.45, 1190ms),
        overtone(3, 0.19, 850ms), overtone(4.04, 0.062, 720ms)
    ], attack = 360ms, release = 1310ms)
}

record Harmony(root: String, middle: String, high: String)
record Chime(pitch: String, start: Time)
fn waterSong(film: Clip) -> Clip {
    let strings = audioBus("strings")
    let bells = audioBus("bells")
    let water = audioBus("water")
    var mix = film.withAudioBus(audioBus("school")).audioGain(0.23)
    let chords = [
        Harmony("D2", "A3", "F#4"), Harmony("A1", "E3", "B3"),
        Harmony("B1", "D3", "F#4"), Harmony("G1", "B3", "D4"),
        Harmony("E2", "G3", "B3"), Harmony("A1", "E3", "C#4"), Harmony("D2", "A3", "D4")
    ]
    var bar = 0s
    for triad in chords {
        mix = mix.score(bow(triad.root), bar, 0.29, 0, strings)
            .score(bow(triad.middle), bar + 130ms, 0.087, -0.51, strings)
            .score(swell(triad.high), bar + 340ms, 0.094, 0.57, strings)
        bar = bar + 2s
    }
    let notes = [
        Chime("A5", 1680ms), Chime("F#5", 2010ms), Chime("E5", 2660ms), Chime("A4", 4180ms),
        Chime("B4", 4530ms), Chime("E5", 6230ms), Chime("A5", 7560ms), Chime("D5", 8110ms),
        Chime("F#5", 8990ms), Chime("E5", 10210ms), Chime("A4", 11210ms), Chime("D5", 12040ms)
    ]
    var angle = 23deg
    for strike in notes {
        let here = sin(angle) * 0.51
        let chiming = waterglass(strike.pitch)
        mix = mix.score(chiming, strike.start, 0.131, here, bells)
            .score(chiming, strike.start + 354ms, 0.043, -here, bells)
            .score(chiming, strike.start + 721ms, 0.024, here, bells)
        angle = angle + 154deg
    }
    for i in range(5) {
        let at = 2650ms * i
        mix = mix.score(noiseBand(230, 4750ms, 420, seed = i, attack = 1s, release = 2380ms), at, 0.33, -0.72, water)
            .score(noiseBand(610, 4900ms, 214, seed = 982 + i, attack = 1600ms, release = 2600ms), at, 0.247, 0.72, water)
    }
    return mix.audioGain(1, fadeIn = 210ms, fadeOut = 1190ms)
}

video Homewater {
    let first = recorded.events<Joined>().occurrence(0)
    let high = recorded.events<Joined>().occurrence(1)
    let low = recorded.events<Joined>().occurrence(2)
    let finish = recorded.events<Home>().exactlyOne()
    let silhouette = clean(recorded.window(0s, 1750ms))
        .withView(look(51deg, -4deg)).onRail(curve3d([
            point3(3.9m, -2.15m, 1.36m), point3(4.1m, -3.13m, 0.27m),
            point3(4.4m, -3m, -1.6m), point3(3.91m, -2.41m, -3.7m)
        ])).travelingWith("guide").aimedAt("guide")
    let companion = clean(recorded.window(first.time - 220ms, first.time + 1530ms))
        .withView(look(41deg, 1.7deg)).onRail(curve3d([
            point3(6.61m, 1.97m, 0.54m), point3(6.38m, 2.62m, 0.33m),
            point3(5.96m, 2.8m, -1.18m), point3(5.44m, 2.17m, -2.63m)
        ])).travelingWith("guide").aimedAt("guide", -0.41m, 410ms)
    let crest = clean(recorded.window(high.time - 1220ms, high.time + 530ms))
        .withView(look(44deg, -4deg)).onRail(curve3d([
            point3(4.95m, 0.43m, -4.11m), point3(2.23m, 1.46m, -5.64m),
            point3(-0.91m, 1.72m, -5.98m)
        ])).travelingWith("guide").aimedAt("guide")
    let current = clean(recorded.window(high.time + 1s, high.time + 3s))
        .withView(look(46deg)).onRail(curve3d([
            point3(6.45m, -2.17m, 2.36m), point3(4.21m, -1.81m, 4.63m),
            point3(-0.41m, -1.26m, 6.27m)
        ])).travelingWith("guide").aimedAt("guide", lag = 260ms)
    let reunion = clean(recorded.window(low.time - 980ms, low.time + 1020ms))
        .withView(look(51deg, 3deg)).onRail(curve3d([
            point3(4.75m, 5.66m, 1.73m), point3(0.21m, 6.99m, 1.35m),
            point3(-3.76m, 5.18m, 3.71m)
        ])).travelingWith("guide").aimedAt("guide", lag = 92ms)
    let passage = clean(recorded.window(finish.time - 1890ms, finish.time + 360ms))
        .withView(look(52deg, -3deg)).onRail(curve3d([
            point3(-0.57m, 0.16m, 10.72m), point3(2.91m, 1.97m, 10.23m),
            point3(6.97m, 3.56m, 8.42m)
        ])).travelingWith("guide").aimedAt("guide", lag = 215ms)
    let family = clean(recorded.window(finish.time + 680ms, finish.time + 3180ms))
        .withView(look(36deg)).onRail(curve3d([
            point3(-1.78m, -1.21m, -7.87m), point3(-2.51m, -0.67m, -5.19m),
            point3(-3.16m, 1.18m, -3.93m)
        ])).travelingWith("guide").aimedAt("guide", -0.14m)
    let cut = compose([
        silhouette.shot("sunward").audioGain(1, 40ms, 110ms),
        companion.shot("mio").audioGain(1, 80ms, 130ms),
        crest.shot("kea").audioGain(1, 110ms, 90ms),
        current.shot("current").audioGain(1, 90ms, 85ms),
        reunion.shot("luma").audioGain(1, 130ms, 90ms),
        passage.shot("passage").audioGain(1, 90ms, 145ms),
        family.shot("home").audioGain(1, 110ms, 120ms)
    ])
    sequence [waterSong(cut)]
}
export Homewater to "film/homewater.mp4" at 24fps
