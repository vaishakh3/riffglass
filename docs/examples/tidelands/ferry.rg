// A double-ended cabin launch. The keel is below y=0, the bow points to -Z.
// The paddle axle passes through (0, 0.39m, 0.48m). Keep this pivot for animation.
pub const hullColor: String = control("#ec481a", label = "Ferry paint",
    description = "Enamel for the hull, wheel guards, stack and paddle blades.")
fn brass(item: Mesh) -> Mesh {
    return item.paint("#ffbc5c").material(0.77, 0.28)
}

fn enamel(item: Mesh, tint: String) -> Mesh {
    return item.paint(tint).material(0.13, 0.36).clearcoat(0.48, 0.23)
}

fn lantern(item: Mesh) -> Mesh {
    return item.paint("#ffcc5d").material(0.03, 0.21, "#ffa832", 2.6)
}

fn timber(sides: Int, steps: Int) -> Mesh {
    return loft([
        section(-2.36m, 0.13m, 0.18m, y = 0.55m),
        section(-2.23m, 0.32m, 0.58m, y = 0.34m, exponent = 2.8),
        section(-1.81m, 1.26m, 0.78m, y = 0.2m, exponent = 3.1),
        section(-1.06m, 1.78m, 0.79m, y = 0.152m, exponent = 3.9),
        section(-0.1m, 1.9m, 0.79m, y = 0.14m, exponent = 4.6),
        section(1.19m, 1.8m, 0.78m, y = 0.154m, exponent = 4.2),
        section(1.83m, 1.54m, 0.72m, y = 0.177m, exponent = 3.8),
        section(2.06m, 1.17m, 0.61m, y = 0.205m, exponent = 3.4),
        section(2.09m, 1.11m, 0.58m, y = 0.216m, exponent = 3.2)
    ], sides, steps).smooth(58deg)
}

fn hull(sides: Int, steps: Int, color: String, trim: String) -> Mesh {
    let blank = timber(sides, steps)
    let keel = enamel(blank, "#132942").namedPart("keel")
    let rail = enamel(blank.scale(1.03, 0.25, 1.009).at(0m, 0.44m, 0m), trim)
    let belt = enamel(blank.scale(1.015, 0.14, 1.004).at(0m, 0.117m, 0m), trim)
    let freeboard = enamel(blank.scale(1.014, 0.515, 1.003).at(0m, 0.231m, 0m), color)
    let deck = blank.scale(0.932, 0.177, 0.953).at(0m, 0.503m, 0m).paint("#9e5130")
    return merge([keel, merge([belt, rail]).namedPart("beading"),
        freeboard.namedPart("hull"), deck.namedPart("deck")])
}

fn cabin(color: String, trim: String, detailed: Bool) -> Mesh {
    let skirt = roundedBox(1.51m, 0.411m, 2.14m, 0.138m, 1).at(0m, 0.747m, -0.13m)
    let belt = roundedBox(1.57m, 0.08m, 2.205m, 0.037m, 1).at(0m, 0.911m, -0.13m)
    let wash = fieldInput("y").smoothstep(-0.25, 0.222)
    let blue = colorField("#0b1b37").mix(colorField("#2e7c8a"), wash)
    let glass = roundedBox(1.422m, 0.65m, 2.083m, 0.126m, 2)
        .vertexColors(blue).material(0.34, 0.184, "#1b3751", 0.192).at(0m, 1.209m, -0.13m)
    let lintel = roundedBox(1.747m, 0.111m, 2.372m, 0.051m, 1).at(0m, 1.547m, -0.13m)
    let top = roundedBox(1.792m, 0.173m, 2.453m, 0.085m, 2).at(0m, 1.641m, -0.13m)
    var feet: List<Mesh> = []
    for sign in [-1, 1] {
        for edge in [-1, 1] {
            let stile = box(0.109m, 0.644m, 0.149m).at(sign * 0.665m, 1.209m, edge * 0.97m - 0.13m)
            let post = box(0.068m, 0.626m, 0.068m).at(sign * 0.237m, 1.209m, edge * 1.04m - 0.13m)
            let divider = box(0.073m, 0.626m, 0.078m).at(sign * 0.7m, 1.209m, edge * 0.325m - 0.13m)
            feet = feet.concat([stile, post, divider])
        }
        if detailed {
            feet = feet.append(box(0.064m, 0.048m, 2.08m).at(sign * 0.704m, 1.365m, -0.13m))
        }
    }
    return merge([enamel(skirt, color).namedPart("cabin"), glass.namedPart("windows"),
        enamel(merge(feet.concat([belt, top])), trim).namedPart("roof"),
        enamel(lintel, "#1b3346").namedPart("cornice")])
}

