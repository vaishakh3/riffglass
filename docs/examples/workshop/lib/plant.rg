fn jadeDetail(fine: Bool, close: Int, far: Int) -> Int {
    if fine { return close }
    return far
}

// Local +Z follows the vein from soil to tip. Paint the leaf before
// cupping it so the vein follows each turn, even on the back.
fn jadeLeaf(fine: Bool, length: Float, girth: Float, turn: Float, tone: Float, curl: Float) -> Mesh {
    let blade = loft([
        section(0m, 0.007m, 0.005m),
        section(0.022m, 0.019m, 0.01m, y = 0.009m * curl),
        section(0.052m, 0.046m, 0.015m, y = 0.018m * curl),
        section(0.091m, 0.068m, 0.017m, y = 0.0195m * curl),
        section(0.122m, 0.062m, 0.013m, y = 0.012m * curl),
        section(0.142m, 0.033m, 0.007m, y = 0.004m * curl),
        section(0.15m, 0.002m, 0.0015m, y = 0.003m * curl)
    ], jadeDetail(fine, 12, 8), jadeDetail(fine, 2, 1))
    let x = fieldInput("x")
    let along = fieldInput("z").scale(1 / 0.15)
    let bend = along.power(2).scale(0.015 * turn)
    let bowl = x.abs().power(2).scale(8.9).add(x.multiply(along).scale(0.54 * turn))
    let jade = colorField("#006558").mix(colorField("#7cbd44"), fieldValue(tone))
    let luster = along.smoothstep(0.08, 0.96)
    let arc = fieldInput("u").scale(2, 0.25).wave()
    let edge = arc.oneMinus().power(12)
    let vein = arc.power(12)
    let flesh = colorField("#063638").mix(jade, along.smoothstep(0, 0.54))
    let sheen = flesh.mix(colorField("#86e78a"), edge.scale(0.28).add(vein.scale(0.53)).multiply(luster))
    let tip = sheen.mix(colorField("#ec4417"), along.smoothstep(0.914, 1))
    return blade.vertexColors(tip).warped(1m, bend, bowl, fieldValue(0))
        .scale(girth, 1, length).smooth(67deg)
}

// Pitch controls the initial lift. Young upright blades curl less.
fn jadeFan(fine: Bool, yaw: Angle, pitch: Angle, length: Float, girth: Float, turn: Float, tone: Float, root: Length) -> Mesh {
    let curl = clamp((84 - pitch / 1deg) / 52, 0.1, 0.86)
    return jadeLeaf(fine, length, girth, turn, tone, curl).rotate(-pitch, 0deg, 0deg)
        .at(0m, 0.09m, root).rotate(0deg, yaw, 0deg)
}

