use "finishes.rg"

// The sheet folds over the top two corners, with a 4 mm return.
fn housing(w: Length, d: Length, h: Length, n: Int, color: String) -> Mesh {
    let x = w / 2 - 0.009m
    let y = h - 0.009m
    var edge = [point2(-w / 2, 0.014m)]
    for i in range(n + 1) {
        let a = i * 90deg / n
        edge = edge.append(point2(-x - 0.009m * cos(a), y + 0.009m * sin(a)))
    }
    for i in range(n + 1) {
        let a = i * 90deg / n
        edge = edge.append(point2(x + 0.009m * sin(a), y + 0.009m * cos(a)))
    }
    edge = edge.append(point2(w / 2, 0.014m))
    edge = edge.append(point2(w / 2 - 0.004m, 0.014m))
    for i in range(n + 1) {
        let a = i * 90deg / n
        edge = edge.append(point2(x + 0.005m * cos(a), y + 0.005m * sin(a)))
    }
    for i in range(n + 1) {
        let a = i * 90deg / n
        edge = edge.append(point2(-x - 0.005m * sin(a), y + 0.005m * cos(a)))
    }
    edge = edge.append(point2(0.004m - w / 2, 0.014m))
    let bend = extrude(edge, d).smooth()
    let inner = w - 0.008m
    let base = box(inner, 0.004m, d).at(0m, 0.016m, 0m)
    let rear = box(inner, h - 0.022m, 0.004m).at(0m, h / 2 + 0.007m, 0.002m - d / 2)
    return enamel(merge([bend, base, rear]), color).namedPart("case")
}

fn feet(w: Length, d: Length, fine: Bool) -> Mesh {
    let button = revolve([
        point2(0m, 0m), point2(0.011m, 0m), point2(0.012m, 0.001m),
        point2(0.013m, 0.012m), point2(0.014m, 0.014m), point2(0m, 0.014m)
    ], detail(fine, 24, 10)).smooth()
    let supports = button.row(2, w - 0.076m).row(2, d - 0.076m, "z")
    return brass(supports).namedPart("feet")
}

// Both ends of the bowed pull terminate in a round escutcheon.
fn handle(fine: Bool) -> Mesh {
    let wire = curve3d([
        point3(-0.037m, 0m, 0.001m), point3(-0.037m, 0m, 0.012m),
        point3(-0.034m, 0m, 0.017m), point3(-0.028m, 0m, 0.019m),
        point3(0.028m, 0m, 0.019m), point3(0.034m, 0m, 0.017m),
        point3(0.037m, 0m, 0.012m), point3(0.037m, 0m, 0.001m)
    ]).tube(0.0028m, detail(fine, 12, 6), detail(fine, 3, 1)).smooth(64deg)
    let mount = cylinder(0.006m, 0.002m, detail(fine, 24, 10)).smooth()
        .rotate(90deg, 0deg, 0deg)
    return brass(merge([wire, mount.at(-0.037m, 0m, 0.001m), mount.at(0.037m, 0m, 0.001m)]))
        .namedPart("pull")
}

// A brass label holder, a cream card and one indexing bar per drawer.
fn label(index: Int, ink: String, fine: Bool) -> Mesh {
    let rim = roundedBox(0.055m, 0.019m, 0.002m, 0.0008m, detail(fine, 2, 1))
    let card = box(0.05m, 0.014m, 0.001m).paint("#f6e8ca")
    let marks = box(0.004m, 0.007m, 0.001m).row(index, 0.003m)
        .at((index - 1) * 0.0035m - 0.019m, 0m, 0.0025m)
    return merge([
        brass(rim).namedPart("rim").at(0m, 0m, 0.001m),
        card.namedPart("card").at(0m, 0m, 0.002m),
        marks.paint(ink).namedPart("marks")
    ])
}

// Local origin lies on the runners at the centre of a closed drawer.
// A 1.5 mm gap on each side keeps the box clear of the case.
fn drawer(w: Length, d: Length, index: Int, color: String, ink: String, fine: Bool) -> Mesh {
    let width = w - 0.011m
    let depth = d - 0.012m
    let bottom = box(width, 0.003m, depth).at(0m, 0.0015m, 0.002m)
    let side = box(0.003m, 0.031m, depth).at(0m, 0.0185m, 0.002m)
    let sideX = width / 2 - 0.0015m
    let back = box(width - 0.006m, 0.031m, 0.003m).at(0m, 0.0185m, 0.0095m - d / 2)
    let tray = merge([bottom, side.at(sideX, 0m, 0m), side.at(-sideX, 0m, 0m), back])
    let front = roundedBox(width, 0.041m, 0.005m, 0.002m, detail(fine, 2, 1))
        .at(0m, 0.022m, d / 2 - 0.0015m)
    let stock = box(width - 0.022m, 0.006m, depth - 0.02m).at(0m, 0.006m, 0.004m)
    return merge([
        enamel(tray, color).namedPart("tray"),
        enamel(front, color).namedPart("front"),
        stock.paint("#f2d7a6").namedPart("sheets"),
        handle(fine).at(0m, 0.022m, d / 2 + 0.001m),
        label(index, ink, fine).at(0.045m - width / 2, 0.022m, d / 2 + 0.001m)
    ])
}

// 1–5 trays. The top drawer slides out along +Z. Even at full travel
// one third of its depth stays on the runners.
pub asset FlatFile(width: Length = 0.348m, depth: Length = 0.248m,
    drawers: Int = 3, open: Float = 0.0, color: String = "#167372",
    ink: String = "#cf4824", fine: Bool = true) -> Mesh {
    let w = 1m * clamp(width / 1m, 0.25, 0.6)
    let d = 1m * clamp(depth / 1m, 0.15, 0.45)
    let count = round(clamp(drawers, 1, 5))
    let height = 0.022m + 0.046m * count
    var parts = [housing(w, d, height, detail(fine, 6, 3), color), feet(w, d, fine)]
    for i in range(count) {
        let assembly = drawer(w, d, i + 1, color, ink, fine).namespaceParts("drawer" + text(i + 1))
        var item = assembly
        if i == count - 1 {
            let travel = (d - 0.012m) * 2 / 3
            item = assembly.at(0m, 0m, travel * clamp(open, 0, 1))
                .withShape("slide", assembly.at(0m, 0m, travel))
        }
        if i > 0 {
            let rail = box(w - 0.008m, 0.002m, d - 0.01m)
                .at(0m, 0.017m + 0.046m * i, -0.001m)
            parts = parts.append(enamel(rail, color).namedPart("rail" + text(i)))
        }
        parts = parts.append(item.at(0m, 0.018m + 0.046m * i, 0m))
    }
    return merge(parts).withShapeClip("open", "slide", [shapeKey(0s, 0), shapeKey(600ms, 1)], "cubic")
}