fn stack(color: String, sides: Int) -> Mesh {
    let foot = cylinder(0.219m, 0.14m, sides).at(0m, 0.064m, 0m)
    let body = cylinder(0.167m, 0.644m, sides).at(0m, 0.394m, 0m)
    let coal = cylinder(0.162m, 0.039m, sides).paint("#171934").at(0m, 0.726m, 0m)
    let band = cylinder(0.174m, 0.13m, sides).at(0m, 0.453m, 0m)
    let lip = revolve([point2(0.157m, 0.66m), point2(0.21m, 0.705m),
        point2(0.21m, 0.795m), point2(0.155m, 0.795m)], sides)
    let rim = cylinder(0.181m, 0.053m, sides).at(0m, 0.639m, 0m)
    return merge([brass(merge([foot, rim])), coal, enamel(body, color),
        band.paint("#fff8d2"), lip.paint("#162843").material(0.45, 0.4)])
        .rotate(8deg, 0deg, 0deg).at(0m, 1.682m, 0.418m)
}

fn lights(sides: Int) -> Mesh {
    let roof = cylinder(0.146m, 0.077m, sides).at(0m, 1.75m, -1.002m)
    let arch = torus(0.137m, 0.026m, sides, 6).rotate(90deg, 0deg, 0deg).at(0m, 1.897m, -1.002m)
    let beam = sphere(0.118m, sides).scale(1, 1.02, 1.02).at(0m, 1.897m, -1.002m)
    let rear = cylinder(0.108m, 0.209m, sides).at(0m, 1.854m, 0.909m)
    let cap = cylinder(0.13m, 0.051m, sides).at(0m, 1.981m, 0.909m)
    let base = cylinder(0.13m, 0.06m, sides).at(0m, 1.734m, 0.909m)
    return merge([brass(merge([roof, arch, cap, base])).namedPart("brass"),
        lantern(merge([beam, rear])).namedPart("lights")])
}

fn rescueRing(sides: Int) -> Mesh {
    let cork = torus(0.219m, 0.068m, sides, 8).smooth()
    let rope = torus(0.307m, 0.012m, sides, 6).smooth().paint("#e3b878")
    let ties = range(4).map(i => box(0.098m, 0.156m, 0.135m)
            .at(0m, 0.238m, 0m).rotate(0deg, 0deg, 45deg + 90deg * i))
    return merge([cork.rotate(90deg, 0deg, 0deg).paint("#ff3b19"),
        rope.rotate(90deg, 0deg, 0deg), merge(ties).paint("#fff6cf")])
        .at(0m, 0.885m, 0.989m)
}

