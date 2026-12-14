// Saffron Court. A moving camera passes a tiled arcade, a sunken garden and domes.
// Each asset is built once, including the individual stones of the arches.
const clay = "#cf6440"
const shade = "#963734"
const buff = "#ffcf98"
const chalk = "#fff1cf"
const green = "#187979"
const lapis = "#164964"

fn stone(angle: Angle, paint: String) -> Mesh {
    let wedge = extrude([
        point2(1.59m, 0m), point2(1.91m, 0m),
        point2(cos(10deg) * 1.91m, sin(10deg) * 1.91m),
        point2(cos(10deg) * 1.59m, sin(10deg) * 1.59m)
    ], 0.7m)
    return wedge.rotate(0deg, 0deg, angle).at(0m, 2.36m, 0m).paint(paint)
}

asset Arcade() -> Mesh {
    var pieces = [
        box(4m, 0.31m, 0.72m).at(0m, 4.55m, 0m).paint(clay),
        box(4m, 0.07m, 0.86m).at(0m, 4.36m, 0m).paint(buff),
        box(4m, 0.05m, 0.83m).at(0m, 4.73m, 0m).paint(lapis),
        box(4m, 0.1m, 1m).at(0m, 4.8m, 0m).paint(green),
        box(0.61m, 0.28m, 0.69m).at(-2m, 0.14m, 0m).paint(shade),
        box(0.54m, 0.09m, 0.62m).at(-2m, 0.325m, 0m).paint(buff),
        cylinder(0.22m, 1.68m, 12).at(-2m, 1.2m, 0m).paint(chalk),
        cylinder(0.27m, 0.12m, 12).at(-2m, 2.01m, 0m).paint(green),
        box(0.62m, 0.15m, 0.6m).at(-2m, 2.14m, 0m).paint(clay),
        box(0.9m, 0.15m, 0.8m).at(-2m, 2.29m, 0m).paint(buff),
        box(0.33m, 0.33m, 0.72m).rotate(0deg, 0deg, 45deg).at(-2m, 3.72m, 0m).paint(lapis),
        box(0.21m, 0.21m, 0.76m).rotate(0deg, 0deg, 45deg).at(-2m, 3.72m, 0m).paint(buff)
    ]
    var outline = [point2(-2m, 2.36m)]
    for i in range(19) {
        let angle = 180deg - i * 10deg
        outline = outline.append(point2(cos(angle) * 1.89m, 2.36m + sin(angle) * 1.89m))
    }
    let wall = outline.concat([point2(2m, 2.36m), point2(2m, 4.36m), point2(-2m, 4.36m)])
    pieces = pieces.append(extrude(wall, 0.59m).paint(clay))
    for i in range(9) {
        pieces = pieces.append(stone(i * 20deg, chalk)).append(stone(i * 20deg + 10deg, buff))
    }
    for i in range(10) {
        pieces = pieces.append(box(0.19m, 0.13m, 0.76m).at(i * 0.4m - 1.8m, 4.55m, 0m).paint(buff))
    }
    return merge(pieces)
}

asset Lantern() -> Mesh {
    var basket = [
        cylinder(0.014m, 0.66m, 8).at(0m, 0.65m, 0m).paint(lapis),
        cylinder(0.21m, 0.48m, 8).paint("#ffaf32"),
        cone(0.29m, 0.21m, 8).at(0m, 0.34m, 0m).paint(lapis),
        cylinder(0.23m, 0.08m, 8).at(0m, -0.26m, 0m).paint(lapis),
        sphere(0.066m, 10).at(0m, -0.34m, 0m).paint("#ffc22b")
    ]
    for i in range(8) {
        let rib = cylinder(0.016m, 0.54m, 6).at(0.21m, 0m, 0m).paint(shade)
        basket = basket.append(rib.rotate(0deg, i * 45deg, 0deg))
    }
    return merge(basket)
}

asset Cypress() -> Mesh {
    return merge([
        cylinder(0.51m, 0.53m, 12).at(0m, 0.25m, 0m).paint(clay),
        cylinder(0.56m, 0.1m, 12).at(0m, 0.53m, 0m).paint(buff),
        cylinder(0.47m, 0.09m, 12).at(0m, 0.55m, 0m).paint(shade),
        cylinder(0.12m, 0.8m, 8).at(0m, 0.9m, 0m).paint("#512937"),
        sphere(0.64m, 14).scale(1, 2.5, 1).at(0m, 2.63m, 0m).paint("#104542"),
        sphere(0.47m, 12).scale(1, 2.9, 1).at(0.06m, 3.34m, 0.04m).paint("#166050"),
        sphere(0.34m, 12).scale(1, 2.5, 1).at(0.08m, 4.18m, 0.02m).paint("#28725c")
    ])
}

asset Inlay() -> Mesh {
    var pieces = [
        box(4m, 0.18m, 6m).at(0m, -0.09m, 0m).paint(buff),
        box(4m, 0.025m, 2.6m).at(0m, 0m, 0.57m).paint(chalk),
        box(4m, 0.03m, 0.065m).at(0m, 0.003m, 1.88m).paint(lapis),
        box(4m, 0.03m, 0.065m).at(0m, 0.003m, -0.74m).paint(lapis)
    ]
    for i in range(8) {
        let x = i * 0.5m - 1.75m
        let dot = box(0.25m, 0.04m, 0.25m).rotate(0deg, 45deg, 0deg).paint(green)
        pieces = pieces.append(dot.at(x, 0.003m, 1.6m)).append(dot.at(x, 0.003m, -0.46m))
    }
    return merge(pieces)
}

