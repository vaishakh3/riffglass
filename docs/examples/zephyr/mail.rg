use "lib/finishes.rg"

// Millimetres on the print bed. Each stroke is a single face.
// Positive Z points towards the reader on all four models.
const navy = "#183558"
const brick = "#cc3824"
const paper = "#fff0cf"
const teal = "#107678"
const ochre = "#efac38"

fn mm(x: Float, y: Float) -> Point2 {
    return point2(0.001m * x, 0.001m * y)
}

fn rule(w: Float, h: Float, x: Float, y: Float, z: Float, skew: Float = 0) -> Mesh {
    var strip = sheet(0.001m, 0.001m, 1, 1).rotate(90deg, 0deg, 0deg).scale(w, h, 1)
    if skew != 0 {
        strip = strip.warped(1m, fieldInput("y").scale(skew / h), fieldValue(0), fieldValue(0))
    }
    return strip.at(x * 0.001m, y * 0.001m, z * 0.001m)
}

fn medallion(r: Float, n: Int, x: Float, y: Float, z: Float, hole: Float = 0) -> Mesh {
    return disk(r * 0.001m, n, hole * 0.001m).rotate(90deg, 0deg, 0deg)
        .at(x * 0.001m, y * 0.001m, z * 0.001m)
}

fn peak(w: Float, h: Float, x: Float, y: Float, z: Float) -> Mesh {
    return disk(0.001m, 3).rotate(90deg, 0deg, 90deg).scale(w / 1.732050808, h / 1.5, 1)
        .at(x * 0.001m, (y + h / 3) * 0.001m, z * 0.001m)
}

// A compass rose repeats on the wings and the scale.
fn wings(fine: Bool, field: String = brick, feather: String = navy) -> Mesh {
    var bars: List<Mesh> = []
    for side in [-1, 1] {
        for i in range(3) {
            let w = 15 - 3 * i
            let x = (8 + w / 2) * side
            bars = bars.append(rule(w, 2.7, x, 4 - 4 * i, 0, 2.2 * side))
        }
    }
    let rose = extrude([mm(-5, 0), mm(-1.35, 1.35), mm(0, 6), mm(1.35, 1.35),
        mm(5, 0), mm(1.35, -1.35), mm(0, -6), mm(-1.35, -1.35)], 0.001m)
    return merge([merge(bars).paint(feather),
        medallion(7.5, detail(fine, 18, 10), 0, 0, 0).paint(field),
        rose.scale(1, 1, 0.05).at(0m, 0m, 0.00009m).paint(paper)])
}

// Nest the bars in pairs, so the red and blue pitches agree at all four corners.
fn border(count: Int) -> Mesh {
    let bar = rule(9, 5.8, 0, 0, 0.54, 4.6)
    let pair = merge([bar.paint(brick), bar.at(0.014m, 0m, 0m).paint(navy)])
    return pair.at(-0.007m, 0m, 0m).row(count, 0.0004m)
}

// A little mountain sunrise on a perforated postage stamp.
fn postage(fine: Bool, sky: String = teal) -> Mesh {
    let frame = rule(26, 31, 0, 0, 0.53)
    let face = merge([
        frame.paint(sky),
        rule(22.2, 27.2, 0, 0, 0.59).paint(paper),
        rule(20, 25, 0, 0, 0.65).paint(sky),
        medallion(4.2, detail(fine, 15, 8), 3, 5.4, 0.71).paint(ochre),
        peak(14, 14, -3, -10, 0.78).paint(paper),
        peak(12, 10.4, 4, -10, 0.85).paint("#8fc8b2"),
        rule(20, 3.2, 0, -10.9, 0.92).paint(navy)
    ])
    if !fine { return face }
    let nick = medallion(1.12, 4, 0, 0, 0.6)
    let sides = nick.row(8, 0.0016m, "y").row(2, 0.02376m)
    let ends = nick.row(7, 0.0015m).row(2, 0.02876m, "y")
    return merge([face, merge([sides, ends]).paint(paper)])
}

fn cancel(fine: Bool) -> Mesh {
    let n = detail(fine, 24, 12)
    let waves = fieldInput("x").scale(51).wave().scale(0.003, -0.0015)
    let wave = sheet(0.03m, 0.001m, detail(fine, 16, 8), 1).rotate(90deg, 0deg, 0deg)
        .warped(1m, fieldValue(0), waves, fieldValue(0))
    return merge([
        medallion(12, n, 0, 0, 1, 10.75),
        medallion(8.6, n, 0, 0, 1, 7.9),
        rule(17, 1, 0, 3.4, 1.06), rule(17, 1, 0, -3.4, 1.06),
        rule(1.4, 3.4, 0, 0, 1).row(5, 0.0011m),
        wave.row(3, 0.0007m, "y").at(0.027m, 0m, 0.001m)
    ]).paint("#423343")
}

