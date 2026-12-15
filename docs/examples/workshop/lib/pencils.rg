use "finishes.rg"

fn pencil(length: Length, color: String, core: String, tail: String, grouped: Bool) -> Mesh {
    let tip = 1m * clamp(length / 1m, 0.048, 0.22)
    let radius = 0.0045m
    let end = cylinder(radius, 0.012m, 6).at(0m, 0.006m, 0m)
    let band = cylinder(radius, 0.002m, 6).at(0m, 0.013m, 0m)
    let body = cylinder(radius, tip - 0.035m, 6).at(0m, (tip - 0.007m) / 2, 0m)
    let wood = revolve([
        point2(0m, tip - 0.021m), point2(radius, tip - 0.021m),
        point2(0.0012m, tip - 0.005m), point2(0m, tip - 0.005m)
    ], 6)
    let lead = cone(0.0012m, 0.005m, 6).at(0m, tip - 0.0025m, 0m)
    let cap = enamel(end, tail)
    let ring = brass(band)
    let barrel = enamel(body, color)
    let cedar = wood.paint("#e6be87").material(0, 0.76)
    let tipColor = lead.paint(core).material(0.12, 0.42)
    if grouped { return merge([cap, ring, barrel, cedar, tipColor]).vertexColors() }
    return merge([
        cap.namedPart("tail"), ring.namedPart("band"), barrel.namedPart("body"),
        cedar.namedPart("cedar"), tipColor.namedPart("lead")
    ])
}

// The origin is in the flat end. The six facets continue through the
// painted tail, brass band and pared cedar. Set core for a colored lead.
pub asset CedarPencil(length: Length = 0.177m, color: String = "#eb8c18",
    core: String = "#292634", tail: String = "#27222c") -> Mesh {
    return pencil(length, color, core, tail, false)
}

fn pigment(index: Int, accent: String) -> String {
    if index % 5 == 0 { return accent }
    if index % 5 == 1 { return "#d53b29" }
    if index % 5 == 2 { return "#13756b" }
    if index % 5 == 3 { return "#243450" }
    return "#f7d79e"
}

// A field cuts sixteen flutes into a thrown profile. The foot, lip and
// inner wall remain round. The floor meets the pencils 7 mm up.
fn vessel(r: Length, h: Length, color: String, fine: Bool) -> Mesh {
    let profile = [
        point2(0m, 0m), point2(r - 0.009m, 0m),
        point2(r - 0.008m, 0.004m), point2(r - 0.004m, 0.005m),
        point2(r - 0.001m, 0.008m), point2(r, 0.013m),
        point2(r, h - 0.009m), point2(r, h - 0.004m),
        point2(r - 0.001m, h - 0.001m), point2(r - 0.003m, h),
        point2(r - 0.005m, h - 0.002m), point2(r - 0.006m, h - 0.004m),
        point2(r - 0.006m, 0.011m), point2(r - 0.010m, 0.007m), point2(0m, 0.007m)
    ]
    let x = fieldInput("x")
    let y = fieldInput("y")
    let z = fieldInput("z")
    let relief = z.atan2(x).scale(2.54647909, 0.25).wave()
        .multiply(x.hypot(z).smoothstep(r / 1m - 0.005, r / 1m))
        .multiply(y.smoothstep(0.007, 0.013))
        .multiply(y.smoothstep(h / 1m - 0.009, h / 1m - 0.004).oneMinus())
    let radial = relief.scale(-1m / r)
    let blank = revolve(profile, detail(fine, 128, 64))
        .warped(0.0018m, x.multiply(radial), fieldValue(0), z.multiply(radial)).smooth(61deg)
    let speck = noiseField(x.scale(680).add(z.scale(390)), y.scale(1400), 61)
    let glaze = y.scale(1m / h).add(speck.scale(0.15))
    let tint = colorField("#a4b0ae").mix(colorField("#ffffff"), glaze)
    return stoneware(blank.vertexColors(tint), color).namedPart("cup")
}

// Spread the pencils from separate seats on the flat floor. The lean
// follows the available space between each seat and the inner rim.
pub asset PencilCup(radius: Length = 0.044m, height: Length = 0.096m,
    count: Int = 8, seed: Int = 21, color: String = "#2854ba",
    accent: String = "#f6a30c", fine: Bool = true, grouped: Bool = false) -> Mesh {
    let r = 1m * clamp(radius / 1m, 0.037, 0.056)
    let h = 1m * clamp(height / 1m, 0.078, 0.12)
    let n = round(clamp(count, 0, 10))
    let cup = vessel(r, h, color, fine)
    if n == 0 { return cup }
    var sticks: List<Mesh> = []
    for i in range(n) {
        let seat = 0.018m + 0.003m * seeded(seed, i * 2)
        let rise = h - 0.011m
        let run = r - seat - 0.006m
        // A pencil's outer lower vertex sits on the floor. Its distance
        // from the axis is radius * cos(tilt). Meet the circular lip at
        // its narrowest point, on a vertex of the turned profile.
        var tilt = atan2((run - 0.0045m) / 1m, rise / 1m)
        for _ in range(3) {
            tilt = atan2((run - 0.0045m * cos(tilt)) / 1m, rise / 1m)
        }
        let turn = round((i / n + seeded(seed, 64)) * 64) * 360deg / 64
        let length = 0.144m + 0.046m * seeded(seed, i * 2 + 1)
        let tint = pigment(i, accent)
        let stick = pencil(length, tint, tint, "#27222c", grouped)
            .rotate(0deg, 0deg, -tilt).at(seat, 0.007m + 0.0045m * sin(tilt), 0m)
            .rotate(0deg, turn, 0deg)
        if grouped { sticks = sticks.append(stick) }
        else { sticks = sticks.append(stick.namespaceParts("pencil" + text(i + 1))) }
    }
    // Packing the tints on vertices lets eight pencils share four PBR finishes.
    if grouped { return merge([cup, merge(sticks).namedPart("pencils")]) }
    return merge([cup, merge(sticks)])
}
