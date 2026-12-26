// A separate Sable Pass lighting and material study. The road drives every placement.
const zero = point3(0m, 0m, 0m)
const x = fieldInput("x")
const z = fieldInput("z")
const u = fieldInput("u")
const v = fieldInput("v")
const center = z.scale(1 / 87, 0.11).wave().scale(11.6, -5.8)
const shoulder = x.subtract(center).abs()
const banks = shoulder.smoothstep(4.0, 13.0)
const slopes = noiseField(x.scale(0.095), z.scale(0.16), 603)
const ridge = noiseField(x.scale(0.28), z.scale(0.39), 292)
const rut = shoulder.subtract(fieldValue(1.09)).abs().smoothstep(0.055, 0.46).oneMinus()
const channel = x.subtract(center).smoothstep(4.55, 9.2)
const rockFace = channel.scale(0.25).multiply(slopes.scale(0.92, 0.23)).multiply(banks)
const roll = z.scale(1 / 132, 0.06).wave().scale(0.026, 0.22)
const contour = roll.add(slopes.scale(0.135, -0.024).add(ridge.scale(0.042)).multiply(banks))
    .add(rockFace).subtract(rut.scale(0.0042))
const grade = contour.heightField(96m, 144m, 8m, 97, 193).at(0m, -1.845m, 0m)

pub fn blackwaterHeight(x: Length, z: Length) -> Length {
    return grade.heightAt(x, z)
}

pub fn blackwaterRoad(z: Length, offset: Length = 0m) -> Point3 {
    let x = 5.8m * sin((z / 87m + 0.11) * 360deg) + offset
    return point3(x, blackwaterHeight(x, z), z)
}

fn stoneTexture() -> Surface {
    let gravel = noiseField(u.scale(102), v.scale(102), 526)
    let dust = noiseField(u.scale(213), v.scale(213), 971)
    let scratches = noiseField(u.scale(74), v.scale(165), 691)
    let grain = gravel.smoothstep(0.54, 0.77).scale(0.73).add(dust.scale(0.14)).add(scratches.scale(0.13))
    return surface(colorField("#252525").mix(colorField("#a6a6a6"), grain))
}
input pebbles: Texture = bakeSurface(stoneTexture(), 512)
input gritNormal: Texture = relief(pebbles, 1.1)

fn groundColors() -> Surface {
    let lane = shoulder.smoothstep(3.1, 4.2).oneMinus()
    let stones = noiseField(x.scale(22), z.scale(24), 482)
    let sand = noiseField(x.scale(3.3), z.scale(0.57), 182)
    let drips = noiseField(x.scale(5.6), z.scale(0.91), 562).smoothstep(0.39, 0.65)
    let water = drips.scale(0.81).add(rut.scale(0.26)).multiply(lane)
    let road = colorField("#2a2825").mix(colorField("#67645f"), stones.scale(0.37).add(sand.scale(0.65)))
    let edge = colorField("#2a3024").mix(colorField("#62624d"), sand)
    return surface(edge.mix(road, lane).mix(colorField("#202523"), water.scale(0.48)))
        .withRoughness(water.scale(-0.76, 0.86))
}
const surfacePaint = groundColors()
fn tile(i: Int) -> Node3D {
    let col = i % 4
    let row = round((i - col) / 4)
    let mesh = grade.patch(col * 24, row * 32, 24, 32).material(0.028, 0.56)
        .withSurface(surfacePaint).withNormalMap(gritNormal, 0.36, 52)
        .smoothTextures(8).clearcoat(0.18, 0.29)
    return object3d("bw-ground-" + text(i), mesh, zero)
}
const land = range(24).map(i => tile(i))

