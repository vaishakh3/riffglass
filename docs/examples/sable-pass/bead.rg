use "blackwater-shot.rg"

input forestLight: Texture = skyFile("blackwater-assets/canopy.hdr")
const center = point3(0m, 0.75m, 0m)
const water = sphere(0.071m, 80, 48).smooth().scale(1, 1.012, 0.987)
    .paint("#ffffff").material(0, 0.012).glass(0.027m, 1.333, dispersion = 0.42).castsShadow(false)
input silt: Texture = textureFile("media/objects/531434cc43a187cac9a3c9619447f23386bd0e2ea184282ee21a6d1d10579003.rgmedia")
input slate: Texture = textureFile("media/objects/80240ca30bee18a9cb0ea58694a9c92aacb5aa9a597dffdd22c3f3b2206d1841.rgmedia")
input finishMap: Texture = textureFile("media/objects/61deb69420a343379ee83128bb75c4017fe5601d552a499d11392fecb7af2a6e.rgmedia")

input trees: Mesh = meshFile("blackwater-assets/fir-distant.glb")
const road = sheet(24m, 28m, 2, 2).material(0.025, 0.83)
    .withTexture(silt).withNormalMap(slate, 0.9).withSurfaceMap(finishMap)
    .repeatTextures(7, 9).smoothTextures(8, "linear").paint("#233244")
// A radial mapping compresses peripheral rays of the inverted scene.
// The raster transmission pass then refracts that image through the
// convex front surface, including the sky, road and rear wheel together.
const x = fieldInput("x")
const y = fieldInput("y")
const r = x.hypot(y)
const radial = fieldValue(1).divide(r.scale(0.94).hypot(fieldValue(1))).scale(1, -1)
fn curved(m: Mesh) -> Mesh {
    return m.warped(1m, x.multiply(radial), y.multiply(radial), fieldValue(0)).smooth(38deg)
}
input body: Mesh = meshFile("blackwater-assets/stage-car.glb")
input wheel: Mesh = meshFile("blackwater-assets/stage-wheel.glb")
fn focus(m: Mesh) -> Mesh {
    return curved(m.rotate(0deg, -66deg, 0deg)
    .rotate(0deg, 0deg, 180deg).rotate(-8deg, 0deg, 0deg)
    .at(-0.54m, 0.84m, -1.18m).scale(1, 1, 0.24))
}
const virtual = merge([focus(body), focus(wheel.at(0.92m, 0.335m, 1.28m)).namespaceParts("rear"),
    focus(wheel.at(0.92m, 0.335m, -1.28m)).namespaceParts("front")])
const reflectedRoad = curved(sheet(12m, 8m, 55, 36).rotate(180deg, 0deg, 0deg)
    .rotate(-8deg, 0deg, 0deg).at(0m, 0.841m, -1.18m).scale(1, 1, 0.24))
    .material(0, 0.72).withTexture(silt).withNormalMap(slate, 0.83).withSurfaceMap(finishMap)
    .repeatTextures(3, 2).smoothTextures(8, "linear").paint("#66768a")
const reflectedFir = curved(trees.scale(0.46, 0.46, 0.46)
    .rotate(0deg, 0deg, 180deg).at(1.77m, 0.71m, -2.37m).scale(1, 1, 0.23))
const u = fieldInput("u").scale(2, -1)
const v = fieldInput("v").scale(2, -1)
const treeline = noiseField(u.scale(25), v.scale(11), 141)
const grit = noiseField(u.scale(27), v.scale(106), 55)
const sky = treeline.scale(0.46, -0.41).add(v).smoothstep(0.02, 0.61)
const hue = colorField("#0f181b").mix(colorField("#97815e"), grit.scale(0.17))
    .mix(colorField("#7d9da6").mix(colorField("#ffecca"), u.scale(-0.65, 0.12)), sky)
