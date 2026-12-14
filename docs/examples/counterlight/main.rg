use "music.rg"
use "bird.rg"
use "bloom.rg"
use "theatre.rg"
const runtime = 8s
input Jewel: Mesh = Sunbird().quantized(0.00005m, 16)
input Compact: Mesh = Sunbird("compact").quantized(0.00005m, 16)
const center = point3(0m, 0.16m, 0m)
const pivot = point3(-1.65m, 0.255m, -1.22m)
const wheel = object3d("mirror", Halo(), pivot).motion([
    poseKey(0s, pivot, 18deg), poseKey(4.25s, pivot, 26deg),
    poseKey(6.25s, pivot, 32deg), poseKey(runtime, pivot, 34deg)
], "smooth")
const view = perspective(point3(-0.14m, 0.45m, 6.27m), center, 33deg)
const perch = point3(0.83m, 0.04m, 0.72m)
const bloom = point3(-0.557m, 0.164m, 0.954m)
input Flower: Mesh = Hibiscus().quantized(0.00005m, 16)
const star = object3d("glint", Jewel, perch).playing("hover").motion([
    poseKey(0s, point3(1.24m, 0.185m, 0.69m), 130deg, roll = -3deg),
    poseKey(0.75s, point3(1.293m, 0.134m, 0.744m), 119deg, pitch = -4deg),
    poseKey(1.62s, point3(1.256m, 0.173m, 0.79m), 122deg, roll = 3deg),
    poseKey(2.13s, point3(1.319m, 0.126m, 0.771m), 107deg),
    poseKey(3s, point3(0.87m, 0.111m, 0.742m), 103deg),
    poseKey(3.33s, point3(0.807m, 0.062m, 0.72m), 102deg, pitch = -2deg),
    poseKey(3.76s, point3(0.914m, 0.151m, 0.744m), 103deg),
    poseKey(4.26s, point3(0.896m, 0.104m, 0.713m), 102deg),
    poseKey(4.84s, perch, 103deg),
    poseKey(5.29s, point3(0.885m, 0.076m, 0.729m), 103deg),
    poseKey(5.83s, point3(0.794m, 0.056m, 0.733m), 102deg),
    poseKey(6.62s, point3(1.032m, 0.18m, 0.742m), 108deg),
    poseKey(7.42s, point3(1.1m, 0.143m, 0.754m), 121deg, roll = -5deg),
    poseKey(runtime, point3(1.001m, 0.205m, 0.712m), 118deg, pitch = 2deg, roll = -6deg)
], "smooth")

const stage = scene3d([
    wheel, star, object3d("column", Stand(), pivot),
    object3d("motes", Pollen(), center).motion([
        poseKey(0s, point3(0m, -0.33m, -0.76m), -3deg),
        poseKey(runtime, point3(0.46m, 0.62m, -0.026m), 11deg)
    ]),
    object3d("hibiscus", Flower, bloom, yaw = 51deg, pitch = -16deg, roll = -7deg),
    object3d("stem", Bough(), bloom),
    object3d("hall", Scrim(), point3(0m, 0m, -7m)),
    object3d("screen", Scrim().scale(4, 2.5, 1), point3(-7m, 0m, 8m))
], view, "#062238")
    .lit(point3(-3m, 4m, 4m), "#fff2d7", 1.33, "#d8eefa", 0.52)
    .withGround("#7091a5")
    .withPanel(point3(-1.7m, 2m, -1.31m), center, 4m, 1m, "#9cdaff", 5)
    .withPanel(point3(3m, 3.6m, 3.7m), center, 2.87m, 0.56m, "#ffd88f", 4)
    .withPanel(point3(0m, -2.7m, 3m), center, 1.8m, 0.7m, "#fba98a", 2.4)
    .withBloom(0.25, 1.1)
    .graded(0.92, "aces")

const eye = perspective(point3(0.67m, 0.351m, 2.92m), point3(0.805m, 0.42m, 1.103m), 23deg).rolled(-8deg)
const breast = perspective(point3(0.29m, 0.228m, 3.22m), point3(0.88m, 0.336m, 1.085m), 24deg).rolled(-3deg)
const bud = perspective(point3(0.586m, 0.804m, 3.91m), point3(0.04m, 0.261m, 1.017m), 23deg)
const sip = perspective(point3(-0.35m, 0.522m, 3.66m), point3(0.05m, 0.274m, 1.037m), 24deg)
const reveal = perspective(point3(0.91m, 0.11m, 6.27m), center, 33deg)
const finish = perspective(point3(-0.31m, 0.55m, 6.61m), point3(0.056m, 0.204m, 0m), 32deg)

fn picture() -> Clip {
    let all = sceneShot(stage, runtime)
    let enamel = all.withViews([viewKey(0s, eye), viewKey(2s, breast, "linear")])
        .withoutObjects(["column", "mirror"])
        .withLens(0.045m, samples = 8, blades = 7, sampling = "joint")
        .trim(0s, 2s)
        .withPanelTrack([
            panelKey(0s, point3(0.2m, 1.29m, 2.95m), perch, 0.86m, 1.94m, "#ffdbbf", 1.67, 12deg),
            panelKey(2s, point3(-1.39m, 0.04m, 2.65m), perch, 1.42m, 1.86m, "#fff6cc", 3, -16deg)
        ])
    let nectar = all.withViews([viewKey(2s, bud), viewKey(4.25s, sip, "linear")])
        .withLens(0.038m, samples = 8, blades = 7, sampling = "joint")
        .trim(2s, 4.25s)
        .withPanelTrack([
            panelKey(0s, point3(-2.2m, 0.1m, 2.89m), center, 1.6m, 2.1m, "#ffe7cb", 2.4),
            panelKey(2.25s, point3(-2.69m, 0.65m, 2.91m), center, 1.53m, 1.7m, "#d6f1ff", 3)
        ])
    let halo = all.withViews([viewKey(4.25s, reveal), viewKey(runtime, finish, "out")])
        .trim(4.25s, runtime)
        .withPanelTrack([
            panelKey(0s, point3(-2.6m, 0.76m, 2.88m), center, 1.51m, 2.35m, "#d9edff", 2),
            panelKey(3.75s, point3(-2.17m, -0.36m, 2.83m), center, 1.35m, 2.56m, "#ffd4ad", 2.95)
        ])
    return compose([enamel.shot("enamel"), nectar.shot("nectar"), halo.shot("halo")])
}

video Counterlight {
    sequence [soundtrack(picture())]
}
export Jewel to "models/sunbird.glb"
export Compact to "models/sunbird-compact.glb"
export Flower to "models/hibiscus.glb"
export Counterlight to "film/counterlight.mp4" at 24fps