input spruce: Mesh = meshFile("blackwater-assets/spruce.glb")
input distantSpruce: Mesh = meshFile("blackwater-assets/spruce-distant.glb")
fn tallTree(i: Int) -> Node3D {
    let side = (i % 2) * 2 - 1
    let z = -69m + (i - i % 2) * 2.58m + 3.42m * seeded(1241, i)
    let x = side * (5.95m + 3.46m * seeded(523, i))
    return object3d("bw-spruce-" + text(i), spruce, blackwaterRoad(z, x),
        yaw = seeded(180, i) * 360deg, scale = 0.72 + 0.54 * seeded(274, i))
        .withDetail(32m, distantSpruce)
}
fn backTree(i: Int) -> Node3D {
    let side = (i % 2) * 2 - 1
    let row = i % 7
    let z = -70m + 141m * seeded(1542, i)
    let x = side * (10.2m + row * 3.73m + 6.3m * seeded(5147, i))
    return object3d("bw-distant-" + text(i), distantSpruce, blackwaterRoad(z, x),
        yaw = seeded(472, i) * 360deg, scale = 0.57 + 0.89 * seeded(741, i))
}
const trees = range(54).map(i => tallTree(i)).concat(range(238).map(i => backTree(i)))

fn rocks() -> Mesh {
    let lichen = noiseField(x.scale(6.2), z.scale(3.3), 842)
    let shape = noiseField(x.add(z).scale(4.3), fieldInput("y").scale(4.1), 481)
    let gray = colorField("#333734").mix(colorField("#747b73"), shape)
    let tone = gray.mix(colorField("#57604e"), lichen.smoothstep(0.25, 0.73))
    return sphere(0.62m, 10, 5).scale(1.52, 0.67, 1.12)
        .displaced(0.145m, shape.scale(2, -1), 1).smooth(36deg)
        .vertexColors(tone).paint("#ffffff").material(0.03, 0.68)
}
const shale = rocks()
fn rock(i: Int) -> Node3D {
    let edge = (i % 2) * 2 - 1
    let offset = edge * (3.73m + 7.04m * seeded(4164, i))
    let scale = 0.14 + 1.04 * seeded(5844, i) * seeded(937, i)
    return object3d("bw-shale-" + text(i), shale, blackwaterRoad(68m - seeded(8222, i) * 134m, offset),
        yaw = seeded(774, i) * 360deg, scale = scale, pitch = 12deg * (seeded(517, i) - 0.5))
}
const stones = range(159).map(i => rock(i))

fn rush() -> Mesh {
    var leaves: List<Mesh> = []
    for i in range(13) {
        let height = 0.18m + 0.49m * seeded(1144, i)
        let reach = 0.08m + 0.34m * seeded(592, i)
        let width = 0.007m + 0.014m * seeded(845, i)
        let blade = extrude([
            point2(-width, 0m), point2(width, 0m), point2(reach * 0.12 + width, height * 0.42),
            point2(reach * 0.58 + width * 0.50, height * 0.74), point2(reach, height),
            point2(reach * 0.58 - width * 0.50, height * 0.74), point2(reach * 0.12 - width, height * 0.42)
        ], 0.0015m)
        var paint = "#666948"
        if i % 3 == 0 { paint = "#465337" }
        if i % 3 == 1 { paint = "#65704c" }
        leaves = leaves.append(blade.rotate(0deg, i * 137.5deg, 0deg)
            .at(0.063m * sin(i * 92deg), 0m, 0.073m * cos(i * 77deg)).paint(paint))
    }
    return merge(leaves).castsShadow(false)
}
const grass = rush()
fn grassClump(i: Int) -> Node3D {
    let side = (i % 2) * 2 - 1
    let z = 68m - 136m * seeded(696, i)
    let x = side * (3.66m + 5.1m * seeded(226, i) * seeded(166, i))
    return object3d("bw-rush-" + text(i), grass, blackwaterRoad(z, x),
        yaw = seeded(616, i) * 360deg, scale = 0.42 + 0.96 * seeded(3961, i))
}
const grasslands = range(328).map(i => grassClump(i))

pub fn blackwaterSet(nodes: List<Node3D>, view: View3D, background: String = "#414b4d") -> Scene3D {
    return scene3d(nodes.concat(land), view, background).withInstances(trees.concat(stones).concat(grasslands))
}

