// Pip, the winter post. Metres, facing -Z. The bindings are 31 cm apart.
// Keep a separate frame at the hips, so the body can lean into a carve.
fn pebble(w: Float, h: Float, d: Float, color: String, sides: Int = 16) -> Mesh {
    return sphere(0.5m, sides).smooth(70deg).scale(w, h, d).paint(color)
}

fn pad(w: Length, h: Length, d: Length, r: Length, color: String) -> Mesh {
    return roundedBox(w, h, d, r, 2).smooth(60deg).paint(color)
}

fn stick(a: Point3, b: Point3, radius: Length, color: String, sides: Int = 8) -> Mesh {
    return curve3d([a, b]).tube(radius, sides, 1).smooth(55deg).paint(color)
}

fn runner() -> Mesh {
    let blade = loft([
        section(-0.91m, 0.048m, 0.019m, y = 0.17m),
        section(-0.86m, 0.145m, 0.024m, y = 0.105m),
        section(-0.76m, 0.174m, 0.028m, y = 0.046m),
        section(-0.61m, 0.16m, 0.029m, y = 0.024m),
        section(0m, 0.124m, 0.04m, y = 0.026m),
        section(0.58m, 0.156m, 0.024m, y = 0.023m),
        section(0.67m, 0.145m, 0.021m, y = 0.051m),
        section(0.69m, 0.089m, 0.019m, y = 0.061m)
    ], 12, 2).smooth(55deg).paint("#142741").material(0.15, 0.38)
    let stripe = pad(0.089m, 0.009m, 0.403m, 0.004m, "#f84221")
    let glint = box(0.118m, 0.008m, 0.042m).paint("#ffd366")
    let boot = pad(0.155m, 0.16m, 0.319m, 0.063m, "#202e48").at(0m, 0.141m, -0.036m)
    let sole = pad(0.172m, 0.04m, 0.33m, 0.014m, "#ffb541").at(0m, 0.078m, -0.035m)
    let cuff = pad(0.17m, 0.14m, 0.189m, 0.046m, "#192536").at(0m, 0.223m, 0m)
    let buckle = pad(0.18m, 0.039m, 0.21m, 0.017m, "#e75c33").at(0m, 0.224m, -0.006m)
    let pants = curve3d([
        point3(0m, 0.25m, 0m), point3(0m, 0.394m, -0.11m), point3(0m, 0.561m, 0.049m)
    ]).tube(0.092m, 12, 4, 1.17).smooth(60deg).paint("#253f5f")
    let knee = pebble(0.194, 0.18, 0.19, "#304c6c").at(0m, 0.393m, -0.105m)
    return merge([blade, stripe.at(0m, 0.035m, -0.42m), stripe.at(0m, 0.035m, 0.346m),
        glint.at(0m, 0.038m, -0.638m), glint.at(0m, 0.039m, 0.516m),
        glint.at(0m, 0.043m, 0.451m), boot, sole, cuff, buckle, pants, knee])
}

pub input Ski: Mesh = runner()
pub input Boots: Mesh = merge([Ski.at(-0.155m, 0m, 0m), Ski.at(0.155m, 0m, 0m)])

// Velvety dark ear tips catch the back light above the cream hood.
fn ear() -> Mesh {
    let white = loft([
        section(0m, 0.082m, 0.068m),
        section(0.123m, 0.129m, 0.098m),
        section(0.27m, 0.142m, 0.088m),
        section(0.36m, 0.102m, 0.065m),
        section(0.407m, 0.028m, 0.025m)
    ], 14, 2).smooth(62deg).paint("#fff0db").rotate(-90deg, 0deg, 0deg)
    let tip = pebble(0.107, 0.133, 0.068, "#513945").at(0m, 0.364m, 0m)
    let lining = pebble(0.08, 0.242, 0.05, "#ff966f").at(0m, 0.179m, -0.029m)
    return merge([white, lining, tip])
}

fn faceHalf(d: Float) -> Mesh {
    let eye = pebble(0.057, 0.079, 0.052, "#191724").material(0, 0.19)
        .at(d * 0.105m, 0.008m, -0.232m)
    let gleam = pebble(0.015, 0.018, 0.012, "#fffdf5", 10).material(emissive = "#fff4d5")
        .at(d * 0.105m - 0.005m, 0.027m, -0.256m)
    let cheek = pebble(0.081, 0.042, 0.03, "#ff916d")
        .rotate(0deg, d * -37deg, 0deg).at(d * 0.166m, -0.043m, -0.19m)
    let mouth = pebble(0.099, 0.081, 0.061, "#fff6dc").at(d * 0.04m, -0.051m, -0.242m)
    let drum = cylinder(0.087m, 0.06m, 18).paint("#223452")
        .rotate(0deg, 0deg, 90deg).at(d * 0.291m, -0.012m, 0.021m)
    let cap = pebble(0.058, 0.144, 0.144, "#ffb034").at(d * 0.323m, -0.012m, 0.021m)
    let earPart = ear().rotate(26deg, -d * 7deg, -d * 17deg).at(0.112m * d, 0.221m, 0.025m)
    return merge([eye, gleam, cheek, mouth, drum, cap, earPart])
}