fn stroke(length: Float, x: Float, y: Float, phase: Float, fine: Bool) -> Mesh {
    let xPos = fieldInput("x")
    let flourish = xPos.scale(76, phase).wave().scale(0.0035, -0.00175)
    let nib = xPos.scale(135, phase).wave().scale(0.0018, -0.0009)
    let swell = flourish.add(nib)
    let slant = fieldInput("x").scale(0.038)
    return sheet(length * 0.001m, 0.00165m, detail(fine, 28, 9), 1).rotate(90deg, 0deg, 0deg)
        .warped(1m, swell.scale(0.54).add(fieldInput("y").scale(0.45)), swell.add(slant), fieldValue(0))
        .at(0.001m * x, 0.001m * y, 0.0006m)
}

fn address(fine: Bool) -> Mesh {
    let lines = merge([
        rule(81, 0.64, 12, 48, 0.53),
        rule(81, 0.64, 12, 34, 0.53),
        rule(58, 0.64, 0.5, 20, 0.53)
    ]).paint("#b88865")
    let pen = merge([
        stroke(22, -13, 52.5, 0.32, fine), stroke(34, 22, 52.8, 0.78, fine),
        stroke(38, -5.5, 38.4, 0, fine), stroke(17, 29, 38.5, 0.6, fine),
        stroke(32, -8, 24.5, 0.4, fine),
        rule(1.9, 7, -24, 54, 0.65, 3.5), rule(1.8, 6, 6, 54, 0.65, 3.5),
        rule(1.9, 6, -23, 40, 0.65, 3), rule(1.9, 7.5, -23, 26, 0.65, 4)
    ]).paint(navy)
    return merge([lines, pen])
}

// The two overlapping folds are visible when the letter is turned over.
fn flap() -> Mesh {
    let lower = peak(186, 65, 0, 0, 0.52).paint("#f7e3b9")
    let upper = peak(186, 61, 0, 0, 0.6).rotate(0deg, 0deg, 180deg).at(0m, 0.107m, 0m)
    let seam = upper.at(0m, -0.002m, -0.00004m).paint("#c49065")
    return merge([lower, seam, upper.paint(paper)]).rotate(0deg, 180deg, 0deg)
}

pub asset AirLetter(fine: Bool = true) -> Mesh {
    // Centre the print layers and stock on Z. Overall thickness is 1.3944 mm.
    let shade = colorField("#ebcd9c").mix(colorField(paper), fieldInput("y").scale(9.35))
    let stock = box(0.187m, 0.107m, 0.001m).scale(1, 1, 0.92).at(0m, 0.0535m, 0m)
    let long = border(6)
    let short = border(3).rotate(0deg, 0deg, 90deg)
    let stripes = merge([
        long.at(0m, 0.1025m, 0m), long.rotate(0deg, 0deg, 180deg).at(0m, 0.0045m, 0m),
        short.at(0.089m, 0.0535m, 0m), short.rotate(0deg, 0deg, 180deg).at(-0.089m, 0.0535m, 0m)
    ])
    let impressions = merge([
        wings(fine).at(-0.058m, 0.081m, 0.00056m),
        postage(fine).rotate(0deg, 0deg, -5deg).at(0.068m, 0.078m, 0m),
        cancel(fine).rotate(0deg, 0deg, 8deg).at(0.041m, 0.0775m, 0m)
    ])
    return merge([
        merge([stock.vertexColors(shade), flap()]).namedPart("paper"),
        stripes.namedPart("border"), impressions.namedPart("postage"), address(fine).namedPart("address")
    ]).vertexColors().material(0, 0.81).scale(1, 1, 0.84).at(0m, 0m, -0.0001932m)
}

const lacquer = "#173345"
const foot = "#282733"

// A broad cove at the front of each slot leaves room for fingers.
fn divider(top: Float, floor: Float, z: Float) -> Mesh {
    let edge = [
        mm(-149, floor), mm(-149, top - 3), mm(-146, top), mm(-120, top),
        mm(-109, top - 2), mm(-83, top - 14), mm(-70, top - 16),
        mm(70, top - 16), mm(83, top - 14), mm(109, top - 2),
        mm(120, top), mm(146, top), mm(149, top - 3), mm(149, floor)
    ]
    return extrude(edge, 0.006m).at(0m, 0m, z * 0.001m)
}

