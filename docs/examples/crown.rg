// Copper crown. The petal turns outward, dips and curls back under
// the flower. Its largest width and thickness fall at different knots.
fn petalPath(open: Float) -> Curve3D {
    return curve3d([
        point3(0m, 0m, 0m), point3(0m, 0.19m, 0.107m),
        point3(0m, 0.38m, 0.201m + open * 0.2m),
        point3(0m, 0.589m - open * 0.013m, 0.351m + open * 0.329m),
        point3(0m, 0.658m - open * 0.083m, 0.55m + open * 0.327m),
        point3(0m, 0.617m - open * 0.167m, 0.62m + open * 0.395m),
        point3(0m, 0.53m - open * 0.218m, 0.601m + open * 0.368m)
    ])
}

fn petal(open: Float, sides: Int, steps: Int) -> Mesh {
    return petalPath(open).sweep([
        point2(0.012m, 0.011m), point2(0.045m, 0.035m),
        point2(0.125m, 0.039m), point2(0.172m, 0.028m),
        point2(0.16m, 0.019m), point2(0.062m, 0.01m),
        point2(0.003m, 0.002m)
    ], sides = sides, steps = steps, twist = 16deg).smooth(72deg)
}

fn copper() -> Surface {
    let u = fieldInput("u")
    let v = fieldInput("v")
    let across = u.scale(1, 0.25).wave().scale(2, -1).abs()
    let ribs = across.scale(13).add(v.scale(-1.5)).wave().power(8)
    let rim = across.smoothstep(0.94, 1).scale(0.72)
    let center = across.smoothstep(0.015, 0.099).oneMinus().scale(0.31)
    let flecks = noiseField(across.scale(48), v.scale(127), 204).smoothstep(0.63, 0.98)
    let silk = colorField("#631430")
        .mix(colorField("#f43823"), v.smoothstep(0.03, 0.46))
        .mix(colorField("#ff9531"), v.smoothstep(0.48, 0.92))
        .mix(colorField("#fff7bd"), rim.add(ribs.scale(0.18)).add(center))
        .mix(colorField("#771131"), flecks.scale(0.43))
    return surface(silk)
}

input fibers: Texture = bakeSurface(copper(), 256)

asset Blossom(sides: Int = 16, steps: Int = 5) -> Mesh {
    // Keep the same topology and the closed pose's UVs throughout the clip.
    let lobe = petal(0.0, sides, steps)
        .withShape("spread", petal(1.0, sides, steps)).morphNormals()
        .withTexture(fibers).smoothTextures(4).material(0.11, 0.41, "#ff410b", 0.074)
        .namedPart("petal")
    let skirt = lobe.rotate(19deg, 0deg, 0deg).radial(11, 0.043m).namespaceParts("lower")
    let middle = lobe.scale(0.86, 0.93, 0.8)
        .radial(9, 0.04m).rotate(0deg, 17deg, 0deg).namespaceParts("middle")
    let cup = lobe.scale(0.64, 0.86, 0.64).rotate(-20deg, 0deg, 0deg)
        .radial(7, 0.041m).rotate(0deg, 41deg, 0deg).namespaceParts("inner")
    let core = sphere(0.198m, 24).smooth().scale(1, 1.03, 1).paint("#731c38")
        .material(0.16, 0.33, "#ff141d", 0.033)
        .at(0m, 0.223m, 0m).namedPart("core")
    let stem = curve3d([point3(0m, 0.333m, 0m), point3(0m, 0.51m, 0.051m),
        point3(0m, 0.669m, 0.092m)])
        .tube(0.011m, 6, 3, 0.54).smooth().paint("#fff8be")
        .material(0.19, 0.36, "#ffea9e", 0.27)
    let pollen = sphere(0.034m, 10).scale(0.64, 1.15, 0.74).smooth()
        .at(0m, 0.679m, 0.096m).paint("#ffc22d").material(0.32, 0.31, "#ff9b06", 0.31)
    let stamen = merge([stem, pollen])
    let stamens = merge([stamen.radial(13, 0.048m),
        stamen.scale(0.63, 1.038, 0.63).radial(8, 0.015m)])
        .namedPart("anthers")
    return merge([core, stamens, skirt, middle, cup])
        .withShapeClip("bloom", "spread", [shapeKey(0s, 0), shapeKey(2.1s, 1)], "smooth")
}

input Crown: Mesh = Blossom()
export Crown to "crown.glb"

const origin = point3(0m, 0m, 0m)
const bloom = object3d("crown", Crown, origin).playing("bloom")
const budView = perspective(point3(-1.287m, 1.874m, 2.325m), point3(0m, 0.271m, 0m), 35deg)
const fullView = perspective(point3(0.368m, 3.092m, 2.418m), point3(0m, -0.039m, 0m), 34deg)

// A dim sky gradient catches the pollen and rims.
fn night() -> Surface {
    let u = fieldInput("u")
    let v = fieldInput("v")
    let glow = v.smoothstep(0.624, 0.88).oneMinus()
    let haze = noiseField(u.scale(28), v.scale(12), 454).scale(0.97, 0.28)
    return surface(colorField("#211635").mix(colorField("#1b807b"), glow.multiply(haze)))
}
input dusk: Texture = bakeSurface(night(), 256)

const study = scene3d([bloom], budView, "#082427")
    .lit(point3(-2m, 1.7m, 1m), "#fff1cf", 1.11, "#ffecc6", 0.51)
    .withSkyImage(dusk, 0.45, true, blur = 0.021, shownAt = 1.12)
    .withShadows().withBloom(0.21, 0.51)
    .withPanel(point3(1.9m, 1.27m, -1.8m), origin, 2.7m, 0.48m, "#ff9e52", 3.4)
    .withPanel(point3(1.3m, 2.7m, 1.8m), origin, 2.3m, 2.6m, "#ffccc8", 1.16)
    .graded(1.05, "aces")

video Unfurl {
    let shot = sceneShot(study, 2.5s)
    sequence [shot.withViews([viewKey(0s, budView), viewKey(2.25s, fullView)])]
}
export Unfurl to "bloom.mp4" at 24fps