fn head() -> Mesh {
    let face = pebble(0.544, 0.471, 0.513, "#fff1db", 26).at(0m, 0m, 0m)
    let snout = pebble(0.047, 0.032, 0.031, "#753338").at(0m, -0.022m, -0.27m)
    let hood = pebble(0.612, 0.598, 0.562, "#bf1b1e", 26).at(0m, 0.034m, 0.071m)
    let welt = torus(0.275m, 0.042m, 32, 10).smooth(55deg)
        .scale(1, 1, 0.89).rotate(90deg, 0deg, 0deg).paint("#ffe2b5").at(0m, -0.011m, -0.054m)
    let stripe = torus(0.298m, 0.019m, 30, 8).smooth(65deg).scale(1, 2.24, 0.904)
        .rotate(-12deg, 0deg, 0deg).paint("#243653").at(0m, 0.102m, 0.07m)
    let goggles = pad(0.536m, 0.191m, 0.152m, 0.071m, "#361e32")
    let rim = pad(0.502m, 0.165m, 0.122m, 0.059m, "#ffc550").at(0m, 0m, -0.025m)
    let lenses = pad(0.47m, 0.14m, 0.105m, 0.051m, "#14446a")
        .material(0.36, 0.18).clearcoat().at(0m, 0m, -0.043m)
    let glint = pad(0.022m, 0.093m, 0.006m, 0.002m, "#99eceb")
        .rotate(0deg, 0deg, -25deg).at(0.109m, 0.002m, -0.095m)
    let shield = merge([goggles, rim, lenses, glint, glint.at(0.044m, 0m, 0m)])
        .rotate(24deg, 0deg, 0deg).at(0m, 0.166m, -0.157m)
    let ray = pad(0.016m, 0.146m, 0.018m, 0.006m, "#fff4d9")
    let ice = merge([ray, ray.rotate(0deg, 0deg, 60deg), ray.rotate(0deg, 0deg, -60deg)])
        .rotate(13deg, 0deg, 0deg).at(0m, -0.034m, 0.343m)
    let star = pebble(0.108, 0.108, 0.108, "#fff2c8").at(0m, 0.319m, 0.089m)
    return merge([hood, welt, face, snout, faceHalf(-1), faceHalf(1), stripe, shield, ice, star])
}

// The envelope is the postal service's badge. It also marks a delivery.
pub fn letter() -> Mesh {
    let paper = pad(0.252m, 0.17m, 0.038m, 0.015m, "#fff6d4")
    let fold = pad(0.141m, 0.013m, 0.009m, 0.003m, "#a14b26")
    let left = fold.rotate(0deg, 0deg, -32deg).at(-0.058m, 0.019m, 0.02m)
    let right = fold.rotate(0deg, 0deg, 32deg).at(0.058m, 0.019m, 0.02m)
    let wax = cylinder(0.036m, 0.021m, 12).paint("#ea3221")
        .rotate(90deg, 0deg, 0deg).at(0m, -0.014m, 0.024m)
    return merge([paper, left, right, wax])
}

fn sack() -> Mesh {
    let pack = pad(0.391m, 0.391m, 0.18m, 0.071m, "#793522")
    let canvas = pad(0.364m, 0.343m, 0.128m, 0.052m, "#ea8420").at(0m, 0m, 0.061m)
    let lid = pad(0.41m, 0.118m, 0.193m, 0.039m, "#ffb52e").at(0m, 0.139m, 0.03m)
    let latch = pad(0.042m, 0.093m, 0.025m, 0.01m, "#773121").at(-0.142m, 0.112m, 0.131m)
    let brass = pad(0.049m, 0.04m, 0.032m, 0.008m, "#ffeb99").at(-0.142m, 0.119m, 0.135m)
    let buckle = merge([latch, brass])
    let seal = letter().at(0m, -0.031m, 0.129m)
    return merge([pack, canvas, lid, buckle, buckle.at(0.284m, 0m, 0m), seal])
}

