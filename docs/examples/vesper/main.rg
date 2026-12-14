use "moth.rg"
use "grove.rg"
use "dusk.rg"

// Both versions span 14 cm and use the same 250 ms flight cycle.
input Luna: Mesh = MoonMoth(0.14m, 8, 1)
input Selene: Mesh = MoonMoth(0.14m, 16, 3)
export Luna to "models/luna.glb"
export Selene to "models/selene.glb"
export Lily to "models/lily.glb"
export Frond to "models/frond.glb"

const center = point3(0m, 0m, 0m)
const flutter = object3d("selene", Selene, center).playing("flight")
    .motion([
        poseKey(0s, point3(0.009m, -0.001m, 0.008m), 6deg, roll = -4deg),
        poseKey(750ms, point3(0.002m, 0.004m, 0.006m), 3deg, pitch = 2deg),
        poseKey(1.5s, point3(-0.009m, 0.001m, 0.003m), -7deg, roll = 5deg),
        poseKey(2.25s, point3(-0.003m, -0.005m, 0.004m), -4deg, pitch = -2deg),
        poseKey(3s, point3(0.009m, -0.001m, 0.008m), 6deg, roll = -4deg)
    ], "smooth")
const macro = perspective(point3(-0.034m, 0.173m, -0.081m), point3(0.009m, -0.007m, 0.003m), 49deg)
const study = scene3d([flutter], macro, "#111b29")
    .lit(point3(0.3m, 1m, -1.1m), "#fff0df", 1.23, "#c4edf3", 0.37)
    .graded(0.75, "aces")

video Wingbeat { sequence [sceneShot(study, 3s)] }
export Wingbeat to "wingbeat.mp4" at 60fps

const flightDuration = 8s

fn ease(t: Float) -> Float {
    let u = min(1.0, max(0.0, t))
    return u * u * (3 - 2 * u)
}

// The thorax sinks as the wings lift, twelve poses per beat. Carry
// the same wing, body and dust clocks across all three cameras.
fn flightpath() -> List<PoseKey> {
    var poses: List<PoseKey> = []
    for i in range(385) {
        let t = i / 48.0
        let approach = 1.0 - ease(t / 2.6)
        let lift = ease((t - 5.58) / 2.45)
        let arc = ease((t - 1.94) / 1.22) * (1 - ease((t - 4.52) / 1.27))
        let beat = 30deg * i
        let sway = 85deg * (t - 2.8)
        let x = -0.018m + 0.018m * sin(sway) - 0.072m * approach - 0.054m * lift - 0.003m * arc
        let y = 0.002m + 0.008m * cos(sway) + 0.00135m * sin(beat - 21deg) + 0.048m * approach + 0.061m * lift + 0.013m * arc
        let z = 0.004m + 0.004m * sin(1.45 * sway) + 0.193m * approach - 0.077m * lift
        let heading = 17deg - 13deg * cos(sway) - 42deg * approach + 29deg * lift
        let pitch = -39deg + 6deg * sin(sway) - 2deg * sin(beat) + 21deg * lift
        let roll = -10deg - 9deg * sin(sway) + 23deg * approach + 31deg * lift
        poses = poses.append(poseKey(i * 1s / 48, point3(x, y, z), heading, pitch = pitch, roll = roll))
    }
    return poses
}

const flying = object3d("selene", Selene, center).playing("flight").motion(flightpath())
const view = perspective(point3(0.029m, 0.073m, -0.299m), point3(0m, 0.002m, 0.018m), 30deg)
const twilight = scene3d(grove().append(flying), view, "#113544")
    .lit(point3(0.72m, 0.59m, 1m), "#ffb965", 4.05, "#39bede", 0.19)
    .withGround("#1b6b91")
    .withShadows().withShadowMaps(1024, 2)
    .withPanel(point3(-0.14m, 0.11m, -0.17m), center, 0.22m, 0.19m, "#ddfff7", 4.3, -11deg)
    .withPanel(point3(0.157m, 0.14m, 0.09m), center, 0.12m, 0.074m, "#ffdf9d", 5.5, 14deg)
    .withPanel(point3(0.125m, 0.029m, -0.12m), point3(0.089m, -0.011m, -0.023m),
        0.064m, 0.059m, "#ffa39b", 3.8, 24deg)
    .withMist(1.68m, "#dff5ff", 0.46, 16, -0.09m, 0.85m)
    .graded(0.91, "aces").withBloom(0.44, 0.62)

const bud = perspective(point3(0.056m, 0.024m, -0.247m), point3(0.064m, -0.013m, -0.019m), 23deg).rolled(-7deg)
const near = perspective(point3(0.009m, 0.076m, -0.301m), point3(0.009m, 0.013m, 0.012m), 31deg)
const above = perspective(point3(-0.087m, 0.157m, -0.149m), center, 41deg).rolled(-11deg)
const edge = perspective(point3(0.037m, 0.147m, -0.129m), center, 46deg).rolled(9deg)
const away = perspective(point3(-0.126m, 0.075m, -0.378m), point3(-0.044m, 0.058m, -0.03m), 33deg).rolled(-7deg)

fn flight() -> Clip {
    let all = sceneShot(twilight, flightDuration)
    let bloom = all.withViews([viewKey(0s, bud), viewKey(2.5s, near, "inOut")])
        .withLens(0.009m, samples = 12, blades = 7, sampling = "joint")
        .withFocus([focusKey(0s, 0.224m), focusKey(0.66s, 0.231m),
            focusKey(1.66s, 0.368m), focusKey(2.5s, 0.316m, "linear")])
        .trim(0s, 2.5s)
    let scales = all.withViews([viewKey(2.5s, above), viewKey(4.25s, edge, "linear")])
        .aimedAt("selene", 0.011m, 48ms).withLens(0.005m, samples = 12, blades = 7, sampling = "joint")
        .focusedOn("selene").trim(2.5s, 4.25s)
    let escape = all.withViews([viewKey(4.25s, view), viewKey(flightDuration, away, "inOut")])
        .withLens(0.007m, samples = 12, blades = 7, sampling = "joint")
        .focusedOn("selene").trim(4.25s, flightDuration)
    return compose([bloom.shot("bell"), scales.shot("silk"), escape.shot("clearing")])
}

video Vesper { sequence [dusk(flight())] }
export Vesper to "film/vesper.mp4" at 24fps
