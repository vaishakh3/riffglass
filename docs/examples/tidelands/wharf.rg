// Exterior models. Windows face +Z, piles extend below y=0, deck tops at y=1.4m.
pub enum HouseKind { Loft, Workshop, Belfry }
pub record Lacquer(
    wall: String = "#b63724", roof: String = "#244552",
    beam: String = "#572532", trim: String = "#ffd898", glow: String = "#ff9627"
)

fn resin(item: Mesh, tint: String) -> Mesh {
    return item.paint(tint).material(0.08, 0.47)
}

fn paper(item: Mesh, tint: String) -> Mesh {
    return item.paint(tint).material(0, 0.63, tint, 1.8)
}

fn braces(width: Length, height: Length) -> Mesh {
    let a = atan2(height / 1m, width / 1m)
    let mid = point3(width, height, 0m).distanceTo(point3(0m, 0m, 0m))
    let bar = box(mid, 0.15m, 0.113m)
    return merge([bar.rotate(0deg, 0deg, a), bar.rotate(0deg, 0deg, -a).at(0m, 0m, 0.121m)])
}

pub asset Pier(width: Length = 7m, depth: Length = 6m,
    stain: String = "#5b3240", detailed: Bool = true) -> Mesh {
    let w = width - 0.55m
    let d = depth - 0.55m
    let piles = cylinder(0.186m, 1.829m, 8).paint(stain).at(0m, 0.429m, 0m)
    var front = merge([piles.at(-w * 0.5, 0m, 0m), piles.at(w * 0.5, 0m, 0m), piles])
    if detailed {
        let cuff = cylinder(0.194m, 0.707m, 8).paint("#263143")
        let diagonal = braces(w * 0.5, 1.113m).paint(stain)
        front = merge([front, cuff, cuff.at(w * 0.5, 0m, 0m), cuff.at(-w * 0.5, 0m, 0m),
            diagonal.at(-w * 0.25, 0.631m, 0m), diagonal.at(w * 0.25, 0.631m, 0m)])
    }
    let slab = box(width, 0.271m, depth).paint(stain).at(0m, 1.213m, 0m)
    let tread = box(width + 0.079m, 0.113m, depth + 0.077m).paint("#b76038").at(0m, 1.3435m, 0m)
    var frame = [slab, tread]
    if detailed {
        for sign in [-1, 1] {
            frame = frame.append(braces(d, 0.93m).paint(stain).rotate(0deg, 90deg, 0deg)
                    .at(w * 0.5 * sign, 0.621m, 0m))
        }
    }
    return merge([front.at(0m, 0m, d * 0.5).namedPart("fore"),
        front.at(0m, 0m, -d * 0.5).namedPart("aft"), merge(frame).namedPart("deck")])
}

// Both cheeks share the same curve as the ridge. The upper section projects
// past the gable, leaving a shadowed band under the tile.
fn canopy(width: Length, depth: Length, rise: Length, palette: Lacquer, detailed: Bool) -> Mesh {
    let x = width * 0.5
    let arc = [
        point2(-x, 0m), point2(-x * 0.732, 0.099 * rise),
        point2(-x * 0.36, 0.47 * rise), point2(0m, rise),
        point2(x * 0.36, 0.47 * rise), point2(x * 0.732, 0.099 * rise), point2(x, 0m),
        point2(x, 0.156m), point2(x * 0.732, 0.099 * rise + 0.159m),
        point2(x * 0.36, 0.47 * rise + 0.165m), point2(0m, rise + 0.18m),
        point2(-x * 0.36, 0.47 * rise + 0.165m), point2(-x * 0.732, 0.099 * rise + 0.159m),
        point2(-x, 0.156m)
    ]
    let roof = resin(extrude(arc, depth), palette.roof)
    let lip = extrude(arc, depth - 0.08m).paint(palette.beam).at(0m, -0.143m, 0m)
    let ridge = cylinder(0.163m, depth + 0.248m, 8).paint(palette.trim)
        .rotate(90deg, 0deg, 0deg).at(0m, rise + 0.116m, 0m)
    if !detailed { return merge([roof, lip, ridge]) }
    let strip = resin(extrude(arc, 0.102m), palette.trim)
    let ribs = range(7).map(i => strip.at(0m, 0.049m, depth * (i / 6 - 0.5)))
    let spar = box(0.109m, 0.128m, depth + 0.238m).paint(palette.roof)
    return merge([roof, lip, ridge, merge(ribs), spar.at(-x, 0.105m, 0m), spar.at(x, 0.105m, 0m)])
}