// Each side panel is profiled in the ZY plane. Mirror the trim as a unit.
fn cheek(fine: Bool, direction: Int) -> Mesh {
    let edge = [mm(-66, 16), mm(-66, 148), mm(-63, 154), mm(-56, 157),
        mm(-49, 155), mm(-39, 150), mm(47, 73), mm(60, 68), mm(66, 60), mm(66, 16)]
    let side = extrude(edge, 0.008m).smooth(43deg).rotate(0deg, -90deg, 0deg)
    var trim = [rule(108, 3, 0, 0, 0).rotate(0deg, 0deg, direction * 42deg).at(0m, 0.095m, 0m)]
    for i in [-1, 1] {
        trim = trim.append(medallion(3.2, detail(fine, 10, 6), i * 52, 30, 0))
    }
    let pins = merge(trim).rotate(0deg, direction * 90deg, 0deg).at(direction * 0.0041m, 0m, 0m)
    return merge([enamel(side, lacquer), brass(pins)])
}

fn ticket(fine: Bool) -> Mesh {
    let surround = extrude([mm(-38, -8), mm(-31, -8), mm(-31, -13), mm(31, -13),
        mm(31, -8), mm(38, -8), mm(38, 8), mm(31, 8), mm(31, 13), mm(-31, 13),
        mm(-31, 8), mm(-38, 8)], 0.003m)
    let fasteners = medallion(2.2, detail(fine, 10, 6), 0, 0, 1.7).row(2, 0.0646m)
    let letters = merge([
        medallion(6.3, detail(fine, 16, 10), -16, 0, 1.86, 3.1),
        rule(3.1, 11, 0, 0.8, 1.86).row(2, 0.0053m),
        rule(8.3, 3, 0, -4.8, 1.98),
        rule(12, 3.1, 16, 4.75, 1.86), rule(3.25, 11, 16, -0.8, 1.98)
    ])
    return merge([
        brass(surround), rule(54, 19, 0, 0, 1.7).paint("#f6d79d"),
        fasteners.paint(foot), letters.paint(navy)
    ]).vertexColors().at(0m, 0.034m, 0.0675m)
}

// The roll is applied before the lean. Lift the low corner back onto
// its shelf so neither a tall packet nor a wide one cuts through the floor.
fn fileLetter(item: Mesh, w: Float, x: Float, floor: Float, z: Float, roll: Angle, lean: Angle, back: Float = 0.5) -> Mesh {
    let rise = w * abs(sin(roll)) / 2
    return item.rotate(0deg, 0deg, roll).at(0m, rise * 0.001m, 0m)
        .rotate(lean, 0deg, 0deg).at(x * 0.001m, (floor + back * abs(sin(lean))) * 0.001m, z * 0.001m)
}

fn card(w: Float, h: Float, color: String) -> Mesh {
    let edge = fieldInput("y").scale(1000 / h)
    return box(w * 0.001m, h * 0.001m, 0.001m).at(0m, h * 0.0005m, 0m)
        .vertexColors(colorField("#997b60").mix(colorField(color), edge))
}

fn correspondence(fine: Bool) -> Mesh {
    let parcel = merge([
        card(211, 124, "#f8b44f"),
        peak(211, 56, 0, 0, 0.68).rotate(0deg, 0deg, 180deg).at(0m, 0.124m, 0m).paint("#ffd17d"),
        medallion(8.5, 14, 0, 83, 0.76).paint(brick),
        medallion(7, 14, 0, 58, 0.76).paint(brick),
        rule(1.5, 25, 0, 70, 0.84, 7).paint(paper),
        medallion(2.7, 8, 0, 83, 0.91).paint(navy)
    ])
    let cool = merge([
        card(188, 106, "#a0dbcf"),
        wings(false, navy, teal).at(-0.052m, 0.087m, 0.00061m),
        postage(false, brick).rotate(0deg, 0deg, 5deg).at(0.067m, 0.084m, 0m)
    ])
    let portrait = merge([
        card(99, 171, "#fff2d6"),
        border(3).at(0m, 0.166m, 0m),
        postage(false, brick).rotate(0deg, 0deg, -5deg).at(0.025m, 0.14m, 0m),
        rule(31, 2, -21, 148, 0.6).row(3, 0.004m, "y").paint(navy)
    ])
    let memo = merge([
        card(145, 105, "#ffe1b0"),
        rule(23, 28, 47, 82, 0.64).paint(navy),
        wings(fine, brick, paper).scale(0.42, 0.8, 1).at(0.047m, 0.082m, 0.00073m),
        rule(36, 1.5, 8, 87, 0.67).row(3, 0.003m, "y").paint(brick)
    ])
    return merge([
        fileLetter(parcel, 211, 28, 69, -38.9, 4deg, -14deg),
        fileLetter(portrait, 99, -72, 43, 6.07, 5deg, -15deg),
        fileLetter(cool, 188, 40, 43, 7.2, -5deg, -15deg),
        fileLetter(memo, 145, 61, 16, 46, 4deg, -15deg)
    ]).vertexColors().material(0, 0.78)
}

