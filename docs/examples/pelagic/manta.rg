// Pelagic. The ray spans 5.8 metres. Its mouth faces -Z.
// The long axis of the loft goes from one wingtip to the other.
// On the main sheet of the atlas, u wraps around the chord. v crosses the wings.
fn markings() -> Surface {
    let s = fieldInput("u")
    let t = fieldInput("v")
    let u = s.scale(1.020408, -0.010204)
    let v = t.scale(1.282051, -0.012821)
    let shoulder = v.scale(2, -1).abs()
    let ridge = noiseField(u.scale(36), v.scale(62), 84)
    let grains = noiseField(u.scale(156), v.scale(270), 23)
    let back = colorField("#061426").mix(colorField("#26617a"), ridge.scale(0.37))
    let belly = colorField("#fff6d9").mix(colorField("#b5dedd"), grains.scale(0.68))
    let edge = u.scale(1, -0.51).abs().add(ridge.scale(0.023))
    let upper = edge.smoothstep(0.255, 0.285).oneMinus()
    let tips = shoulder.smoothstep(0.58, 1)
    let pattern = u.scale(1, -0.5).multiply(shoulder.scale(-0.83, 1))
    let islands = noiseField(pattern.scale(26), v.scale(21), 195)
    let flecks = noiseField(pattern.scale(147), v.scale(115), 457)
    let points = flecks.add(islands.scale(0.21)).smoothstep(0.93, 1.06)
    let curve = shoulder.smoothstep(0.05, 0.54)
    let band = u.subtract(curve.scale(0.33, 0.29)).abs()
        .add(ridge.scale(0.022)).add(curve.scale(0.062))
    let stripes = band.smoothstep(0.069, 0.084).oneMinus().multiply(shoulder.smoothstep(0.077, 0.125))
    let blue = back.mix(colorField("#78b3b7"), grains.scale(0.11).multiply(tips))
    let border = band.smoothstep(0.067, 0.113).oneMinus().multiply(shoulder.smoothstep(0.087, 0.125))
    let dorsal = blue.mix(colorField("#438b9d"), border.scale(0.71))
        .mix(belly, points.scale(0.86).max(stripes.multiply(islands.scale(0.26, 0.67))))
    // Five paired gill openings sit behind the mouth on the pale underside.
    let row = u.scale(59, -0.98).add(shoulder.scale(2.8))
    let slits = row.fract().scale(1, -0.5).abs().smoothstep(0.055, 0.245).oneMinus()
    let gills = row.smoothstep(0, 0.33).multiply(row.smoothstep(4.6, 5).oneMinus())
        .multiply(shoulder.smoothstep(0.046, 0.061))
        .multiply(shoulder.smoothstep(0.145, 0.16).oneMinus()).multiply(slits)
    let underside = belly.mix(back, tips.scale(0.69).max(points).max(gills.scale(0.94)))
    let disk = underside.mix(dorsal, upper)
    // Swatches below the wing pattern let fins and eyes share the same material.
    let swatches = belly.mix(colorField("#030710"), s.smoothstep(0.18, 0.2))
        .mix(colorField("#153248"), s.smoothstep(0.38, 0.4))
        .mix(colorField("#ffae4c"), s.smoothstep(0.58, 0.6))
        .mix(colorField("#45727a"), s.smoothstep(0.78, 0.8))
    return surface(disk.mix(swatches, t.smoothstep(0.797, 0.802)))
}

input mantaPaint: Texture = bakeSurface(markings(), 512)

fn dye(piece: Mesh, swatch: Int) -> Mesh {
    return piece.uvRegion(0.035 + swatch * 0.2, 0.85, 0.115, 0.1)
}

fn disc(sides: Int, steps: Int) -> Mesh {
    return loft([
        section(-2.9m, 0.023m, 0.009m, -0.89m, 0.135m),
        section(-2.81m, 0.17m, 0.018m, -0.805m, 0.105m),
        section(-2.55m, 0.43m, 0.041m, -0.637m, 0.045m),
        section(-2.18m, 0.81m, 0.074m, -0.41m, -0.018m),
        section(-1.72m, 1.12m, 0.106m, -0.16m, -0.056m),
        section(-1.24m, 1.405m, 0.151m, 0.052m, -0.032m),
        section(-0.91m, 1.615m, 0.19m, 0.15m, 0.005m),
        section(-0.64m, 1.84m, 0.255m, 0.163m, 0.029m),
        section(-0.42m, 2.1m, 0.35m, 0.179m, 0.036m),
        section(-0.26m, 2.31m, 0.455m, 0.148m, 0.041m),
        section(0m, 2.44m, 0.49m, 0.105m, 0.052m),
        section(0.26m, 2.31m, 0.455m, 0.148m, 0.041m),
        section(0.42m, 2.1m, 0.35m, 0.179m, 0.036m),
        section(0.64m, 1.84m, 0.255m, 0.163m, 0.029m),
        section(0.91m, 1.615m, 0.19m, 0.15m, 0.005m),
        section(1.24m, 1.405m, 0.151m, 0.052m, -0.032m),
        section(1.72m, 1.12m, 0.106m, -0.16m, -0.056m),
        section(2.18m, 0.81m, 0.074m, -0.41m, -0.018m),
        section(2.55m, 0.43m, 0.041m, -0.637m, 0.045m),
        section(2.81m, 0.17m, 0.018m, -0.805m, 0.105m),
        section(2.9m, 0.023m, 0.009m, -0.89m, 0.135m)
    ], sides, steps).smooth(80deg).rotate(0deg, 90deg, 0deg)
        .uvRegion(0.01, 0.01, 0.98, 0.78)
}