fn glazing(width: Length, height: Length, p: Lacquer, detailed: Bool) -> Mesh {
    let timber = box(width + 0.179m, height + 0.16m, 0.146m).paint(p.beam)
    let edge = fieldInput("y").scale(1 / (height / 1m), 0.5)
    let silk = colorField("#ff7c26").mix(colorField("#ffec95"), edge.smoothstep(0.017, 0.874))
    let light = box(width, height, 0.083m).vertexColors(silk)
        .material(0, 0.608, p.glow, 0.885).at(0m, 0m, 0.063m)
    if !detailed { return merge([timber, light]) }
    let bar = box(0.049m, height + 0.049m, 0.084m).paint(p.beam)
    let screen = box(width + 0.044m, 0.054m, 0.083m).paint(p.beam)
    let sill = box(width + 0.331m, 0.126m, 0.275m).paint(p.trim).at(0m, -height * 0.5 - 0.09m, 0.036m)
    return merge([timber, light, bar.at(-width / 6, 0m, 0.075m), bar.at(width / 6, 0m, 0.075m),
        screen.at(0m, 0.204 * height, 0.079m), sill])
}

fn shop(width: Length, depth: Length, p: Lacquer, detailed: Bool) -> Mesh {
    let wall = box(width, 2.766m, depth).paint(p.wall).at(0m, 1.383m, 0m)
    let sill = box(width + 0.071m, 0.53m, depth + 0.07m).paint(p.beam).at(0m, 0.275m, 0m)
    let rail = box(width + 0.141m, 0.136m, depth + 0.141m).paint(p.trim)
    var cabin = [wall, sill, rail.at(0m, 0.538m, 0m), rail.at(0m, 2.519m, 0m)]
    let pane = glazing(width * 0.22, 1.426m, p, detailed)
    let door = box(1.372m, 2.396m, 0.193m).paint(p.beam).at(0m, 1.198m, depth * 0.5 + 0.019m)
    let sash = glazing(0.88m, 1.088m, p, detailed).at(0m, 1.544m, depth * 0.5 + 0.118m)
    for side in [-1, 1] {
        let forward = pane.at(width * 0.314 * side, 1.491m, depth * 0.5)
        let end = glazing(depth * 0.566, 1.32m, p, detailed)
            .rotate(0deg, side * 90deg, 0deg).at(width * 0.5 * side, 1.461m, 0m)
        cabin = cabin.concat([forward, end])
        if detailed {
            let beam = box(0.143m, 2.754m, 0.142m).paint(p.beam)
            for facing in [-1, 1] {
                cabin = cabin.append(beam.at(width * 0.498 * side, 1.39m, depth * 0.498 * facing))
            }
            let latch = cylinder(0.09m, 0.071m, 8).paint("#de9238")
            cabin = cabin.append(latch.rotate(90deg, 0deg, 0deg).at(side * 0.144m, 0.777m, depth * 0.5 + 0.138m))
        }
    }
    let back = glazing(width * 0.535, 0.944m, p, detailed)
    cabin = cabin.append(back.rotate(0deg, 180deg, 0deg).at(0m, 1.597m, -depth * 0.5))
    let blind = box(1.948m, 0.125m, 0.789m).paint(p.trim)
        .rotate(14deg, 0deg, 0deg).at(0m, 2.416m, depth * 0.5 + 0.325m)
    let valance = box(1.941m, 0.241m, 0.091m).paint(p.wall).at(0m, 2.226m, depth * 0.5 + 0.67m)
    return merge(cabin.concat([door, sash, blind, valance]))
}

fn attic(kind: HouseKind, width: Length, depth: Length, p: Lacquer, detailed: Bool) -> Mesh {
    let w = width * 0.5
    let gable = extrude([point2(-w, -0.22m), point2(-w, 0.112m),
        point2(-w * 0.526, 0.64m), point2(0m, 1.647m),
        point2(w * 0.526, 0.64m), point2(w, 0.112m), point2(w, -0.22m)], depth)
    var wing = [gable.paint(p.wall), canopy(width + 1.227m, depth + 1.36m, 1.693m, p, detailed)]
    if kind == HouseKind.Workshop() {
        let pot = cylinder(0.258m, 2.063m, 8).paint(p.beam).at(w * 0.52, 1.334m, -0.728m)
        let cap = cylinder(0.339m, 0.218m, 8).paint(p.trim).at(w * 0.52, 2.328m, -0.728m)
        wing = wing.concat([pot, cap])
    }
    if kind == HouseKind.Belfry() {
        let tower = box(2.13m, 3.451m, 2.667m).paint(p.wall).at(0m, 2.18m, -0.553m)
        let ledge = box(2.541m, 0.179m, 3.038m).paint(p.trim).at(0m, 2.275m, -0.553m)
        let lantern = glazing(1.682m, 1.032m, p, detailed)
        let top = canopy(3.72m, 4.303m, 1.39m, p, detailed).at(0m, 3.942m, -0.553m)
        let face = extrude([point2(-1.067m, -0.128m), point2(0m, 1.326m), point2(1.067m, -0.128m)], 2.665m)
            .paint(p.wall).at(0m, 3.905m, -0.553m)
        let finial = cylinder(0.08m, 1.102m, 8).paint(p.trim).at(0m, 5.988m, -0.553m)
        wing = wing.concat([tower, ledge, face, top, finial, lantern.at(0m, 3.068m, 0.783m)])
        for sign in [-1, 1] {
            wing = wing.append(lantern.rotate(0deg, 90deg * sign, 0deg).at(sign * 1.067m, 3.068m, -0.553m))
        }
    }
    let frame = cylinder(0.47m, 0.142m, 16).paint(p.beam)
    let sun = paper(cylinder(0.354m, 0.166m, 16), p.glow)
    let lamp = merge([frame, sun]).rotate(90deg, 0deg, 0deg).at(0m, 0.468m, depth * 0.5)
    return merge(wing.append(lamp))
}

