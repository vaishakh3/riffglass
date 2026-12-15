// Aphelion · the instrument. One unit of studio length is ten centimeters.
// Y is up. The baize is y = 0. Play runs over 6 by 3 units.
pub const home = point3(0m, 0m, 0m)
pub const r = 0.145m
pub const gold = "#f5bc67"
pub const night = "#101926"
pub const chalk = "#ffefcc"

fn bronze(p: Mesh) -> Mesh { return p.paint(gold).material(0.944, 0.236) }
fn patina(p: Mesh) -> Mesh { return p.paint("#8a4d23").material(0.86, 0.34) }
fn slate(p: Mesh) -> Mesh { return p.paint("#0a1620").material(0.42, 0.35) }
fn line(p: Mesh) -> Mesh {
    return p.paint("#bb8d4d").material(0.43, 0.49).castsShadow(false)
}
pub fn position(x: Length, z: Length) -> Point3 { return point3(x, r, z) }

const u = fieldInput("u")
const v = fieldInput("v")
const whorl = noiseField(u.scale(4.1), v.scale(3.1), 709)
const stria = v.scale(61).add(whorl.scale(6.71)).add(noiseField(u.scale(6.1), v.scale(13), 197).scale(0.57))
const figure = noiseField(u.scale(2.9), stria.scale(1.67), 239)
const dust = noiseField(u.scale(227), v.scale(479), 439)
const heart = stria.wave().scale(0.181).add(figure.scale(0.41)).add(whorl.scale(0.221)).add(dust.scale(0.135))
const mahogany = colorField("#240c0d").mix(colorField("#a14a26"), heart.smoothstep(0.12, 0.91))
input veneer: Texture = bakeSurface(surface(mahogany), 512)
input veneerBump: Texture = relief(veneer, 1.3)
fn wood(p: Mesh) -> Mesh {
    return p.withTexture(veneer).withNormalMap(veneerBump, 0.23)
        .smoothTextures(4).material(0.02, 0.367).clearcoat(0.58, 0.195)
}

// Carded green wool, with two scales of nap and a fine diagonal weave.
const nap = noiseField(u.scale(408), v.scale(343), 427)
const stripe = u.add(v.scale(0.38)).scale(144).wave().scale(0.045)
const baize = colorField("#041e21").mix(colorField("#218069"),
    nap.scale(0.28).add(whorl.scale(0.074)).add(stripe).scale(1, 0.18))
input cloth: Texture = bakeSurface(surface(baize), 512)
input pile: Texture = relief(cloth, 2.1)
fn felt(p: Mesh) -> Mesh {
    return p.withTexture(cloth).withNormalMap(pile, 0.27, 3.9)
        .smoothTextures(4).material(0, 0.91)
}

// Longitude runs around Y. Each ball has two chased gold lines, an
// enamel band and four diamonds that make turns easy to follow.
const lat = v.scale(1, -0.5).abs()
const lon = u.scale(4, 0.5).fract().scale(1, -0.5).abs()
const tape = lat.smoothstep(0.039, 0.044).oneMinus()
const hair = lat.scale(1, -0.057).abs().smoothstep(0.006, 0.008).oneMinus()
const diamond = lat.add(lon.scale(0.31)).smoothstep(0.026, 0.032).oneMinus()
const point = lat.hypot(lon.scale(0.43)).smoothstep(0.008, 0.012).oneMinus()
const trim = hair.max(diamond.subtract(point))
const pearl = colorField("#f2d9a1").mix(colorField("#fffbed"), noiseField(u.scale(37), v.scale(33), 58))
const wisp = v.scale(12).add(noiseField(u.scale(9), v.scale(3), 101).scale(1.53))
const rust = colorField("#ad1b09").mix(colorField("#ff7024"),
    wisp.wave().scale(0.26).add(whorl.scale(0.48)).add(dust.scale(0.064)))
fn enamel(body: ColorField, ribbon: String) -> Surface {
    let color = body.mix(colorField(ribbon), tape).mix(colorField("#efae50"), trim)
    return surface(color).withMetallic(trim.scale(0.84, 0.05)).withRoughness(trim.scale(0.093, 0.202))
}
const moonFace = enamel(pearl, "#133a47")
const sunFace = enamel(rust, "#fff0b7")
input ivory: Texture = bakeSurface(moonFace, 512)
input amber: Texture = bakeSurface(sunFace, 512)
input inlay: Texture = bakeSurface(moonFace, 512, "surface")
fn polish(map: Texture) -> Mesh {
    return sphere(r, 64, 36).smooth().withTexture(map).withSurfaceMap(inlay)
        .smoothTextures(4).material(1, 1).clearcoat(1, 0.104)
}
pub input Moon: Mesh = polish(ivory).rotate(69deg, -38deg, 43deg)
pub input Sun: Mesh = polish(amber).rotate(-24deg, 16deg, -17deg)

