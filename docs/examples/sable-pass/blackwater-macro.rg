use "heritage-car.rg"

// Light takes the two curved dielectric boundaries of the bead before reaching
// the sensor. The car is held for this optical insert.
const eye = point3(0m, 0.67m, 1.38m)
const beadCenter = point3(-0.032m, 0.69m, 0.71m)
const rallyCenter = point3(-0.27m, 0m, -3.6m)
const white = "#ffffff"
const water = sphere(0.071m, 32, 18).smooth().scale(1, 1.047, 0.976)
    .paint(white).material(0, 0.006).glass(0.143m, 1.333).castsShadow(false)
const smallDrop = sphere(0.0095m, 10, 6).smooth().scale(0.82, 1.25, 0.86)
    .paint(white).material(0, 0.012).glass(0.019m, 1.333).castsShadow(false)
const gravel = sphere(0.017m, 6, 4).scale(1.18, 0.56, 0.81)
    .paint("#3c2d20").material(0.05, 0.53).clearcoat(0.28, 0.26)
const bank = box(17m, 7m, 0.42m).paint("#26302a").material(0.01, 0.92)
const road = sheet(24m, 28m, 2, 2).paint("#3d392e").material(0.05, 0.32)
const boxLight = sheet(2.8m, 1.9m, 1, 1).rotate(90deg, 0deg, 0deg)
    .paint("#151a0f").material(0, 1, "#fff0ce", 4.8).castsShadow(false)
const skyBreak = fieldInput("u").scale(2, -1).hypot(fieldInput("v").scale(2, -1))
    .smoothstep(0.04, 0.98).oneMinus()
const softLight = sheet(2.8m, 1.9m, 1, 1).rotate(90deg, 0deg, 0deg).material(0, 0.88)
    .withSurface(surface(colorField("#26302a"))
        .withEmission(colorField("#eecb97").multiply(skyBreak.scale(2.2))))
    .castsShadow(false)
const thinLight = sheet(1.2m, 3.7m, 1, 1).rotate(90deg, 0deg, 0deg)
    .paint("#161a17").material(0, 1, "#d7eda4", 0.45).castsShadow(false)

fn drops() -> List<Node3D> {
    var nodes: List<Node3D> = []
    for i in range(36) {
        let at = point3((seeded(612, i) - 0.5) * 1.55m, 0.21m + seeded(605, i) * 0.99m,
            -0.95m + seeded(609, i) * 1.61m)
        let end = at.add(point3(0.09m, -0.16m, -0.18m))
        var particle = smallDrop
        if i % 6 == 0 { particle = gravel }
        let scale = 0.55 + 1.35 * seeded(690, i)
        nodes = nodes.append(object3d("air-" + text(i), particle, at)
            .motion([poseKey(0s, at, scale = scale),
                poseKey(2s, end, yaw = 76deg * seeded(618, i), pitch = 52deg, scale = scale)]))
    }
    return nodes
}

const objects = [
    object3d("car", HeritageCar, rallyCenter, yaw = -40deg),
    object3d("bead", water, beadCenter),
    object3d("ground", road, point3(0m, -0.018m, -2m)),
    object3d("soft-wall", bank, point3(0m, 2.4m, -8.5m)),
    object3d("canopy-break", thinLight, point3(-2.8m, 1.7m, -6.2m))
].concat(drops())

const opening = perspective(eye, point3(-0.02m, 0.63m, -4m), 29deg)
const ending = perspective(point3(-0.02m, 0.684m, 1.29m), beadCenter, 22deg).rolled(-5deg)
fn lensSet(emitter: Mesh, sky: Float) -> Scene3D {
    let light = object3d("gold-window", emitter, point3(2m, 2.3m, -6.9m))
    return scene3d(objects.append(light), opening, "#282d20")
        .lit(point3(-1.3m, 3.8m, -5m), "#ffe3ab", 2.0, "#a9bbc8", sky)
        .withPanel(point3(-1.18m, 1.44m, 0.48m), beadCenter, 1.4m, 2.8m, "#bfcbdc", 3.1)
        .withPanel(point3(0.51m, 2.6m, -2m), rallyCenter, 2.8m, 1.8m, "#ffe4ad", 3.7)
        .graded(0.90, "aces")
}

pub fn blackwaterOptics(samples: Int, soft: Bool = false) -> Clip {
    var scene = lensSet(boxLight, 0.42)
    if soft { scene = lensSet(softLight, 0.68) }
    return sceneShot(scene, 2s).moveView(opening, ending)
        .withLens(0.033m, focus = 4.9m)
        .withFocus([focusKey(0s, 4.9m), focusKey(0.26s, 4.9m),
            focusKey(1.12s, 0.57m), focusKey(2s, 0.49m)])
        .pathTraced(samples = samples, bounces = 6, seed = 28, clamp = 13, denoise = true)
        .shot("blackwater-optics")
}

pub video BlackwaterOptics { sequence [blackwaterOptics(32)] }

pub video BlackwaterOpticsSoft { sequence [blackwaterOptics(32, soft = true)] }
