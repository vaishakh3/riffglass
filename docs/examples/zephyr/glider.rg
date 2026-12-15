// Folded airmail. Measure back from the point in millimeters, then
// specify span as a fraction of that distance along each radial crease.
fn dartPoint(back: Float, edge: Float) -> Point2 {
    return point2(0.06m - 0.001m * back, 0.001m * back * edge)
}

fn dartInk(back: Float, span: Float) -> Point2 {
    return point2(0.06m - 0.001m * back, 0.001m * span)
}

// Form one sloping leaf. A colored strip is a section of the paper,
// with the ink on both faces. The center of each crease stays fixed.
fn dartLeaf(profile: List<Point2>, side: Int, rise: Float, along: Float, thickness: Float = 0.25) -> Mesh {
    let sheet = extrude(profile, 0.001m).scale(1, 1, thickness).rotate(side * 90deg, 0deg, 0deg)
    let lift = fieldInput("z").abs().scale(rise).add(fieldInput("x").scale(-along, 0.06 * along))
    return sheet.warped(1m, fieldValue(0), lift, fieldValue(0))
}

// Offset by half a leaf so the inner edges of the V meet at z = 0.
fn dartKeel(profile: List<Point2>, side: Int, thickness: Float = 0.2) -> Mesh {
    let leaf = extrude(profile, 0.001m).scale(1, 1, thickness)
    let fold = fieldInput("x").scale(-0.038, 0.06 * 0.038 + 0.0001).add(fieldInput("y").scale(0.038 / 0.155))
    return leaf.warped(1m, fieldValue(0), fieldValue(0), fold.scale(side))
}

fn dartPanel(profile: List<Point2>, side: Int, thickness: Float = 0.25) -> Mesh {
    return dartLeaf(profile, side, 0.11, 0.03257, thickness)
}

fn dartEdge(a: Float, b: Float, side: Int) -> Mesh {
    return dartLeaf([dartPoint(0, 0), dartPoint(100 + (a - 0.3) / 0.092 * 8, a),
        dartPoint(100 + (b - 0.3) / 0.092 * 8, b)], side, -0.0875, 0.09182)
}

pub asset Glider(fine: Bool = true) -> Mesh {
    let tip = dartPoint(0, 0)
    var white: List<Mesh> = []
    var cream: List<Mesh> = []
    var edges: List<Mesh> = []
    var keel: List<Mesh> = []
    var red: List<Mesh> = []
    var blue: List<Mesh> = []
    for side in [-1, 1] {
        let valley = dartPoint(94, 0.038)
        let shoulder = dartPoint(88, 0.113)
        let elbow = dartPoint(100, 0.3)
        white = white.append(dartPanel([tip, shoulder, elbow], side))
        cream = cream.append(dartLeaf([tip, valley, shoulder], side, 0.6, -0.0228))
        keel = keel.append(dartKeel([tip, dartPoint(94, 0), dartPoint(99, -0.124)], side))
        red = red.append(dartKeel([tip, dartPoint(99, -0.124), dartPoint(101, -0.155)], side))
        edges = edges.concat([dartEdge(0.3, 0.307, side), dartEdge(0.362, 0.375, side)])
        red = red.append(dartEdge(0.307, 0.362, side))
        blue = blue.append(dartEdge(0.375, 0.392, side))
        if fine {
            blue = blue.append(dartKeel([dartInk(91, -2.1), dartInk(89.6, -6.5),
                dartInk(64.2, -5.2)], side, 0.48))
            let star = [dartInk(52, 14.4), dartInk(68.1, 15.55), dartInk(70, 19.5),
                dartInk(71.9, 15.55), dartInk(78.6, 14.4), dartInk(71.9, 13.25),
                dartInk(70, 9.3), dartInk(68.1, 13.25)]
            blue = blue.append(dartPanel(star, side, 0.49))
            for i in range(5) {
                let u = i * 3.5
                let b = 88 + (1 + u) * 12 / 20.056
                let mark = dartPanel([
                    dartInk(b - 0.35, 10.944 + u), dartInk(b + 0.78, 12.824 + u),
                    dartInk(b - 2.2, 13.024 + u), dartInk(b - 3.33, 11.144 + u)
                ], side, 0.46)
                if i % 2 == 0 { red = red.append(mark) }
                else { blue = blue.append(mark) }
            }
        }
    }
    let height = fieldInput("y").scale(165, 0.21)
    let shade = colorField("#ac8c69").mix(colorField("#fff0d4"), height.smoothstep(0.1, 0.96))
    return merge([
        merge(white).paint("#ffefc8").namedPart("wings"),
        merge(edges).paint("#ffedc2").namedPart("edge"),
        merge(cream).vertexColors(shade).namedPart("folds"),
        merge(keel).paint("#efd9af").namedPart("keel"),
        merge(red).paint("#e72112").namedPart("stripe"),
        merge(blue).paint("#162747").namedPart("ink")
    ]).material(0, 0.77)
}