// The four rails meet at square corners. The rounded brass corner
// plates are outside the rails, beyond the reach of the balls.
fn rail(span: Length, horizontal: Bool) -> Mesh {
    let half = span / 2
    var count = 7
    if !horizontal { count = 3 }
    let pad = roundedBox(span, 0.201m, 0.164m, 0.027m, 3).smooth()
    let cap = roundedBox(span, 0.258m, 0.248m, 0.033m, 3).smooth()
    var kit = [
        felt(pad).at(0m, 0.076m, 0.082m),
        wood(cap).at(0m, 0.062m, 0.274m),
        bronze(box(span, 0.014m, 0.016m)).at(0m, 0.188m, 0.173m),
        patina(box(span, 0.011m, 0.023m)).at(0m, 0.184m, 0.376m),
        bronze(box(span, 0.031m, 0.016m)).at(0m, 0.014m, 0.394m)
    ]
    for i in range(count) {
        let x = (i + 1) * span / (count + 1) - half
        kit = kit.append(bronze(box(0.057m, 0.004m, 0.057m)).rotate(0deg, 45deg, 0deg).at(x, 0.191m, 0.267m))
        kit = kit.append(slate(cylinder(0.012m, 0.003m, 12)).at(x, 0.194m, 0.267m))
    }
    return merge(kit)
}
fn corner() -> Mesh {
    let disc = cylinder(0.147m, 0.012m, 48).smooth()
    let boss = sphere(0.072m, 28).scale(1, 0.42, 1).smooth()
    let finial = torus(0.077m, 0.012m, 44, 8).smooth()
    let head = bronze(cylinder(0.024m, 0.009m, 20)).smooth()
    let screw = merge([head, slate(box(0.031m, 0.002m, 0.006m)).at(0m, 0.004m, 0m)])
    return merge([
        bronze(roundedBox(0.423m, 0.276m, 0.423m, 0.041m, 5).smooth()).at(0m, 0.066m, 0m),
        slate(disc).at(0m, 0.203m, 0m),
        bronze(torus(0.144m, 0.006m, 68, 6).smooth()).at(0m, 0.209m, 0m),
        bronze(finial).at(0m, 0.214m, 0m),
        boss.paint("#078484").material(0.61, 0.18).clearcoat().at(0m, 0.217m, 0m),
        screw.rotate(0deg, 27deg, 0deg).at(-0.137m, 0.204m, -0.137m),
        screw.rotate(0deg, 53deg, 0deg).at(0.137m, 0.204m, 0.137m)
    ])
}

asset Cabinet() -> Mesh {
    let long = rail(6m, true)
    let short = rail(3m, false)
    let clasp = corner()
    return merge([
        wood(roundedBox(6.832m, 0.243m, 3.832m, 0.097m, 5).smooth()).at(0m, -0.163m, 0m),
        patina(roundedBox(6.787m, 0.065m, 3.787m, 0.026m).smooth()).at(0m, -0.278m, 0m),
        slate(roundedBox(6.62m, 0.196m, 3.62m, 0.076m).smooth()).at(0m, -0.37m, 0m),
        felt(box(6.01m, 0.086m, 3.01m)).at(0m, -0.043m, 0m),
        long.at(0m, 0m, 1.5m), long.rotate(0deg, 180deg, 0deg).at(0m, 0m, -1.5m),
        short.rotate(0deg, 90deg, 0deg).at(3m, 0m, 0m),
        short.rotate(0deg, -90deg, 0deg).at(-3m, 0m, 0m),
        clasp.at(-3.197m, 0m, -1.697m), clasp.at(-3.197m, 0m, 1.697m),
        clasp.at(3.197m, 0m, -1.697m), clasp.at(3.197m, 0m, 1.697m)
    ])
}
pub input Case: Mesh = Cabinet()