fn jadeVessel(fine: Bool, pot: String) -> Mesh {
    // One turned profile includes a flat foot, lip and glazed inner wall.
    let n = jadeDetail(fine, 32, 16)
    let shell = revolve([
        point2(0m, 0.004m), point2(0.031m, 0.004m), point2(0.032m, 0m), point2(0.039m, 0m),
        point2(0.0395m, 0.005m), point2(0.044m, 0.007m), point2(0.052m, 0.013m),
        point2(0.058m, 0.023m), point2(0.0602m, 0.034m), point2(0.06065m, 0.05m),
        point2(0.06015m, 0.062m), point2(0.059m, 0.075m),
        point2(0.0577m, 0.087m), point2(0.06m, 0.096m), point2(0.059m, 0.099m),
        point2(0.056m, 0.1m), point2(0.053m, 0.098m), point2(0.052m, 0.092m),
        point2(0.047m, 0.018m), point2(0m, 0.018m)
    ], n).smooth(54deg)
    let y = fieldInput("y")
    let x = fieldInput("x")
    let z = fieldInput("z")
    let cobalt = colorField("#132151").mix(colorField("#1a428d"), y.smoothstep(0.011, 0.076))
    let mottled = noiseField(x.scale(64), z.scale(76).add(y.scale(12)), 11)
    let body = cobalt.mix(colorField("#5873dc"), mottled.scale(0.4).multiply(y.smoothstep(0.006, 0.077)))
    let rim = body.mix(colorField("#e59254"), y.smoothstep(0.096, 0.099))
    let glaze = colorField("#d77942").mix(rim, y.smoothstep(0.005, 0.007))
    // A custom glaze wraps the whole pot. Use a neutral tint under the
    // requested color to keep the subtle variation in the ceramic.
    var ceramic = shell.vertexColors(glaze)
    if pot != "" {
        let wash = colorField("#ececec").mix(colorField("#ffffff"), mottled)
        ceramic = shell.vertexColors(wash).paint(pot)
    }
    let stripe = revolve([point2(0.058m, 0.067m), point2(0.0604m, 0.067m),
        point2(0.0599m, 0.073m), point2(0.058m, 0.073m)], n)
    let pin = revolve([point2(0.0575m, 0.078m), point2(0.0594m, 0.078m),
        point2(0.0592m, 0.0805m), point2(0.0575m, 0.0805m)], n)
    let soil = revolve([point2(0m, 0.018m), point2(0.04725m, 0.018m), point2(0.05225m, 0.091m),
        point2(0.041m, 0.092m), point2(0.032m, 0.093m), point2(0.018m, 0.095m), point2(0m, 0.096m)], n)
    let humus = noiseField(x.scale(328), z.scale(328), 31)
    let grit = colorField("#24120d").mix(colorField("#735444"), humus.power(2.7))
    let clods = humus.multiply(y.smoothstep(0.091, 0.092))
    let brush = x.scale(9).add(z.scale(13)).wave().scale(0.0022, -0.0011)
    return merge([
        ceramic.material(0, 0.29).clearcoat(0.46, 0.17).namedPart("pot"),
        merge([stripe, pin]).warped(1m, fieldValue(0), brush, fieldValue(0))
            .smooth().paint("#ffefc9").material(0, 0.33).namedPart("rings"),
        soil.vertexColors(grit).warped(0.0014m, fieldValue(0), clods, fieldValue(0))
            .material(0, 0.94).namedPart("soil")
    ])
}

// Twelve staggered leaves share three editable tiers at both resolutions.
pub asset DeskPlant(fine: Bool = true, pot: String = "") -> Mesh {
    let apron = merge([
        jadeFan(fine, -21deg, 24deg, 0.781, 0.993, -0.52, 0.07, 0.022m),
        jadeFan(fine, 48deg, 32deg, 0.832, 1.018, 0.69, 0.022, 0.022m),
        jadeFan(fine, 122deg, 24deg, 0.791, 0.996, -0.49, 0.14, 0.022m),
        jadeFan(fine, 195deg, 28deg, 0.806, 1, 0.68, 0.22, 0.022m),
        jadeFan(fine, 268deg, 30deg, 0.78, 0.97, 0.5, 0.1, 0.022m)
    ])
    let crown = merge([
        jadeFan(fine, 17deg, 51deg, 0.934, 0.9, 0.54, 0.32, 0.014m),
        jadeFan(fine, 99deg, 54deg, 1.007, 0.946, -0.78, 0.18, 0.014m),
        jadeFan(fine, 169deg, 50deg, 0.946, 0.885, 0.37, 0.37, 0.014m),
        jadeFan(fine, 244deg, 53deg, 0.985, 0.905, -0.77, 0.48, 0.014m)
    ])
    let heart = merge([
        jadeFan(fine, 309deg, 72deg, 1.081, 0.794, -0.7, 0.61, 0.009m),
        jadeFan(fine, 63deg, 75deg, 1.078, 0.695, -0.53, 0.57, 0.009m),
        jadeFan(fine, 180deg, 86deg, 1.195, 0.64, -0.43, 0.78, 0.007m)
    ])
    let leaves = merge([apron.namedPart("rosette"), crown.namedPart("crown"), heart.namedPart("bud")])
    return merge([jadeVessel(fine, pot), leaves.material(0, 0.33).clearcoat(0.27, 0.23)])
}
