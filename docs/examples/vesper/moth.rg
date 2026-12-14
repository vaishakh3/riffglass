// Indian moon moth. The two wings on each side have independent strokes.
// Both halves of the atlas follow one physical chord, leading edge at 1.
fn scales() -> Surface {
    let u = fieldInput("u")
    let v = fieldInput("v")
    let side = u.smoothstep(0.49, 0.51).scale(2, -1)
    let chord = u.scale(2).fract().scale(1.0416667, -0.0208333).wave().scale(2, -1).multiply(side)
    let span = v.scale(1.25, -0.0125)
    let grain = noiseField(u.scale(345), v.scale(523), 592)
    let nap = noiseField(u.scale(32), span.scale(92), 821)
    let edge = span.scale(0.78).add(chord.abs().scale(0.26)).add(nap.scale(0.08, -0.04))
    let want = edge.smoothstep(0.26, 0.99).oneMinus().add(grain.scale(0.24, -0.21))
    let bone = colorField("#ffecaf")
    let plum = colorField("#561d37")
    let ink = colorField("#1a1023")
    let silk = colorField("#1c9b84").mix(colorField("#fbf2a4"), want)
        .mix(colorField("#79ebc6"), nap.scale(0.47))
    let light = chord.scale(0.24, 0.23).multiply(span.scale(-0.8, 1))
    let wing = silk.mix(colorField("#fff4ca"), light)
    // The ribs radiate from the hinge. Each forks close to the margin.
    let bend = chord.add(span.scale(2.8, 0.3).wave().scale(0.12))
    let fan = bend.atan2(span.scale(2.7, 0.04)).scale(7.1).add(bend.scale(0.85))
    let ribs = fan.fract().scale(1, -0.5).abs()
    let forks = ribs.subtract(span.smoothstep(0.53, 0.93).scale(0.26)).abs()
    let veins = forks.smoothstep(0.009, 0.056).oneMinus()
    let stroke = ribs.smoothstep(0.04, 0.24).oneMinus()
    let striae = fan.scale(8).add(nap.scale(0.6)).wave().scale(0.15, 0.04)
    let dust = wing.mix(bone, striae)
    let lines = dust.mix(colorField("#539272"), stroke.scale(0.36))
        .mix(colorField("#235753"), veins.multiply(grain.scale(0.38, 0.48)))
    let fringe = span.add(chord.abs().scale(0.285)).add(fan.wave().scale(0.023))
        .add(grain.scale(0.013))
    let band = fringe.smoothstep(0.956, 0.971).multiply(fringe.smoothstep(0.978, 0.996).oneMinus())
    let margin = lines.mix(colorField("#c37d59"), band.scale(0.86))
        .mix(colorField("#d3efaf"), fringe.smoothstep(1.02, 1.13).scale(0.74))
        .mix(colorField("#9f4549"), chord.abs().smoothstep(0.956, 1).multiply(span.smoothstep(0.25, 0.65)))
    let rim = chord.add(grain.scale(0.019))
    let costa = margin.mix(colorField("#f0bd75"), rim.smoothstep(0.838, 0.871))
        .mix(plum.mix(colorField("#b43b53"), grain), rim.smoothstep(0.87, 0.893))
        .mix(bone, rim.smoothstep(0.997, 1.0))
    // Concentric rings, an ivory crescent and a dark pupil.
    let x = span.scale(8.24, -4.08).add(chord.scale(0.26))
    let y = chord.scale(2.88, -0.49)
    let d = x.hypot(y).add(grain.scale(0.046))
    let rays = y.atan2(x).scale(7).wave()
    let amber = colorField("#dc6135").mix(colorField("#ffcc62"), rays.scale(0.37, 0.39))
    let eye = ink.mix(colorField("#24768b"), y.smoothstep(-0.21, 0.37))
        .mix(bone, x.scale(1, -0.13).hypot(y.scale(1, 0.221)).smoothstep(0.052, 0.102).oneMinus())
        .mix(bone, x.scale(1, -0.13).hypot(y).smoothstep(0.45, 0.51))
        .mix(plum, d.smoothstep(0.51, 0.55))
        .mix(amber, d.smoothstep(0.63, 0.69))
        .mix(plum, d.smoothstep(0.84, 0.9))
        .mix(bone, d.smoothstep(0.99, 1.07))
        .mix(costa, d.smoothstep(1.14, 1.28))
    // The bottom strip carries the body, collar, eyes and feelers.
    let length = v.scale(8.333333, -7.083333)
    let ridge = length.scale(12).wave().smoothstep(0.63, 1)
    let gold = colorField("#954528")
    let down = bone.mix(gold, grain.multiply(nap).scale(1.28))
        .mix(gold, ridge.multiply(length.smoothstep(0.43, 0.61)).scale(0.49))
        .mix(plum, length.smoothstep(0.097, 0.13).multiply(length.smoothstep(0.18, 0.22).oneMinus()))
    let swatches = down.mix(plum, u.smoothstep(0.23, 0.26)).mix(ink, u.smoothstep(0.48, 0.51))
        .mix(colorField("#e9994e"), u.smoothstep(0.73, 0.76))
    return surface(eye.mix(swatches, v.smoothstep(0.82, 0.83)))
}