fn inlayRing(radius: Length, width: Length) -> Mesh {
    let edge = radius + width
    return revolve([point2(radius, 0m), point2(edge, 0m), point2(edge, 0.001m), point2(radius, 0.001m)], 112)
}
fn star(d: Float) -> Mesh {
    let blade = extrude([point2(0m, 0.138m), point2(-0.014m, 0.014m), point2(-0.068m, 0m),
        point2(-0.014m, -0.014m), point2(0m, -0.138m), point2(0.014m, -0.014m),
        point2(0.068m, 0m), point2(0.014m, 0.014m)], 0.002m)
    return blade.scale(d, d, 1).rotate(-90deg, 0deg, 0deg)
}
fn compass() -> Mesh {
    let sun = star(2.84)
    let large = box(0.014m, 0.001m, 0.09m).at(0m, 0.0015m, -0.783m)
    let small = box(0.009m, 0.001m, 0.042m).at(0m, 0.0015m, -0.803m)
    var marks = [sun.at(0m, 0.002m, 0m), sun.rotate(0deg, 90deg, 0deg).at(0m, 0.002m, 0m),
        sun.scale(0.6, 1, 0.6).rotate(0deg, 45deg, 0deg).at(0m, 0.002m, 0m),
        sun.scale(0.6, 1, 0.6).rotate(0deg, -45deg, 0deg).at(0m, 0.002m, 0m),
        inlayRing(0.46m, 0.006m).at(0m, 0.001m, 0m),
        inlayRing(0.722m, 0.005m).at(0m, 0.001m, 0m),
        inlayRing(0.841m, 0.009m).at(0m, 0.001m, 0m)]
    for i in range(48) {
        var mark = small
        if i % 4 == 0 { mark = large }
        marks = marks.append(mark.rotate(0deg, i * 7.5deg, 0deg))
    }
    for i in range(8) {
        let skip = 0.614m
        marks = marks.append(star(0.42).at(0m, 0.002m, skip).rotate(0deg, i * 45deg, 0deg))
    }
    return line(merge(marks))
}
input fig: Mesh = compass()
input mark: Mesh = star(0.36).paint("#c3b899").material(0.32, 0.51).castsShadow(false)
input tiny: Mesh = cylinder(0.012m, 0.001m, 12).paint("#bbb894").material(0.28, 0.54).castsShadow(false)
input namePlate: Mesh = textMesh("A P H E L I O N", 0.083m, 0.003m, tracking = 0.011m)
    .rotate(-90deg, 0deg, 0deg).paint("#ffd086").material(0.84, 0.26)
input bench: Mesh = box(9.6m, 0.1m, 6.4m).at(0m, -0.52m, 0m).paint("#050c13").material(0.02, 1)

fn skyMap() -> List<Node3D> {
    var nodes = [object3d("case", Case, home), object3d("compass", fig, home), object3d("floor", bench, home),
        object3d("plate", namePlate, point3(0m, 0.195m, 1.828m))]
    for i in range(22) {
        let x = 1.24m + 1.31m * abs(sin(i * 37deg))
        let z = 1.245m * sin(177deg + i * 313deg)
        let side = i % 2 * 2 - 1
        var dot = tiny
        if i % 3 == 0 { dot = mark }
        nodes = nodes.append(object3d("star" + text(i), dot, point3(x * side, 0.002m, z)))
    }
    return nodes
}
const Board = skyMap()
pub const camera = orthographic(point3(0m, 7.86m, 1.85m), point3(0m, 0m, -0.24m), 4.82m)
pub fn stage(nodes: List<Node3D>, lens: View3D) -> Scene3D {
    return scene3d(Board.concat(nodes), lens, "#070f1c")
        .lit(point3(-2.8m, 4.91m, -3.8m), "#fff1cf", 0.962, "#d9edff", 0.528)
        .withShadowSphere("moon", r).withShadowSphere("sun", r)
        .withGround("#203436").withShadows(0.85).withShadowMaps(1024, 2)
        .withPanel(point3(1.73m, 3.31m, -2.26m), home, 6m, 0.909m, "#ffe1bc", 13.84, 14deg)
        .withPanel(point3(-1.29m, 1.66m, 2.69m), home, 0.92m, 2.41m, "#ffebcf", 5.79, 29deg)
        .withPanel(point3(3.721m, 1.552m, 1.049m), home, 0.438m, 2.377m, "#9ee7ff", 9.73, -34deg)
        .withBloom(0.143, 1.45).graded(0.846, "aces")
}