// A sun-facing gap catches low sun, with open shade shaded by overcast sky.
const sun = point3(-14m, 4.9m, -8.8m)
input morning: Texture = daylight(sun, 6.9, 1.55, haze = 0.004, clouds = 0.33)
pub fn blackwaterScene(nodes: List<Node3D>, view: View3D) -> Scene3D {
    return blackwaterSet(nodes, view, "#9aaba9")
        .lit(sun, "#ffe3bd", 1.58, "#c5d2d5", 0.58)
        .withGround("#5b5548").withSkyImage(morning, 0.065, true, shownAt = 0.148)
        .withShadows(0.95).withShadowMaps(2048, 2)
        .withHaze("#a1ada8", 0.012, "srgb")
        .withMist(92m, "#bdc3ba", 0.46, 16, 0.35m, 4.3m)
        .withBloom(0.11, 1.19).graded(0.72, "aces")
}

// Rain has pooled in the ruts. The coarse field follows the bend. All three
// maps share a 3.2 m repeat in world space across every terrain patch.
input silt: Texture = textureFile("media/objects/531434cc43a187cac9a3c9619447f23386bd0e2ea184282ee21a6d1d10579003.rgmedia")
input slate: Texture = textureFile("media/objects/80240ca30bee18a9cb0ea58694a9c92aacb5aa9a597dffdd22c3f3b2206d1841.rgmedia")
input finishMap: Texture = textureFile("media/objects/61deb69420a343379ee83128bb75c4017fe5601d552a499d11392fecb7af2a6e.rgmedia")

fn runSurface() -> Surface {
    let path = x.subtract(center)
    let wash = noiseField(x.scale(2.8), z.scale(2.1), 479)
    let churn = noiseField(path.scale(8.7), z.scale(1.9), 89)
    let track = shoulder
    let lane = track.smoothstep(2.90, 4.14).oneMinus()
    let trench = rut
    let runs = noiseField(path.scale(3.1), z.scale(0.42), 74)
    let wet = runs.scale(0.65).add(churn.scale(0.31)).add(trench.scale(0.33))
        .add(wash.scale(0.13)).smoothstep(0.43, 0.83).multiply(lane)
    let soil = colorField("#534d4a").mix(colorField("#b7aba4"), churn.scale(0.46).add(runs.scale(0.64)))
    let edge = colorField("#68704b")
    return surface(edge.mix(soil, lane).mix(colorField("#292827"), wet.scale(0.81)))
        .withRoughness(wet.scale(-0.68, 0.88))
}
const bed = runSurface()

fn runTile(i: Int) -> Node3D {
    let col = i % 4
    let row = round((i - col) / 4)
    let mesh = grade.patch(col * 24, row * 32, 24, 32).material(0.014, 0.58)
        .withSurface(bed).withTexture(silt).withNormalMap(slate, 0.76)
        .withSurfaceMap(finishMap).repeatTextures(30, 45).smoothTextures(8, "linear")
    return object3d("bw-ground-" + text(i), mesh, zero)
}
const course = range(24).map(i => runTile(i))
input fir: Mesh = meshFile("blackwater-assets/fir.glb")
input farFir: Mesh = meshFile("blackwater-assets/fir-distant.glb")
fn firTree(i: Int) -> Node3D {
    let side = (i % 2) * 2 - 1
    let z = -65m + seeded(346, i) * 113m
    // Allow the full crown to clear the chase rail, even on the outside turn.
    let scale = 0.53 + seeded(333, i) * 1.28
    let x = side * (4.35m + 2.15m * scale + seeded(340, i) * 4.19m)
    let at = blackwaterRoad(z, x)
    return object3d("bw-fir-" + text(i), fir, at, yaw = seeded(55, i) * 360deg,
        roll = (seeded(44, i) - 0.5) * 8deg, scale = scale)
        .withDetail(26m, farFir)
}
fn copse(i: Int) -> Node3D {
    let side = (i % 2) * 2 - 1
    let z = -70m + seeded(912, i) * 119m
    let size = 0.74 + seeded(620, i) * 1.71
    let x = side * (7.4m + size * 2.65m + seeded(235, i) * 26m)
    return object3d("bw-copse-" + text(i), farFir, blackwaterRoad(z, x),
        yaw = seeded(16, i) * 360deg, scale = size)
}
// The road disappears behind two irregular ranks along the far ridge.
fn skyline(i: Int) -> Node3D {
    let x = 14m - (i % 18) * 2.78m + seeded(266, i) * 1.52m
    let z = 41m + seeded(267, i) * 9.6m + roundDown(i / 18) * 9.1m
    let height = blackwaterHeight(x, z) - 0.18m
    return object3d("bw-copse-sky-" + text(i), farFir, point3(x, height, z),
        yaw = seeded(273, i) * 360deg, scale = 0.83 + seeded(277, i) * 0.98)
}
const backdrop = range(36).map(i => skyline(i))
const wood = range(82).map(i => firTree(i)).concat(range(256).map(i => copse(i))).concat(backdrop)
fn exitSkyline(i: Int) -> Node3D {
    let side = (i % 2) * 2 - 1
    let z = -68m - seeded(737, i) * 3.6m
    let edge = 5.8m + roundDown(i / 2) * 2.14m + seeded(103, i) * 2.95m
    return object3d("bw-copse-exit-" + text(i), farFir, blackwaterRoad(z, side * edge),
        yaw = seeded(527, i) * 360deg, scale = 0.96 + seeded(550, i) * 0.89)
}
const reducedWood = range(68).map(i => firTree(i)).concat(range(232).map(i => copse(i)))
    .concat(range(18).map(i => skyline(i))).concat(range(18).map(i => exitSkyline(i)))