input pigment: Texture = bakeSurface(scales(), 512)

fn tint(piece: Mesh, swatch: Int) -> Mesh {
    return piece.uvRegion(0.03 + 0.25 * swatch, 0.85, 0.185, 0.12)
}

// A frenulum links the leading part of each hindwing to the forewing.
// The overlap follows the front pair. The scalloped tips and streamers
// reach their peak a little later. Both pairs pivot about the same line.
fn bend(panel: Mesh, angle: Angle, weight: Field) -> Mesh {
    let x = fieldInput("x")
    let y = fieldInput("y")
    let dx = x.scale(cos(angle) - 1).subtract(y.scale(sin(angle)))
    let dy = x.scale(sin(angle)).add(y.scale(cos(angle) - 1))
    return panel.warped(1m, dx.multiply(weight), dy.multiply(weight), fieldValue(0))
}

fn fore(side: Float, sides: Int, steps: Int) -> Mesh {
    let blade = loft([
        section(0m, 0.12m, 0.046m, side * 0.31m),
        section(0.18m, 0.53m, 0.064m, side * 0.248m, 0.036m),
        section(0.58m, 1.065m, 0.085m, side * 0.224m, 0.078m),
        section(0.94m, 1.36m, 0.073m, side * 0.292m, 0.084m),
        section(1.27m, 1.52m, 0.057m, side * 0.4m, 0.076m),
        section(1.65m, 1.52m, 0.047m, side * 0.54m, 0.054m),
        section(1.96m, 1.4m, 0.038m, side * 0.696m, 0.022m),
        section(2.25m, 1.12m, 0.027m, side * 0.868m, -0.009m),
        section(2.46m, 0.77m, 0.024m, side * 1.08m, -0.045m),
        section(2.61m, 0.486m, 0.019m, side * 1.24m, -0.052m),
        section(2.68m, 0.16m, 0.014m, side * 1.337m, -0.044m),
        section(2.69m, 0.038m, 0.01m, side * 1.395m, -0.032m)
    ], sides, steps).rotate(0deg, side * 90deg, 0deg).smooth(68deg).at(0m, 0.046m, 0m)
    return blade.uvRegion(0.26 + side * 0.25, 0.01, 0.48, 0.8)
        .withShape("rise", blade.rotate(0deg, 0deg, side * 70deg))
        .withShape("dive", blade.rotate(0deg, 0deg, side * -70deg))
        .morphNormals().at(side * 0.11m, 0m, 0m)
}

fn train(side: Float, sides: Int, steps: Int) -> Mesh {
    let fan = loft([
        section(0m, 0.13m, 0.036m, side * -0.03m),
        section(0.15m, 0.64m, 0.045m, side * -0.28m, 0.017m),
        section(0.4m, 1.19m, 0.062m, side * -0.65m, 0.032m),
        section(0.76m, 1.59m, 0.068m, side * -0.928m, 0.035m),
        section(1.03m, 1.59m, 0.058m, side * -1.005m, 0.013m),
        section(1.31m, 1.422m, 0.044m, side * -0.995m, -0.02m),
        section(1.49m, 0.982m, 0.036m, side * -0.81m, -0.04m),
        section(1.61m, 0.501m, 0.028m, side * -0.55m, -0.06m),
        section(1.66m, 0.08m, 0.012m, side * -0.355m, -0.102m)
    ], sides, steps).rotate(0deg, side * 90deg, 0deg).smooth(68deg)
        .uvRegion(0.26 + side * 0.25, 0.01, 0.48, 0.8)
    let tail = loft([
        section(1.58m, 0.309m, 0.023m, side * 0.858m, 0.022m),
        section(1.84m, 0.214m, 0.027m, side * 0.891m, -0.009m),
        section(2.01m, 0.118m, 0.03m, side * 0.96m, -0.054m),
        section(2.27m, 0.11m, 0.025m, side * 1.012m, -0.042m),
        section(2.53m, 0.182m, 0.026m, side * 0.996m, 0.024m),
        section(2.74m, 0.204m, 0.024m, side * 0.92m, 0.083m),
        section(2.86m, 0.096m, 0.016m, side * 0.84m, 0.1m),
        section(2.88m, 0.018m, 0.01m, side * 0.81m, 0.094m)
    ], sides, steps).smooth(86deg).uvRegion(0.26 + side * 0.25, 0.571, 0.48, 0.21)
    let pair = merge([fan, tail]).at(0m, -0.052m, 0m)
    let free = fieldInput("z").smoothstep(0.56, 1.43)
    return pair.withShape("rise", bend(pair, 70deg * side, free.oneMinus()))
        .withShape("dive", bend(pair, -70deg * side, free.oneMinus()))
        .withShape("open", bend(pair, 70deg * side, free))
        .withShape("close", bend(pair, -70deg * side, free))
        .morphNormals().at(side * 0.11m, 0m, 0m)
}