fn railings() -> Mesh {
    let stern = curve3d([point3(-0.742m, 0.961m, 1.16m), point3(-0.608m, 0.961m, 1.7m),
        point3(-0.41m, 0.961m, 1.913m), point3(0.41m, 0.961m, 1.913m),
        point3(0.608m, 0.961m, 1.7m), point3(0.742m, 0.961m, 1.16m)]).tube(0.027m, 6, 3)
    let bow = curve3d([point3(-0.711m, 0.961m, -1.24m), point3(-0.517m, 0.961m, -1.704m),
        point3(0m, 0.961m, -2.086m), point3(0.517m, 0.961m, -1.704m),
        point3(0.711m, 0.961m, -1.24m)]).tube(0.027m, 6, 3)
    let upright = cylinder(0.028m, 0.418m, 7)
    var hardware = [bow, stern, upright.at(0m, 0.74m, -2.086m)]
    for edge in [-1, 1] {
        hardware = hardware.concat([upright.at(edge * 0.408m, 0.74m, 1.914m),
            upright.at(edge * 0.743m, 0.74m, 1.161m), upright.at(edge * 0.715m, 0.74m, -1.24m),
            upright.at(edge * 0.517m, 0.74m, -1.704m)])
    }
    return brass(merge(hardware))
}

pub asset Paddle(color: String = hullColor, detailed: Bool = true) -> Mesh {
    var sides = 12
    if detailed { sides = 24 }
    let vanes = range(8).map(i => box(0.311m, 0.208m, 0.045m)
            .at(0m, 0.409m, 0m).rotate(i * 45deg, 0deg, 0deg))
    let spindles = range(4).map(i => box(0.215m, 0.816m, 0.072m).rotate(i * 45deg, 0deg, 0deg))
    let bands = torus(0.396m, 0.039m, sides, 6).rotate(0deg, 0deg, 90deg)
    let cap = wheel(0.121m, 0.405m, sides)
    return merge([brass(merge([bands.at(-0.13m, 0m, 0m), bands.at(0.13m, 0m, 0m), cap])).namedPart("rim"),
        enamel(merge(vanes), color).namedPart("blades"), merge(spindles).paint("#3a2731").namedPart("spokes")])
}

pub asset Launch(color: String = hullColor, trim: String = "#fff1c3", detailed: Bool = true) -> Mesh {
    var sides = 12
    var steps = 1
    if detailed {
        sides = 24
        steps = 3
    }
    let sponson = box(0.484m, 0.099m, 1.332m).at(0.997m, 0.988m, 0.48m)
    let arch = extrude([
        point2(-0.65m, -0.22m), point2(-0.51m, -0.055m), point2(-0.228m, 0.045m),
        point2(0.228m, 0.045m), point2(0.51m, -0.055m), point2(0.65m, -0.22m),
        point2(0.65m, 0.012m), point2(0.215m, 0.139m), point2(-0.215m, 0.139m),
        point2(-0.65m, 0.012m)
    ], 0.426m).rotate(0deg, 90deg, 0deg).at(1.046m, 0.98m, 0.48m)
    let support = box(0.437m, 0.352m, 0.151m).paint("#812632")
    let port = merge([enamel(sponson, color), enamel(arch, trim),
        support.at(0.912m, 0.746m, -0.094m), support.at(0.912m, 0.746m, 1.027m)]).at(0m, 0m, -0.48m)
    let guards = merge([port, port.rotate(0deg, 180deg, 0deg)]).at(0m, 0m, 0.48m)
    let launch = merge([hull(sides, steps, color, trim), cabin(color, trim, detailed),
        stack(color, sides).namedPart("stack"), lights(sides), guards.namedPart("guards"),
        wheel(0.111m, 2.16m, sides).paint("#24233c").at(0m, 0.39m, 0.48m).namedPart("axle")])
    if !detailed { return launch }
    return merge([launch, rescueRing(sides).namedPart("ring"), railings().namedPart("rails")])
}

pub asset Ferry(color: String = hullColor, trim: String = "#fff1c3", detailed: Bool = true) -> Mesh {
    let paddle = Paddle(color, detailed)
    return merge([Launch(color, trim, detailed),
        paddle.at(1.066m, 0.39m, 0.48m).namespaceParts("starboard"),
        paddle.at(-1.066m, 0.39m, 0.48m).namespaceParts("port")])
}