// Dark, low stems bridge the open strip of soil between the larger rushes.
const tuft = grass.scale(0.72, 0.47, 0.65).paint("#555930").material(0.01, 0.82).castsShadow(false)
fn verge(i: Int) -> Node3D {
    let side = (i % 2) * 2 - 1
    let z = 44m - 94m * seeded(617, i)
    let x = side * (3.24m + 3.36m * seeded(807, i) * seeded(141, i))
    return object3d("bw-tuft-" + text(i), tuft, blackwaterRoad(z, x),
        yaw = seeded(618, i) * 360deg, scale = 0.64 + 0.76 * seeded(391, i))
}
const lowerBank = range(292).map(i => verge(i))
const rim = point3(-8.3m, 4.9m, -13m)
input brokenCloud: Texture = daylight(rim, 6.6, 1.8, haze = 0.006, clouds = 0.42)

fn runSet(nodes: List<Node3D>, view: View3D, trees: List<Node3D>) -> Scene3D {
    return scene3d(nodes.concat(course), view, "#91a8af")
        .withInstances(trees.concat(stones).concat(grasslands).concat(lowerBank))
        .lit(rim, "#ffdfaf", 2.48, "#adcae1", 0.67).withGround("#494341")
        .withShadows(0.98).withShadowMaps(2048, 2)
        .withHaze("#84a3ad", 0.016, "srgb")
        .withMist(79m, "#bac9d4", 0.54, 14, 0.47m, 6.2m)
        .withBloom(0.14, 1.07).graded(0.92, "aces")
}


// Capture the unoccupied bend once. Its trees, pavement and openings in
// the canopy provide the indirect light and reflections during the shot.
const probeEye = blackwaterRoad(7m).add(point3(0m, 1.27m, 0m))
const probeView = perspective(probeEye, probeEye.add(point3(0m, 0m, -1m)), 90deg)
pub video BlackwaterCanopy {
    let forest = runSet([], probeView, wood).withSkyImage(brokenCloud, 0.097, true, shownAt = 0.24)
    sequence [sceneShot(forest, 1s)]
}

input canopyLight: Texture = skyFile("blackwater-assets/canopy.hdr")
pub fn runScene(nodes: List<Node3D>, view: View3D, reducedForest: Bool = false) -> Scene3D {
    var trees = wood
    if reducedForest { trees = reducedWood }
    return runSet(nodes, view, trees).withSkyImage(canopyLight, 2.2, true, shownAt = 1.48)
}