pub asset MailRack(fine: Bool = true) -> Mesh {
    let plinth = roundedBox(0.328m, 0.01m, 0.148m, 0.0028m, 1).at(0m, 0.011m, 0m)
    let shelves = merge([
        box(0.298m, 0.027m, 0.036m).at(0m, 0.0295m, 0m),
        box(0.298m, 0.053m, 0.036m).at(0m, 0.0425m, -0.042m)
    ])
    let walls = merge([
        divider(66, 16, 63), divider(96, 16, 21), divider(131, 16, -21),
        box(0.298m, 0.134m, 0.006m).at(0m, 0.083m, -0.063m)
    ])
    let edge = merge([
        box(0.32m, 0.002m, 0.14m).at(0m, 0.005m, 0m),
        rule(59, 2.5, 0, 34, 66.1, 1.5).row(2, 0.1135m),
        rule(41, 1.5, 0, 40, 66.1, 1).row(2, 0.132m)
    ])
    return merge([
        box(0.312m, 0.004m, 0.134m).at(0m, 0.002m, 0m).paint(foot).material(0, 0.75).namedPart("foot"),
        enamel(merge([plinth, shelves, walls]), lacquer).namedPart("rack"),
        brass(edge).namedPart("inlay"), ticket(fine).namedPart("ticket"),
        merge([cheek(fine, 1).at(0.153m, 0m, 0m), cheek(fine, -1).at(-0.153m, 0m, 0m)]).namedPart("cheeks"),
        correspondence(fine).namedPart("packets"),
        fileLetter(AirLetter(fine), 187, -41, 16, 47.8, -3deg, -15deg, 0.58).namespaceParts("front")
    ])
}

// The locking tongue and a pair of hinge barrels project just beyond
// the enamel tin. The rectangular rubber die bears on the felt.
fn inkPad(fine: Bool) -> Mesh {
    let tin = roundedBox(0.118m, 0.011m, 0.074m, 0.003m, 1).at(0m, 0.0075m, 0m)
    let base = box(0.111m, 0.002m, 0.068m).at(0m, 0.001m, 0m)
    let edge = box(0.112m, 0.001m, 0.068m).at(0m, 0.0135m, 0m)
    let catch = box(0.021m, 0.005m, 0.002m).at(0m, 0.008m, 0.038m)
    let hinges = cylinder(0.002m, 0.018m, 8).rotate(0deg, 0deg, 90deg).smooth()
        .row(2, 0.058m).at(0m, 0.01m, -0.037m)
    var pad = box(0.106m, 0.004m, 0.06m)
    if fine { pad = roundedBox(0.106m, 0.004m, 0.06m, 0.0018m, 1) }
    return merge([
        enamel(tin, "#175a65").namedPart("tin"),
        brass(merge([edge, hinges, catch])).namedPart("clasp"),
        merge([base.paint(foot), pad.at(0m, 0.016m, 0m).paint("#2b2141")])
            .vertexColors().material(0, 0.87).namedPart("felt")
    ])
}