pub asset StiltHouse(kind: HouseKind = HouseKind.Workshop(), span: Length = 5.7m,
    finish: Lacquer = Lacquer(), detailed: Bool = true) -> Mesh {
    let depth = 4.24m
    var height = 2.766m
    let pier = Pier(span + 1.672m, depth + 2.266m, finish.beam, detailed)
    let doors = shop(span, depth, finish, detailed).at(0m, 1.4m, -0.296m)
    var walls = [doors]
    if kind == HouseKind.Loft() {
        let sill = box(span + 0.57m, 0.21m, depth + 0.566m).paint(finish.beam)
        let upper = box(span, 1.906m, depth).paint(finish.wall)
        let panes = glazing(span * 0.723, 1.045m, finish, detailed)
        walls = walls.concat([sill.at(0m, 4.152m, -0.296m), upper.at(0m, 5.044m, -0.296m),
            panes.at(0m, 5.074m, depth * 0.5 - 0.296m)])
        for sign in [-1, 1] {
            let light = glazing(1.822m, 1.03m, finish, detailed)
            walls = walls.append(light.rotate(0deg, sign * 90deg, 0deg)
                    .at(sign * span * 0.5, 5.067m, -0.296m))
        }
        height = height + 1.817m
    }
    let roof = attic(kind, span, depth, finish, detailed).at(0m, height + 1.4m, -0.296m)
    return merge([pier.namespaceParts("pier"), merge(walls).namedPart("facade"), roof.namedPart("crown")])
}

fn height(u: Float, rise: Length) -> Length {
    return 1.4m + rise * (1 - u * u)
}

fn beam(span: Length, rise: Length, thick: Length, depth: Length, n: Int) -> Mesh {
    let top = range(n + 1).map(i => point2(span * (i / n - 0.5), height(2 * i / n - 1, rise)))
    let bottom = range(n + 1).map(i => point2(span * (0.5 - i / n), height(1 - 2 * i / n, rise) - thick))
    return extrude(top.concat(bottom), depth)
}

pub asset MoonBridge(span: Length = 18m, rise: Length = 3.44m,
    rail: String = "#d43320", detailed: Bool = true) -> Mesh {
    var segments = 10
    if detailed { segments = 30 }
    let deck = beam(span, rise, 0.283m, 2.42m, segments).paint("#a25a36")
    let arch = beam(span, rise, 0.415m, 0.24m, segments).paint("#562935").at(0m, -0.264m, 0m)
    let edge = beam(span, rise, 0.117m, 0.27m, segments).paint("#ffbf64").at(0m, -0.323m, 0m)
    let railTop = beam(span, rise, 0.134m, 0.224m, segments).at(0m, 1.116m, 0m)
    let railFoot = beam(span, rise, 0.092m, 0.145m, segments).at(0m, 0.376m, 0m)
    var posts: List<Mesh> = []
    for i in range(11) {
        let x = span * (i / 10 - 0.5)
        let h = height(i / 5 - 1, rise)
        let post = resin(box(0.182m, 1.494m, 0.174m), rail)
        posts = posts.append(post.at(x, h + 0.443m, 0m))
        if detailed {
            let crown = cylinder(0.158m, 0.092m, 8).paint("#ffba53").material(0.65, 0.33)
            posts = posts.append(crown.at(x, h + 1.235m, 0m))
        }
    }
    let railings = resin(merge([railTop, railFoot]), rail)
    let side = merge([arch, edge, railings, merge(posts)])
    let under = height(0.762, rise) - 0.54m
    var footing: List<Mesh> = []
    for sign in [-1, 1] {
        let pier = cylinder(0.416m, under + 0.558m, 8).paint("#593140")
        let collar = cylinder(0.432m, 0.169m, 8).paint("#d88644")
        footing = footing.concat([pier.at(0m, under * 0.5 - 0.205m, sign * 0.947m), collar.at(0m, under - 0.092m, sign * 0.947m)])
    }
    let base = merge(footing)
    let width = span * 0.381
    var walk = [deck, side.at(0m, 0m, -1.034m), side.at(0m, 0m, 1.034m)]
    if detailed {
        let boards = range(29).map(i =>
            box(0.069m, 0.034m, 2.406m).at(span * ((i + 1) / 30 - 0.5), height((i + 1) / 15 - 1, rise) - 0.01m, 0m))
        walk = walk.append(merge(boards).paint("#813832"))
    }
    let pad = box(0.912m, 0.253m, 2.246m).paint("#5b2534")
    walk = walk.concat([pad.at(width, under - 0.076m, 0m), pad.at(-width, under - 0.076m, 0m)])
    return merge([merge(walk).namedPart("span"),
        merge([base.at(-width, 0m, 0m), base.at(width, 0m, 0m)]).namedPart("piles")])
}