// The open feeding lobes curl down and forward on either side of the mouth.
fn lobe(side: Float, sides: Int, steps: Int) -> Mesh {
    let outer = loft([
        section(-1.87m, 0.034m, 0.018m, side * 0.21m, -0.038m),
        section(-1.81m, 0.116m, 0.055m, side * 0.257m, -0.054m),
        section(-1.66m, 0.137m, 0.124m, side * 0.309m, -0.087m),
        section(-1.53m, 0.114m, 0.213m, side * 0.333m, -0.066m),
        section(-1.32m, 0.156m, 0.279m, side * 0.352m, -0.02m),
        section(-1.14m, 0.25m, 0.252m, side * 0.312m, 0.024m),
        section(-0.9m, 0.218m, 0.131m, side * 0.283m, 0.037m)
    ], sides, steps).smooth(71deg)
    let inner = loft([
        section(-1.848m, 0.031m, 0.008m, side * 0.208m, -0.044m),
        section(-1.76m, 0.063m, 0.033m, side * 0.237m, -0.069m),
        section(-1.61m, 0.074m, 0.082m, side * 0.281m, -0.102m),
        section(-1.45m, 0.099m, 0.141m, side * 0.294m, -0.083m),
        section(-1.31m, 0.128m, 0.169m, side * 0.31m, -0.064m),
        section(-1.15m, 0.14m, 0.118m, side * 0.287m, -0.047m)
    ], sides, steps).smooth(77deg)
    let socket = sphere(0.105m, sides).smooth().scale(1, 0.84, 1.7)
        .at(side * 0.408m, 0.032m, -1.114m)
    let iris = sphere(0.045m, sides).smooth()
        .at(side * 0.491m, 0.049m, -1.166m)
    let pupil = sphere(0.031m, sides).smooth().scale(0.92, 0.79, 1.1)
        .at(side * 0.513m, 0.052m, -1.183m)
    return merge([dye(outer, 2), dye(inner, 0), dye(socket, 2), dye(iris, 3), dye(pupil, 1)])
}

fn spine(sides: Int, steps: Int) -> Mesh {
    let tail = loft([
        section(0.7m, 0.26m, 0.164m, y = 0.072m),
        section(1.055m, 0.174m, 0.13m, y = 0.057m),
        section(1.39m, 0.079m, 0.068m, y = 0.014m),
        section(1.86m, 0.047m, 0.041m, y = -0.039m),
        section(2.51m, 0.031m, 0.029m, y = -0.064m),
        section(3.03m, 0.014m, 0.014m, y = -0.041m),
        section(3.48m, 0.004m, 0.004m, y = 0.034m)
    ], sides, steps).smooth(72deg)
    let dorsal = loft([
        section(0.09m, 0.12m, 0.53m, y = -0.842m),
        section(0.18m, 0.092m, 0.423m, y = -0.913m),
        section(0.31m, 0.046m, 0.21m, y = -0.974m),
        section(0.405m, 0.009m, 0.022m, y = -1.124m)
    ], sides, steps).rotate(-90deg, 0deg, 0deg).smooth(81deg)
    return merge([dye(tail, 2), dye(dorsal, 2)])
}

fn head(sides: Int, steps: Int) -> Mesh {
    let face = sphere(0.31m, sides * 2).smooth().scale(1.32, 0.55, 1.1)
        .at(0m, 0.013m, -1.071m)
    let throat = sphere(0.3m, sides * 2).smooth().scale(1.15, 0.325, 0.41)
        .at(0m, -0.021m, -1.338m)
    let lip = sphere(0.31m, sides * 2).smooth().scale(1.09, 0.131, 0.56)
        .at(0m, -0.115m, -1.284m)
    return merge([dye(face, 2), dye(throat, 1), dye(lip, 0),
        lobe(-1, sides, steps), lobe(1, sides, steps)])
}