asset Skyline() -> Mesh {
    var mass = [
        box(4m, 10m, 4m).at(0m, -0.5m, 0m).paint(buff),
        box(4.1m, 0.18m, 4.1m).at(0m, 4.51m, 0m).paint(shade),
        box(4m, 0.36m, 4m).at(0m, 4.76m, 0m).paint(chalk),
        sphere(1.61m, 20).at(0m, 4.85m, 0m).paint(green),
        cylinder(0.04m, 0.96m, 8).at(0m, 6.5m, 0m).paint(shade),
        sphere(0.11m, 10).at(0m, 6.81m, 0m).paint("#ffaf32")
    ]
    for i in range(4) {
        let x = i * 0.87m - 1.305m
        mass = mass.append(box(0.38m, 1.21m, 0.1m).at(x, 3.43m, 2m).paint(lapis))
        mass = mass.append(box(0.45m, 1.75m, 0.1m).at(x, 0.34m, 2m).paint(shade))
        mass = mass.append(box(0.58m, 0.09m, 0.32m).at(x, 1.26m, 2m).paint(chalk))
    }
    return merge(mass)
}

const arch = Arcade()
const lamp = Lantern()
const tree = Cypress()
const floor = Inlay()
const dome = Skyline()
const from = perspective(point3(-11.8m, 1.23m, 4.42m), point3(-3m, 3m, -20m), 55deg)
const until = perspective(point3(12.2m, 2.86m, 5.5m), point3(7m, 3.25m, -20m), 55deg)

fn courtyard() -> Scene3D {
    var nodes = [
        object3d("pond", box(116m, 0.2m, 9m).paint("#328893"), point3(0m, -0.39m, -5m))
    ]
    for i in range(29) {
        let x = (i - 14) * 4m
        let id = text(i)
        nodes = nodes.concat([
            object3d("near-" + id, arch, point3(x, 0m, 0m)),
            object3d("lantern-" + id, lamp, point3(x, 3.01m, 0m)),
            object3d("far-" + id, arch, point3(x, 0m, -10m)),
            object3d("left-" + id, tree, point3(x + 0.96m, 0m, -8m), scale = 0.6 + seeded(10, i) * 0.6),
            object3d("right-" + id, tree, point3(x - 1.39m, 0m, -2.05m), scale = 0.56 + seeded(4, i) * 0.35),
            object3d("floor-" + id, floor, point3(x, 0m, 0.1m)),
            object3d("path-" + id, floor, point3(x, 0m, -10.3m)),
            object3d("city-" + id, dome, point3(x, seeded(9, i) * 4m, -16.5m))
        ])
    }
    return scene3d(nodes, from, "#a0ddeb")
        .lit(point3(4m, 5m, 2.8m), "#ffdda9", 1.5, "#dcefff", 0.56)
        .withGround("#ffd5bc")
        .withShadows()
        .graded(0.89, "aces")
        .withFog("#ffdfc1", 11m, 48m, "display", "smooth")
}

// Four bars at 120 BPM. A picked phrase answers from across the arcade.
sound ArcadeBass = tune(120, [
    note("D2", 3), note("A2", 1), note("D3", 2), note("A2", 2),
    note("G2", 2), note("A2", 2), note("D2", 4)
], "sine")
sound ArcadeBells = tune(120, [
    note("A4", 0.75), rest(0.25), note("D5", 0.5), note("E5", 0.5),
    note("F5", 1.5), rest(0.5), note("E5", 0.75), rest(0.25),
    note("D5", 0.5), note("C#5", 0.5), note("A4", 2)
], "triangle")

video SaffronCourt {
    let bells = audioBus("bells")
    let rhythm = audioBus("rhythm")
    let garden = audioBus("garden")
    var shot = sceneShot(courtyard(), 8s)
        .withViews([viewKey(0s, from), viewKey(8s, until, "linear")])
        .score(ArcadeBass, gain = 0.32, bus = rhythm)
        .score(ArcadeBells, 0s, 0.16, -0.34, bells)
        .score(ArcadeBells, 250ms, 0.048, 0.63, bells)
        .score(ArcadeBells, 4s, 0.14, 0.29, bells)
        .score(tone(293.66, 1.5s), 6s, 0.17, -0.19, bells)
        .score(tone(440, 1.69s), 6250ms, 0.11, 0.13, bells)
    for bar in range(4) {
        let beat = bar * 2s
        shot = shot.score(noiseBand(440, 2s, 950, seed = bar, attack = 410ms, release = 1280ms), beat, 0.13, -0.55, garden)
            .score(noiseBand(800, 2s, 360, seed = 25 + bar, attack = 1s, release = 850ms), beat, 0.09, 0.62, garden)
            .score(tone(132, 172ms, 54), beat, 0.36, 0, rhythm)
            .score(noiseBand(1750, 156ms, 350, q = 1.7, seed = 12, release = 150ms), beat + 750ms, 0.24, 0.26, rhythm)
            .score(tone(150, 135ms, 68), beat + 1250ms, 0.17, -0.15, rhythm)
    }
    sequence [shot.audioGain(1, fadeIn = 30ms, fadeOut = 595ms)]
}

export SaffronCourt to "court.mp4" at 30fps
export Arcade to "assets/arcade.glb"
export Lantern to "assets/lantern.glb"
