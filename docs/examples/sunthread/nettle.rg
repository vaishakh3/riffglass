// The Nettle has a split aft deck and two vector jets. Negative Z is forward.
fn ivory(m: Mesh) -> Mesh {
    return m.paint("#e8e5da").material(0.13, 0.27, "#aab8d6", 0.017).clearcoat(0.86, 0.13)
}
fn hot(m: Mesh) -> Mesh {
    return m.paint("#fb2308").material(0.2, 0.28, "#ff2104", 0.098).clearcoat(0.9, 0.14)
}
fn charcoal(m: Mesh) -> Mesh {
    return m.paint("#172134").material(0.68, 0.29)
}
fn fuel(m: Mesh) -> Mesh {
    return m.paint("#73fff6").material(0.12, 0.18, "#00fffe", 3.4)
}
fn vane(side: Int) -> Mesh {
    let blade = extrude([
        point2(side * 0.21m, -1.13m), point2(side * 0.42m, -1.06m), point2(side * 1.86m, 0.54m),
        point2(side * 1.976m, 1.11m), point2(side * 1.68m, 1.03m), point2(side * 0.89m, 0.56m),
        point2(side * 0.46m, 0.85m), point2(side * 0.23m, 0.62m)
    ], 0.096m)
    let slash = extrude([
        point2(side * 0.67m, -0.77m), point2(side * 0.94m, -0.45m), point2(side * 1.54m, 0.87m),
        point2(side * 1.26m, 0.715m)
    ], 0.104m)
    // Wrap the coloured cap past the edge so its walls clear the blade at grazing angles.
    let tip = extrude([
        point2(side * 1.463m, 0.087m), point2(side * 1.871m, 0.531m), point2(side * 1.991m, 1.122m),
        point2(side * 1.675m, 1.041m)
    ], 0.107m)
    let fin = loft([
        section(0.26m, 0.024m, 0.04m, x = side * 1.63m, y = 0.04m),
        section(0.73m, 0.115m, 0.39m, x = side * 1.781m, y = 0.134m),
        section(1.16m, 0.102m, 0.54m, x = side * 1.862m, y = 0.175m),
        section(1.34m, 0.035m, 0.13m, x = side * 1.888m, y = 0.412m)
    ], 8)
    let bladePack = merge([
        ivory(blade), charcoal(blade.scale(1, 1, 0.7).at(0m, 0.084m, 0m)),
        hot(tip), hot(slash), fuel(box(0.018m, 0.53m, 0.111m).rotate(0deg, 0deg, side * 21deg).at(side * 1.77m, 0.79m, 0m))
    ]).rotate(90deg, 0deg, side * -3deg)
    let wing = merge([bladePack, ivory(fin.at(0m, -0.11m, 0m)), hot(fin.scale(1.003, 0.57, 0.93).at(0m, 0.008m, 0.091m))])
    return wing
}

fn vectorJet(side: Int) -> Mesh {
    let pod = loft([
        section(-0.71m, 0.04m, 0.08m, y = 0.08m),
        section(-0.16m, 0.35m, 0.269m, y = 0.051m, exponent = 3.4),
        section(0.545m, 0.497m, 0.398m, exponent = 3.3),
        section(1.18m, 0.395m, 0.308m, y = -0.006m, exponent = 3)
    ], 12, 2).smooth(52deg)
    let guard = torus(0.173m, 0.028m, 16, 6).rotate(90deg, 0deg, 0deg)
    return merge([
        ivory(pod), hot(pod.scale(1.024, 0.46, 0.93).at(0m, 0.012m, 0.083m)),
        charcoal(cylinder(0.178m, 0.25m, 16).smooth().rotate(90deg, 0deg, 0deg).at(0m, -0.008m, 1.237m)),
        charcoal(guard.at(0m, -0.008m, 1.29m)), fuel(guard.scale(0.762, 0.762, 0.54).at(0m, -0.008m, 1.37m)),
        fuel(cylinder(0.083m, 0.079m, 16).rotate(90deg, 0deg, 0deg).at(0m, -0.008m, 1.34m)),
        charcoal(roundedBox(0.166m, 0.05m, 0.57m, 0.021m, 1).at(0m, 0.185m, 0.53m)),
        fuel(box(0.031m, 0.015m, 0.436m).at(0m, 0.214m, 0.53m))
    ]).at(side * 0.869m, 0m, 0m)
}

pub asset Nettle() -> Mesh {
    let shell = loft([
        section(-2.06m, 0.038m, 0.06m, y = -0.07m),
        section(-1.75m, 0.282m, 0.221m, y = -0.035m),
        section(-0.78m, 0.786m, 0.49m, y = 0.004m, exponent = 3),
        section(0.143m, 1.096m, 0.556m, exponent = 3.4),
        section(0.969m, 0.765m, 0.327m, y = 0.06m, exponent = 3.5),
        section(1.247m, 0.406m, 0.18m, y = 0.124m)
    ], 16, 2).smooth(56deg)
    let canopy = loft([
        section(-1.31m, 0.037m, 0.061m, y = 0.124m),
        section(-0.81m, 0.475m, 0.311m, y = 0.22m),
        section(-0.149m, 0.706m, 0.559m, y = 0.295m),
        section(0.282m, 0.641m, 0.401m, y = 0.308m),
        section(0.897m, 0.113m, 0.196m, y = 0.239m)
    ], 16, 3).smooth(60deg)
    let prow = loft([
        section(-2.067m, 0.043m, 0.066m, y = -0.07m),
        section(-1.73m, 0.112m, 0.068m, y = 0.066m),
        section(-1.12m, 0.137m, 0.055m, y = 0.182m)
    ], 8, 2)
    return merge([
        ivory(shell).namedPart("body"), charcoal(shell.scale(1.013, 0.53, 0.99).at(0m, -0.112m, 0.016m)),
        hot(prow), hot(canopy.scale(1.13, 0.755, 1.08).at(0m, 0.017m, 0m)),
        canopy.paint("#08152a").material(0.76, 0.109).clearcoat(1, 0.103).namedPart("glass"),
        vane(-1), vane(1), vectorJet(-1), vectorJet(1),
        hot(box(0.162m, 0.072m, 0.62m).rotate(8deg, 0deg, 0deg).at(0m, 0.272m, 0.921m)),
        fuel(box(0.377m, 0.038m, 0.066m).at(0m, 0.138m, 1.242m))
    ])
}

fn thrust(side: Int) -> Mesh {
    let flame = loft([
        section(1.36m, 0.276m, 0.274m), section(1.55m, 0.196m, 0.195m),
        section(2.7m, 0.019m, 0.013m)
    ], 10)
    return merge([
        flame.paint("#69cfff").material(0, 1, "#00c9ff", 1.76).opacity(0.38),
        flame.scale(0.517, 0.517, 0.655).at(0m, 0m, 0.471m).paint("#ffffff").material(0, 1, "#7ffeff", 3.8)
    ]).at(side * 0.869m, -0.008m, 0m)
}
pub const exhaust = merge([thrust(-1), thrust(1)])