fn whisker(side: Float, sides: Int, steps: Int) -> Mesh {
    let eye = sphere(0.089m, sides).smooth().scale(0.8, 1.17, 1.07)
        .at(side * 0.145m, 0.062m, -0.589m)
    let branch = curve3d([
        point3(side * 0.057m, 0.15m, -0.595m),
        point3(side * 0.134m, 0.214m, -0.77m),
        point3(side * 0.329m, 0.239m, -0.97m),
        point3(side * 0.505m, 0.207m, -1.12m),
        point3(side * 0.615m, 0.107m, -1.27m)
    ])
    let wand = branch.tube(0.024m, 6, steps, 0.18)
    var pieces = [tint(eye, 2), tint(wand, 1)]
    // Paired combs along the shaft. The game mesh keeps a single wand.
    if steps > 1 {
        for i in range(17) {
            let t = (i + 1) / 19.0
            let base = branch.pointAt(t)
            let width = 0.012m + 0.071m * sin(164deg * t)
            for j in range(2) {
                let s = 1 - 2 * j
                let end = base.add(point3(side * (s * width + 0.038m), 0.011m, s * width - 0.045m))
                let fin = curve3d([base, end]).tube(0.009m, 4, 1, 0.08)
                pieces = pieces.append(tint(fin, 3))
            }
        }
        let glint = sphere(0.012m, 6).at(side * 0.191m, 0.132m, -0.646m)
        pieces = pieces.append(tint(glint, 0))
    }
    for i in range(3) {
        let k = i - 1
        let leg = curve3d([
            point3(side * 0.083m, -0.087m, k * 0.12m - 0.18m),
            point3(side * 0.261m, -0.228m, k * 0.224m - 0.18m),
            point3(side * 0.267m, -0.321m, k * 0.435m - 0.119m),
            point3(side * 0.344m, -0.366m, k * 0.528m - 0.029m)
        ]).tube(0.029m, 5, steps, 0.25)
        pieces = pieces.append(tint(leg, 1))
    }
    return merge(pieces)
}

fn spindle(sides: Int, steps: Int) -> Mesh {
    let body = loft([
        section(-0.733m, 0.094m, 0.079m, 0m, 0.018m),
        section(-0.62m, 0.331m, 0.314m, 0m, 0.047m),
        section(-0.516m, 0.314m, 0.323m, 0m, 0.043m),
        section(-0.362m, 0.473m, 0.43m, 0m, 0.039m),
        section(-0.177m, 0.5m, 0.482m, 0m, 0.045m),
        section(0m, 0.4m, 0.415m, 0m, 0.021m),
        section(0.19m, 0.321m, 0.352m, 0m, -0.035m),
        section(0.37m, 0.374m, 0.385m, 0m, -0.069m),
        section(0.54m, 0.372m, 0.358m, 0m, -0.076m),
        section(0.76m, 0.317m, 0.309m, 0m, -0.09m),
        section(0.955m, 0.238m, 0.241m, 0m, -0.117m),
        section(1.15m, 0.055m, 0.06m, 0m, -0.167m)
    ], sides, steps).smooth(74deg)
    return merge([tint(body, 0), whisker(1, sides, steps), whisker(-1, sides, steps)])
}

// Two targets at +/-70 degrees span the sine and cosine terms of
// rotation. A single blend to either endpoint would shorten the wing.
fn beat(bias: Float, lag: Angle) -> List<ShapeKey> {
    var output: List<ShapeKey> = []
    for i in range(61) {
        let phase = i * 6deg - lag
        let turn = 10deg + 47deg * sin(phase) + 5deg * sin(2 * phase + 40deg)
        let sum = (1 - cos(turn)) / (1 - cos(70deg))
        let gap = sin(turn) / sin(70deg)
        // Radians per second. 0.438649... = (pi / 180) * 2 pi * 4 Hz.
        let speed = 0.43864908449 * (47 * cos(phase) + 10 * cos(2 * phase + 40deg))
        let rate = speed * (sin(turn) / (1 - cos(70deg)) + bias * cos(turn) / sin(70deg)) * 0.5
        output = output.append(shapeKey(250ms * i / 60, (sum + bias * gap) * 0.5, rate, rate))
    }
    return output
}

pub asset MoonMoth(wingspan: Length = 0.14m, sides: Int = 12, steps: Int = 2) -> Mesh {
    let insect = merge([fore(1, sides, steps), fore(-1, sides, steps),
        train(1, sides, steps), train(-1, sides, steps), spindle(sides, steps)])
    let scale = wingspan / 5.6m
    return insect.scale(scale, scale, scale).withTexture(pigment).smoothTextures(1, "linear").material(0, 0.53)
        .withShapeClip("flight", "rise", beat(1, 0deg), "cubic")
        .withShapeClip("flight", "dive", beat(-1, 0deg), "cubic")
        .withShapeClip("flight", "open", beat(1, 13deg), "cubic")
        .withShapeClip("flight", "close", beat(-1, 13deg), "cubic")
        .loopClip("flight")
}
