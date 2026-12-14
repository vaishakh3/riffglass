// Carved black cherry, oxide blue ironwork and gold bands.
const x = fieldInput("u")
const y = fieldInput("v")
const knots = noiseField(x.scale(14), y.scale(17), 232)
const lines = noiseField(x.scale(6.1), y.scale(70).add(knots.scale(4)), 811)
const cherry = colorField("#170d12").mix(colorField("#8b4130"), lines.scale(0.58).add(knots.scale(0.22)))
input timber: Texture = bakeSurface(surface(cherry), 256)
input grain: Texture = relief(timber, 2.7)

fn wood(w: Length, h: Length, d: Length) -> Mesh {
    return box(w, h, d).withTexture(timber).smoothTextures(2).withNormalMap(grain, 0.46)
        .material(0.06, 0.46)
}
fn gold(m: Mesh) -> Mesh {
    return m.paint("#e89b46").material(0.86, 0.31)
}
fn forged(m: Mesh) -> Mesh {
    return m.paint("#223042").material(0.48, 0.38)
}

input sill: Mesh = merge([
    wood(10.9m, 0.929m, 0.82m).at(0m, 4.806m, 0m),
    wood(10.9m, 0.223m, 0.91m).at(0m, 4.425m, 0m),
    gold(box(10.91m, 0.027m, 0.934m).at(0m, 4.544m, 0m)),
    gold(box(10.91m, 0.017m, 0.934m).at(0m, 4.393m, 0m)),
    forged(box(10.9m, 0.09m, 0.77m).at(0m, 4.275m, 0m)),
    wood(10.9m, 0.61m, 0.786m).at(0m, -0.002m, 0m),
    gold(box(10.9m, 0.037m, 0.812m).at(0m, 0.201m, 0m)),
    gold(box(10.9m, 0.02m, 0.82m).at(0m, 0.133m, 0m)),
    forged(box(10.9m, 0.095m, 0.783m).at(0m, 0.325m, 0m))
])

input jamb: Mesh = merge([
    wood(9.2m, 0.303m, 0.66m).rotate(0deg, 0deg, 90deg).at(0m, 1.55m, 0m),
    gold(box(0.023m, 5m, 0.67m).at(-0.091m, 2.18m, 0m)),
    gold(box(0.023m, 5m, 0.67m).at(0.091m, 2.18m, 0m)),
    wood(0.59m, 0.67m, 0.79m).at(0m, 0.654m, 0m),
    wood(0.59m, 0.44m, 0.79m).at(0m, 4.019m, 0m),
    gold(box(0.58m, 0.06m, 0.784m).at(0m, 1.006m, 0m)),
    gold(box(0.58m, 0.051m, 0.784m).at(0m, 3.783m, 0m))
])

fn scroll() -> Mesh {
    let coil = curve3d([
        point3(0.06m, -0.414m, 0m), point3(0.124m, -0.366m, 0m),
        point3(0.247m, -0.179m, 0m), point3(0.465m, -0.079m, 0m),
        point3(0.694m, -0.098m, 0m), point3(0.765m, -0.203m, 0m),
        point3(0.697m, -0.281m, 0m), point3(0.618m, -0.238m, 0m),
        point3(0.632m, -0.183m, 0m)
    ]).tube(0.023m, 8, 4).smooth(62deg)
    let bead = sphere(0.034m, 10).smooth().at(0.632m, -0.183m, 0m)
    return merge([forged(coil), gold(bead)])
}

input bracket: Mesh = merge([
    scroll(), scroll().rotate(0deg, 180deg, 0deg),
    forged(roundedBox(0.328m, 0.158m, 0.44m, 0.028m, 2)),
    gold(cylinder(0.15m, 0.05m, 16)).at(0m, -0.095m, 0m),
    forged(cylinder(0.094m, 0.269m, 20)).at(0m, -0.211m, 0m),
    gold(cylinder(0.095m, 0.032m, 20)).at(0m, -0.243m, 0m),
    gold(cylinder(0.084m, 0.03m, 20)).at(0m, -0.35m, 0m),
    forged(roundedBox(0.27m, 0.337m, 0.06m, 0.018m, 2)).at(0m, 0.196m, 0.478m),
    gold(wheel(0.089m, 0.095m, 24)).rotate(0deg, 90deg, 0deg).at(0m, 0.197m, 0.51m),
    forged(wheel(0.055m, 0.096m, 6)).rotate(0deg, 90deg, 0deg).at(0m, 0.196m, 0.53m)
])
pub fn chamber() -> List<Node3D> {
    var frame = [
        object3d("beam", sill, point3(0m, 0m, 0m)),
        object3d("west", jamb, point3(-4.599m, 0m, -0.443m)),
        object3d("east", jamb, point3(4.599m, 0m, -0.443m))
    ]
    for i in range(5) {
        frame = frame.append(object3d("bracket" + text(i), bracket, point3(1.724m * (i - 2), 4.23m, 0m)))
    }
    return frame
}