pub asset InkStamp(fine: Bool = true) -> Mesh {
    let n = detail(fine, 20, 12)
    let block = extrude([
        mm(-38, 24), mm(-38, 34), mm(-33, 38), mm(33, 38), mm(38, 34), mm(38, 24)
    ], 0.033m)
    let die = merge([
        box(0.072m, 0.004m, 0.029m).at(0m, 0.02m, 0m).paint("#93233a"),
        box(0.075m, 0.002m, 0.032m).at(0m, 0.023m, 0m).paint(ochre)
    ])
    let badge = wings(false, brick, ochre).scale(0.77, 0.64, 1).at(0m, 0.031m, 0.0166m)
    let socket = revolve([mm(0, 38), mm(16, 38), mm(16, 41), mm(12, 42),
        mm(10, 45), mm(10, 49), mm(11, 50), mm(11, 52), mm(0, 52)], n).smooth(48deg)
    let knob = revolve([mm(0, 52), mm(10, 52), mm(8, 60), mm(8.5, 67),
        mm(12, 76), mm(19, 86), mm(22, 93), mm(22.5, 99), mm(21, 105),
        mm(17, 110), mm(11, 113.5), mm(6, 115), mm(0, 115)], n).smooth(58deg)
    let red = colorField("#791e19").mix(colorField("#e84520"), fieldInput("y").smoothstep(0.055, 0.103))
    let button = cylinder(0.006m, 0.001m, n).smooth().at(0m, 0.1155m, 0m)
    let stamp = merge([
        die.vertexColors().material(0, 0.75).namedPart("die"),
        enamel(block, "#66271d").namedPart("block"),
        badge.vertexColors().material(0, 0.6).namedPart("mark"),
        brass(merge([socket, button])).namedPart("ferrule"),
        knob.vertexColors(red).material(0.02, 0.35).clearcoat(0.5, 0.17).namedPart("handle")
    ])
    return merge([inkPad(fine), stamp.rotate(0deg, -14deg, 0deg).at(-0.003m, 0m, 0m)])
}

// A set of five cut stencils keeps even the small dial independent of fonts.
fn figures(fine: Bool) -> Mesh {
    let zero = medallion(4.2, detail(fine, 16, 10), 0, 0, 0, 2.2).scale(1, 1.27, 1)
    let one = merge([
        rule(2.3, 10, 0.4, 0, 0), rule(3, 2.2, -1.2, 3.2, 0.04, 2),
        rule(6.5, 1.8, 0, -4.1, 0.04)
    ])
    let two = extrude([mm(-4, 2.8), mm(-2, 5), mm(2, 5), mm(4, 3.1), mm(4, 0.6),
        mm(-1.1, -3), mm(4, -3), mm(4, -5), mm(-4, -5), mm(-4, -3),
        mm(1.8, 1.5), mm(1.8, 2.4), mm(1, 3.1), mm(-1.1, 3.1), mm(-2.4, 1.7)], 0.001m)
    let three = extrude([mm(-4, 5), mm(4, 5), mm(4, 3.5), mm(1, 1.2), mm(4, -0.6),
        mm(4, -3.2), mm(1.5, -5), mm(-2.1, -5), mm(-4, -3.2), mm(-2.6, -1.7),
        mm(-1.3, -3), mm(1, -3), mm(1.8, -2.3), mm(1.8, -1.4), mm(0.9, -0.7),
        mm(-1.5, -0.7), mm(-1.5, 1.2), mm(0.9, 3), mm(-4, 3)], 0.001m)
    let four = merge([
        rule(2.2, 10, 1.4, 0, 0), rule(9, 2, 0, -1.7, 0.05),
        rule(2.2, 6.6, -1.8, 1.65, 0.11, 3.7)
    ])
    return merge([
        zero.at(-0.03161m, -0.01825m, 0m), one.at(-0.03161m, 0.01825m, 0m),
        two.scale(1, 1, 0.08).at(0m, 0.0365m, 0m),
        three.scale(1, 1, 0.08).at(0.03161m, 0.01825m, 0m),
        four.at(0.03161m, -0.01825m, 0m)
    ]).paint(navy)
}

fn graduations(fine: Bool) -> Mesh {
    let n = detail(fine, 10, 5)
    var ticks: List<Mesh> = []
    for i in range(4 * n + 1) {
        var mark = rule(1.1, 4, 0, 49, 0).paint(navy)
        if i % n == 0 { mark = rule(2.8, 8, 0, 47, 0).paint(brick) }
        ticks = ticks.append(mark.rotate(0deg, 0deg, 120deg - 60deg * i / n))
    }
    return merge(ticks)
}