const inset = disk(0.067m, 80).rotate(90deg, 0deg, 0deg)
    .material(0, 1).withSurface(surface(colorField("#050809")).withEmission(hue))
    .castsShadow(false)
const drop = sphere(0.0035m, 16, 10).smooth().scale(0.88, 1.13, 0.96)
    .paint("#ffffff").material(0, 0.033, "#ffeac0", 0.08).glass(0.012m, 1.333).castsShadow(false)
const gravel = sphere(0.0024m, 6, 4).scale(1.18, 0.56, 0.81)
    .paint("#3c2d20").material(0.05, 0.53).clearcoat(0.28, 0.26)
fn dew(i: Int) -> Node3D {
    var s = 1
    if i % 2 == 0 { s = -1 }
    let at = point3(s * (0.079m + 0.77m * seeded(8, i)), 0.27m + seeded(61, i) * 1.02m,
        -2.17m + seeded(3, i) * 2.62m)
    let end = at.add(point3(s * 0.108m * seeded(774, i), -0.084m - 0.17m * seeded(912, i), -0.063m))
    var mesh = drop
    if i % 10 == 0 { mesh = gravel }
    if i % 3 == 0 { mesh = sphere(0.0023m, 8, 5).smooth().paint("#d7cfaf")
        .material(0, 0.07, "#ffd58e", 0.24 + 1.84 * seeded(111, i)).castsShadow(false) }
    let r = 0.24 + seeded(5, i) * seeded(6, i) * 5.9
    return object3d("dew-" + text(i), mesh, at)
        .motion([poseKey(0s, at, scale = r), poseKey(3s, end, roll = s * 42deg, scale = r)])
}
const radius = fieldInput("u").scale(2, -1).hypot(fieldInput("v").scale(2, -1))
const fall = radius.smoothstep(0.56, 1).oneMinus()
fn gleam(i: Int) -> Node3D {
    let pos = point3(-1.48m + 3.4m * seeded(130, i), -0.11m + 1.81m * seeded(41, i),
        -2.3m - 4.2m * seeded(919, i))
    var shade = "#ffd498"
    if i % 3 == 0 { shade = "#91adc6" }
    let spot = disk(0.071m, 24).rotate(90deg, 0deg, 0deg)
        .withSurface(surface(colorField("#26302a"))
            .withEmission(colorField(shade).multiply(fall.scale(0.09 + 2.91 * seeded(62, i)))))
        .castsShadow(false)
    return object3d("light-" + text(i), spot, pos, scale = 0.18 + 1.4 * seeded(41, i))
}
const sunGap = noiseField(u.scale(9), v.scale(5), 343).scale(0.47)
    .add(u.scale(0.84, 0.17)).subtract(v.scale(0.71)).smoothstep(0.39, 0.8)
const verge = sheet(29m, 16m, 1, 1).rotate(90deg, 0deg, 0deg).material(0, 1)
    .withSurface(surface(colorField("#172325")).withEmission(colorField("#ffdf9f").multiply(sunGap.scale(1.34))))
    .castsShadow(false)
// Glints on the far side of the plume. Each has a softer, amber core
// and a bright edge where low sunlight hits the water.
const contour = radius.smoothstep(0.3, 0.89).scale(0.44, 0.19).multiply(radius.smoothstep(0.87, 1).oneMinus())
const litDrop = disk(0.018m, 32).rotate(90deg, 0deg, 0deg)
    .withSurface(surface(colorField("#34271e"))
        .withEmission(colorField("#ffbd6b").multiply(contour.scale(3.1))))
    .opacity(0.52).castsShadow(false)
