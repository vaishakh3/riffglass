use "brief.rg"
use "solstice.rg"

pub input inscription: Mesh = textMesh(perfume, 0.06m, 0.0015m, tracking = 0.025m, steps = 5)
input linen: Texture = relief(noise(256, 32, 173, "#ffffff", "#aaaaaa", 3, true), 1.32)

asset Plaque() -> Mesh {
    let plate = roundedBox(0.846m, 0.711m, 0.068m, 0.024m, 4)
        .paint("#edc987").material(0.95, 0.25).brushed(0.63).namedPart("label/rim")
    let paper = roundedBox(0.818m, 0.683m, 0.009m, 0.004m, 2)
        .paint("#fceecf").material(0, 0.71).withNormalMap(linen, 0.22, 4)
        .at(0m, 0m, 0.038m).namedPart("label/paper")
    let wordmark = name.fitSize(0.687m, "width").at(0m, 0.013m, 0.044m)
    let house = merge([wordmark, origin.fitSize(0.288m, "width").at(0m, -0.244m, 0.044m)])
        .paint("#182a24").namedPart("label/house")
    let title = inscription.fitSize(0.426m, "width").paint("#29180b")
        .at(0m, -0.108m, 0.044m).namedPart("label/perfume")
    let sun = Seal().at(0m, 0.191m, 0.044m).namedPart("label/seal")
    return merge([plate, paper, house, title, sun])
}

// A shared shoulder and neck keep the seal and original stopper in register.
record Contour(foot: Length, waist: Length, shoulder: Length)

fn outline() -> Contour {
    if profile == 2 { return Contour(1.46m, 1.2m, 0.998m) }
    if profile == 3 { return Contour(1.32m, 1.014m, 1.38m) }
    return Contour(1.24m, 1.24m, 1.24m)
}

fn course(at: Length, width: Length, depth: Length) -> Section {
    return section(at, width, depth, exponent = 6)
}

asset Finish(body: Mesh) -> Mesh {
    let base = body.paint(enamel).withNormalMap(linen, 0.035, 6)
    if pearl { return base.material(0.47, 0.23).iridescence(372, 1.36, 0.68) }
    return base.material(0.09, 0.21).clearcoat(0.98, 0.14)
}

asset Vessel(form: Contour) -> Mesh {
    let body = loft([
        course(0m, form.foot - 0.115m, 0.66m),
        course(0.026m, form.foot - 0.036m, 0.719m),
        course(0.075m, form.foot, 0.74m),
        course(0.16m, form.foot, 0.74m),
        course(0.7m, form.waist, 0.74m),
        course(1.20m, form.shoulder, 0.74m),
        course(1.27m, form.shoulder, 0.728m),
        course(1.35m, form.shoulder - 0.066m, 0.692m),
        course(1.40m, form.shoulder - 0.26m, 0.611m),
        course(1.42m, 0.435m, 0.441m)
    ], 64, 3).rotate(-90deg, 0deg, 0deg).smooth(56deg)
    return Finish(body).namedPart("vessel")
}

asset Trim(form: Contour) -> Mesh {
    let ring = loft([
        course(0.071m, form.foot, 0.74m),
        course(0.075m, form.foot + 0.006m, 0.746m),
        course(0.088m, form.foot + 0.006m, 0.746m),
        course(0.092m, form.foot, 0.74m)
    ], 64).rotate(-90deg, 0deg, 0deg).smooth()
    return merge([ring, ring.at(0m, 0.039m, 0m)]).paint("#edbf7b").material(0.95, 0.23)
        .namedPart("foot")
}

asset Bottle() -> Mesh {
    let form = outline()
    return merge([Vessel(form), Trim(form), Plaque().at(0m, 0.734m, 0.351m),
        Cap().at(0m, 1.4195m, 0m).namedPart("stopper")])
}

pub const Flacon = Bottle()