fn coat() -> Mesh {
    let down = loft([
        section(0m, 0.389m, 0.338m, y = -0.04m),
        section(0.059m, 0.493m, 0.419m, y = -0.03m),
        section(0.13m, 0.49m, 0.404m, y = 0.01m),
        section(0.23m, 0.441m, 0.387m, y = 0.065m),
        section(0.36m, 0.485m, 0.368m, y = 0.121m),
        section(0.442m, 0.369m, 0.273m, y = 0.152m)
    ], 16, 2).smooth(60deg).rotate(-90deg, 0deg, 0deg).paint("#ed2918")
    let lining = torus(0.207m, 0.041m, 20, 8).smooth(62deg)
        .scale(1, 0.71, 0.862).paint("#a51e27").at(0m, 0.061m, 0.027m)
    let scarf = torus(0.208m, 0.064m, 20, 10).smooth(59deg)
        .paint("#17c6b5").at(0m, 0.438m, -0.15m)
    let seam = torus(0.209m, 0.06m, 20, 10).smooth(59deg)
        .scale(1, 0.48, 1).paint("#086b80").at(0m, 0.398m, -0.133m)
    let zip = stick(point3(0m, 0.062m, -0.163m), point3(0m, 0.435m, -0.353m), 0.019m, "#5a2624")
    let clasp = pad(0.04m, 0.05m, 0.03m, 0.012m, "#ffd384").at(0m, 0.286m, -0.292m)
    let strap = harness(1)
    let strap2 = harness(-1)
    let pack = sack().rotate(-22deg, 0deg, 0deg).at(0m, 0.218m, 0.201m)
    return merge([down, lining, scarf, seam, zip, clasp, strap, strap2, pack])
}

fn harness(d: Float) -> Mesh {
    return curve3d([
        point3(d * 0.139m, 0.122m, -0.164m),
        point3(d * 0.188m, 0.267m, -0.206m),
        point3(d * 0.198m, 0.398m, -0.153m),
        point3(d * 0.19m, 0.356m, 0.03m),
        point3(d * 0.135m, 0.29m, 0.107m)
    ]).tube(0.021m, 8, 3).smooth(55deg).paint("#502632")
}

fn arm(d: Float) -> Mesh {
    let hand = point3(d * 0.309m, -0.156m, -0.142m)
    let elbow = point3(d * 0.141m, -0.092m, 0.043m)
    let wrist = point3(d * 0.254m, -0.142m, -0.039m)
    let jacket = curve3d([point3(0m, 0m, 0m), elbow, wrist])
        .tube(0.099m, 12, 3, 0.75).paint("#e73019").smooth(62deg)
    let shoulder = pebble(0.205, 0.214, 0.208, "#f1391f")
    let cuff = stick(wrist, point3(0.286m * d, -0.148m, -0.07m), 0.081m, "#ffe1be", 14)
    let glove = pebble(0.156, 0.16, 0.182, "#162b48").at(hand.x, hand.y, hand.z)
    let thumb = pebble(0.052, 0.071, 0.108, "#335273", 12).at(hand.x - d * 0.056m, hand.y + 0.04m, hand.z - 0.017m)
    let tip = point3(0.49m * d, -0.727m, 1.066m)
    let rod = stick(hand, tip, 0.012m, "#254364")
    let handle = stick(hand, point3(d * 0.307m, -0.091m, -0.281m), 0.026m, "#ffae2f")
    let dish = cylinder(0.058m, 0.015m, 12).paint("#ff6933")
        .rotate(-65deg, 0deg, 0deg).at(tip.x, tip.y + 0.032m, tip.z - 0.064m)
    return merge([jacket, shoulder, cuff, glove, thumb, rod, handle, dish])
}

pub input Head: Mesh = head()
pub input Jacket: Mesh = coat()
pub input Left: Mesh = arm(-1)
pub input Right: Mesh = arm(1)
pub input Ribbon: Mesh = loft([
    section(0m, 0.118m, 0.066m),
    section(0.121m, 0.14m, 0.036m, x = 0.088m, y = -0.031m),
    section(0.249m, 0.126m, 0.029m, x = 0.135m, y = -0.016m),
    section(0.364m, 0.14m, 0.024m, x = 0.166m, y = 0.025m),
    section(0.592m, 0.134m, 0.017m, x = 0.238m, y = -0.065m)
], 10, 3).paint("#0acdb8").smooth(73deg)

pub input Pip: Mesh = merge([Boots, Jacket.at(0m, 0.482m, 0m), Head.at(0m, 1.156m, -0.165m),
    Left.at(-0.191m, 0.819m, -0.093m), Right.at(0.191m, 0.819m, -0.093m),
    Ribbon.at(0.193m, 0.93m, -0.046m)])