fn dial(fine: Bool, ounces: Float) -> Mesh {
    let n = detail(fine, 40, 24)
    let porcelain = colorField("#f2cf97").mix(colorField("#fff5db"), fieldInput("y").scale(9, 0.5))
    let face = medallion(55, n, 0, 0, 50).vertexColors(porcelain)
    let units = merge([
        medallion(3, detail(fine, 12, 8), -3.8, 0, 0, 1.7),
        rule(5, 1.3, 3.8, 2.3, 0), rule(5, 1.3, 3.8, -2.3, 0),
        rule(1.65, 4.2, 3.8, 0, 0.09, 3.5)
    ]).paint(teal)
    let print = merge([
        medallion(57, n, 0, 0, 49).paint(foot),
        face, units.at(0m, -0.04m, 0.0504m), figures(fine).at(0m, 0m, 0.0504m),
        graduations(fine).at(0m, 0m, 0.0504m),
        wings(fine).scale(0.76, 0.76, 1).at(0m, -0.026m, 0.0504m),
        medallion(52.8, n, 0, 0, 50.4, 52).paint(teal)
    ])
    let needle = extrude([mm(-3, -13), mm(-3, -6), mm(-1.6, 5), mm(-0.7, 41),
        mm(-2.8, 41), mm(0, 48), mm(2.8, 41), mm(0.7, 41),
        mm(1.6, 5), mm(3, -6), mm(3, -13)], 0.0012m)
    let arbor = cylinder(0.006m, 0.005m, detail(fine, 20, 12)).smooth()
        .rotate(90deg, 0deg, 0deg).at(0m, 0m, 0.0525m)
    let screw = merge([medallion(3.6, 12, 0, 0, 55.1).paint(foot),
        rule(5.6, 1.3, 0, 0, 55.2).rotate(0deg, 0deg, 37deg).paint(ochre)])
    return merge([
        print.vertexColors().material(0, 0.61).namedPart("dial"),
        enamel(needle.rotate(0deg, 0deg, 120deg - 60deg * clamp(ounces, 0, 4)), "#ee301a")
            .at(0m, 0m, 0.052m).namedPart("needle"),
        brass(arbor).namedPart("pivot"), screw.vertexColors().material(0.4, 0.43).namedPart("screw")
    ])
}

fn platform(fine: Bool) -> Mesh {
    let stem = revolve([
        mm(0, 145), mm(12, 145), mm(12, 150), mm(9, 152),
        mm(9, 158), mm(17, 161), mm(17, 164), mm(0, 164)
    ], detail(fine, 20, 12)).smooth(44deg)
    let tray = extrude([
        mm(-86, 179), mm(-75, 170), mm(-66, 166), mm(-54, 164),
        mm(54, 164), mm(66, 166), mm(75, 170), mm(86, 179),
        mm(86, 183), mm(74, 174), mm(65, 170), mm(54, 168),
        mm(-54, 168), mm(-65, 170), mm(-74, 174), mm(-86, 183)
    ], 0.116m).smooth(42deg)
    let bead = cylinder(0.003m, 0.116m, 8).smooth().rotate(90deg, 0deg, 0deg)
        .row(2, 0.166m).at(0m, 0.181m, 0m)
    return merge([
        brass(merge([stem, bead])).namedPart("spindle"),
        enamel(tray, "#f4dcb0").namedPart("tray")
    ])
}

pub asset PostalScale(fine: Bool = true, ounces: Float = 0) -> Mesh {
    let n = detail(fine, 40, 24)
    let housing = revolve([
        mm(0, -55), mm(51, -55), mm(59, -52), mm(63, -46),
        mm(64, -37), mm(64, 33), mm(65, 36), mm(65, 41), mm(0, 41)
    ], n).smooth(48deg).rotate(90deg, 0deg, 0deg)
    let bezel = revolve([
        mm(56, 41), mm(65, 41), mm(65, 46), mm(62, 52),
        mm(59, 55), mm(57, 55), mm(56, 52)
    ], n).smooth(46deg).rotate(90deg, 0deg, 0deg)
    let drum = merge([
        enamel(housing, teal).namedPart("drum"), brass(bezel).namedPart("bezel"),
        dial(fine, ounces)
    ])
    let sole = box(0.13m, 0.004m, 0.126m).at(0m, 0.002m, 0m)
    let reveal = box(0.138m, 0.003m, 0.134m).at(0m, 0.0055m, 0m)
    let base = roundedBox(0.142m, 0.013m, 0.134m, 0.005m, 1).at(0m, 0.0135m, 0m)
    let support = extrude([
        mm(-60, 20), mm(-53, 24), mm(-42, 36), mm(-36, 54),
        mm(36, 54), mm(42, 36), mm(53, 24), mm(60, 20)
    ], 0.08m).at(0m, 0m, -0.003m)
    return merge([
        sole.paint(foot).material(0, 0.76).namedPart("sole"),
        brass(reveal).namedPart("trim"),
        enamel(merge([base, support]), "#0f535c").namedPart("base"),
        drum.at(0m, 0.085m, 0m), platform(fine)
    ])
}