const fins = skeleton([
    joint("body", point3(0m, 0m, -0.14m)),
    joint("mouth", point3(0m, 0m, -1.25m), "body"),
    joint("lobe", point3(0m, -0.09m, -1.85m), "mouth"),
    joint("port", point3(-0.58m, 0m, -0.08m), "body"),
    joint("port-mid", point3(-1.17m, 0m, -0.03m), "port"),
    joint("port-outer", point3(-1.81m, -0.04m, 0.16m), "port-mid"),
    joint("port-tip", point3(-2.4m, 0m, 0.55m), "port-outer"),
    joint("port-end", point3(-2.93m, 0.135m, 0.89m), "port-tip"),
    joint("starboard", point3(0.58m, 0m, -0.08m), "body"),
    joint("starboard-mid", point3(1.17m, 0m, -0.03m), "starboard"),
    joint("starboard-outer", point3(1.81m, -0.04m, 0.16m), "starboard-mid"),
    joint("starboard-tip", point3(2.4m, 0m, 0.55m), "starboard-outer"),
    joint("starboard-end", point3(2.93m, 0.135m, 0.89m), "starboard-tip"),
    joint("rudder", point3(0m, 0.06m, 0.97m), "body"),
    joint("tail", point3(0m, 0m, 1.71m), "rudder"),
    joint("whip", point3(0m, -0.065m, 2.51m), "tail"),
    joint("end", point3(0m, 0.04m, 3.48m), "whip")
])

// The turn propagates outwards. Each successive section reverses later.
// A slight pitch and flex of the tail counter the stroke of the wings.
fn swim(period: Time, effort: Float) -> JointMotion {
    var keys: List<JointKey> = []
    for i in range(25) {
        let at = period * i / 24
        let theta = 15deg * i
        let inner = 6deg + 16deg * sin(theta) * effort
        let mid = 2deg + 19deg * sin(theta - 42deg) * effort
        let outer = 24deg * sin(theta - 95deg) * effort
        let tip = 18deg * sin(theta - 161deg) * effort
        keys = keys.concat([
            jointKey(at, "body", pitch = 2.4deg * sin(theta - 51deg) * effort),
            jointKey(at, "mouth", pitch = 6deg * sin(theta + 32deg) * effort),
            jointKey(at, "port", roll = -inner),
            jointKey(at, "port-mid", roll = -mid),
            jointKey(at, "port-outer", roll = -outer),
            jointKey(at, "port-tip", roll = -tip),
            jointKey(at, "starboard", roll = inner),
            jointKey(at, "starboard-mid", roll = mid),
            jointKey(at, "starboard-outer", roll = outer),
            jointKey(at, "starboard-tip", roll = tip),
            jointKey(at, "rudder", pitch = 5deg * cos(theta - 35deg)),
            jointKey(at, "tail", pitch = 6deg * cos(theta - 104deg)),
            jointKey(at, "whip", pitch = 8deg * cos(theta - 183deg))
        ])
    }
    return jointMotion(period, keys)
}

// The chord at any one span bends as a unit, including its trailing edge.
// Overlapping falloffs carry each bend into the next section smoothly.
fn spanWeights() -> List<Influence> {
    let x = fieldInput("x")
    let z = fieldInput("z")
    let left = x.scale(-1)
    let first = x.abs().smoothstep(0.21, 0.95)
    let second = x.abs().smoothstep(0.7, 1.64)
    let third = x.abs().smoothstep(1.34, 2.28)
    let last = x.abs().smoothstep(1.97, 2.83)
    let r = x.smoothstep(-0.1, 0.1)
    let l = left.smoothstep(-0.1, 0.1)
    let core = first.oneMinus()
    let front = z.smoothstep(-1.51, -1.01)
    let rear = z.smoothstep(0.54, 1.4)
    let tail = z.smoothstep(1.25, 2.17)
    let whip = z.smoothstep(2.05, 2.97)
    return [
        influence("body", core.multiply(front).multiply(rear.oneMinus())),
        influence("mouth", core.multiply(front.oneMinus())),
        influence("port", first.subtract(second).multiply(l)),
        influence("port-mid", second.subtract(third).multiply(l)),
        influence("port-outer", third.subtract(last).multiply(l)),
        influence("port-tip", last.multiply(l)),
        influence("starboard", first.subtract(second).multiply(r)),
        influence("starboard-mid", second.subtract(third).multiply(r)),
        influence("starboard-outer", third.subtract(last).multiply(r)),
        influence("starboard-tip", last.multiply(r)),
        influence("rudder", core.multiply(rear.subtract(tail))),
        influence("tail", core.multiply(tail.subtract(whip))),
        influence("whip", core.multiply(whip))
    ]
}

pub asset ReefManta(detail: Int = 16, steps: Int = 3) -> Mesh {
    let body = merge([disc(2 * detail, steps), head(detail, steps), spine(detail, steps)])
    return body.withTexture(mantaPaint).smoothTextures(1, "linear").material(0, 0.54)
        .skinned(fins).withWeights(spanWeights())
        .withClip("cruise", swim(2400ms, 1))
        .withClip("glide", swim(4800ms, 0.17))
}
