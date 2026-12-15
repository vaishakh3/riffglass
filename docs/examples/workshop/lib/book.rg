use "finishes.rg"

// A bound notebook lying flat, spine at -X. Both covers overhang the pages.
// Three nested arcs echo the lamp. The ribbon is cut with a V-shaped notch.
pub asset Sketchbook(width: Length = 0.156m, depth: Length = 0.214m,
    thickness: Length = 0.019m, color: String = "#d38114",
    print: String = "#faedcf", ribbon: String = "#d43823", fine: Bool = true) -> Mesh {
    let w = 1m * clamp(width / 1m, 0.098, 0.28)
    let d = 1m * clamp(depth / 1m, 0.14, 0.36)
    let h = 1m * clamp(thickness / 1m, 0.012, 0.04)
    let steps = detail(fine, 2, 1)
    let cover = roundedBox(w - 0.008m, 0.002m, d, 0.0009m, steps).at(0.004m, 0m, 0m)
    let spine = roundedBox(0.009m, h, d, 0.0015m, steps)
    let page = roundedBox(w - 0.013m, (h - 0.004m) / 3, d - 0.007m, 0.00055m, steps)
    let leaves = merge([
        page.at(0.0032m, 0.002m + (h - 0.004m) / 6, 0m),
        page.at(0.0028m, h / 2, 0m),
        page.at(0.0032m, h - 0.002m - (h - 0.004m) / 6, 0m)
    ])
    let marker = extrude([
        point2(-0.006m, 0m), point2(0.006m, 0m), point2(0.006m, -0.025m),
        point2(0m, -0.019m), point2(-0.006m, -0.025m)
    ], 0.001m).rotate(-90deg, 0deg, 0deg)
    var arcs: List<Mesh> = []
    for i in range(3) {
        let outer = w * (0.235 - i * 0.068)
        let inner = outer - w * 0.045
        let n = detail(fine, 36, 12)
        var path = [point2(-outer, -0.19 * w)]
        for j in range(n + 1) {
            let a = j * 180deg / n
            path = path.append(point2(-outer * cos(a), outer * sin(a)))
        }
        path = path.append(point2(outer, -0.19 * w))
        path = path.append(point2(inner, -0.19 * w))
        for j in range(n + 1) {
            let a = j * 180deg / n
            path = path.append(point2(inner * cos(a), inner * sin(a)))
        }
        path = path.append(point2(-inner, -0.19 * w))
        arcs = arcs.append(extrude(path, 0.001m).rotate(-90deg, 0deg, 0deg))
    }
    let motif = merge(arcs).scale(1, 0.23, 1)
    return merge([
        merge([cover.at(0m, 0.001m, 0m), cover.at(0m, h - 0.001m, 0m)])
            .paint(color).material(0, 0.68).namedPart("cloth"),
        spine.at(0.0045m - w / 2, h / 2, 0m).paint("#282432").namedPart("spine"),
        leaves.paint("#f4e4c3").namedPart("pages"),
        marker.at(w * 0.155, h / 2, d / 2 - 0.005m).paint(ribbon).namedPart("ribbon"),
        motif.at(0.004m, h, 0m).paint(print).material(0.26, 0.47).namedPart("stamp")
    ])
}