fn scatter(i: Int) -> Node3D {
    var side = 1
    if i % 2 == 0 { side = -1 }
    let pos = point3(side * (0.23m + 0.92m * seeded(301, i)), 0.06m + 1.47m * seeded(176, i), -3.1m - 2.45m * seeded(701, i))
    let end = pos.add(point3(-0.19m * seeded(42, i), -0.36m * seeded(602, i), 0.49m))
    let r = 0.09 + seeded(734, i) * seeded(163, i) * 2.7
    return object3d("sun-drop-" + text(i), litDrop, pos)
        .motion([poseKey(0s, pos, scale = r), poseKey(3s, end, scale = r)])
}
const objects = [
    object3d("verge", verge, point3(0m, 0.76m, -28.9m)),
    object3d("car", BlackwaterCoupe, point3(1.47m, 0m, -5.4m), yaw = -36deg)
        .motion([poseKey(0s, point3(2.03m, -1.24m, -11.7m), yaw = -66deg, scale = 2.65),
            poseKey(3s, point3(1.65m, -1.24m, -10.6m), yaw = -66deg, scale = 2.65)]),
    object3d("fir-l", trees, point3(-2.13m, -1.5m, -20.71m)),
    object3d("fir-r", trees, point3(-5.12m, -2.1m, -24.8m)),
    object3d("back-line", trees, point3(3.28m, -1.28m, -21m), yaw = 113deg, scale = 1.36),
    object3d("back-pine", trees, point3(1.46m, -1.61m, -25m), yaw = 42deg, scale = 0.77),
    object3d("image", virtual, center, scale = 0.059)
        .motion([poseKey(0s, point3(-0.002m, 0.75m, 0m), yaw = -5deg, scale = 0.056),
            poseKey(3s, center, yaw = 2deg, scale = 0.059)]),
    object3d("track", reflectedRoad, center, scale = 0.059),
    object3d("treetop", reflectedFir, center, scale = 0.059),
    object3d("image-road", inset, point3(0m, 0.75m, -0.068m)),
    object3d("bead", water, center),
    object3d("ground", road, point3(0m, -1.19m, -11m))
].concat(range(82).map(i => scatter(i))).concat(range(145).map(i => dew(i))).concat(range(15).map(i => gleam(i)))
fn macroView(d: Length, roll: Angle) -> View3D {
    return perspective(point3(0.004m, 0.751m, d), center, 14deg).rolled(roll)
}
// Follow the drop center throughout the push. The thin lens shifts
// the background from the visible fender to a broad wash of paint.
const opening = perspective(point3(-0.031m, 0.74m, 4.55m), center, 14deg).rolled(3deg)
const ending = perspective(point3(0.004m, 0.751m, 0.594m), center, 14deg).rolled(-5deg)
pub fn beadShot() -> Clip {
    let scene = scene3d(objects, opening, "#282d20")
        .lit(point3(-3.6m, -0.76m, 1.68m), "#ffcd7a", 1.72, "#a9bbc8", 0.76)
        .withSkyImage(forestLight, 3.6, true, shownAt = 1.48)
        .withPanel(point3(-1.18m, 0.31m, -0.4m), center, 0.095m, 1.88m, "#bfcbdc", 6)
        .withPanel(point3(1.62m, -0.47m, -0.57m), center, 2.8m, 0.052m, "#ffc272", 13.1)
        .withPanel(point3(0.68m, 1.52m, -1.5m), center, 0.76m, 1.83m, "#ffc581", 11)
        .withPanel(point3(-1.61m, 0.07m, -1.4m), center, 0.61m, 2.32m, "#c8e9ff", 9)
        .graded(0.91, "aces")
    return sceneShot(scene, 3s)
        .withViews([viewKey(0s, opening), viewKey(0.5s, macroView(2.77m, 2deg), "linear"),
            viewKey(1s, macroView(1.85m, 1deg), "linear"), viewKey(1.5s, macroView(1.34m, 0deg), "linear"),
            viewKey(2s, macroView(0.995m, -1deg), "linear"), viewKey(2.5s, macroView(0.77m, -3deg), "linear"),
            viewKey(3s, ending, "linear")], "curved")
        .withLens(0.032m, samples = 12)
        .withBloom(0.37, 0.68).shot("bead")
}
pub video Bead { sequence [beadShot()] }
