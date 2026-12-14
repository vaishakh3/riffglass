// Carillon. The axle is the local origin, with Y up and the dial facing +Z.
// The bell is hollow. The clapper hangs inside the sound bow.
const along = fieldInput("u")
const profile = fieldInput("v")
const wear = noiseField(along.scale(13), profile.scale(17), 551)
const pinholes = noiseField(along.scale(237), profile.scale(222), 4423)
const spots = noiseField(along.scale(57), profile.scale(68), 4021)
const gilded = colorField("#87502a").mix(colorField("#ffc077"),
    wear.scale(0.5, 0.14).add(spots.scale(0.22)).add(pinholes.scale(0.19)))
const tarnish = wear.add(spots.scale(0.25)).smoothstep(0.78, 1).scale(0.6)
const bronze = gilded.mix(colorField("#37847b"), tarnish)
input alloy: Texture = bakeSurface(surface(bronze), 256)
input brushed: Texture = relief(bakeSurface(surface(colorField("#191919").mix(colorField("#f1f1f1"),
    profile.scale(78).wave().scale(0.36).add(pinholes.scale(0.49)).add(spots.scale(0.12)))), 256), 1.31)

fn brass(m: Mesh) -> Mesh {
    return m.paint("#ffc061").material(0.92, 0.235)
}

fn iron(m: Mesh) -> Mesh {
    return m.paint("#273441").material(0.71, 0.33)
}

fn bead(r: Length, y: Length, size: Length) -> Mesh {
    return torus(r, size, 52, 6).smooth().at(0m, y, 0m)
}

fn foundry() -> Mesh {
    let mantle = revolve([
        point2(0.589m, 0m), point2(0.656m, 0m),
        point2(0.679m, 0.012m), point2(0.686m, 0.03m),
        point2(0.682m, 0.05m), point2(0.664m, 0.064m),
        point2(0.614m, 0.095m), point2(0.548m, 0.16m),
        point2(0.511m, 0.204m), point2(0.476m, 0.258m),
        point2(0.445m, 0.32m), point2(0.421m, 0.39m),
        point2(0.401m, 0.47m), point2(0.382m, 0.59m),
        point2(0.351m, 0.931m), point2(0.344m, 1.001m),
        point2(0.323m, 1.056m), point2(0.296m, 1.089m),
        point2(0.228m, 1.126m), point2(0.151m, 1.144m),
        point2(0.135m, 1.164m), point2(0m, 1.164m),
        point2(0m, 1.088m), point2(0.194m, 1.062m),
        point2(0.24m, 1.044m), point2(0.273m, 1.012m),
        point2(0.289m, 0.983m), point2(0.301m, 0.842m),
        point2(0.333m, 0.535m), point2(0.357m, 0.376m),
        point2(0.372m, 0.311m), point2(0.401m, 0.238m),
        point2(0.462m, 0.151m), point2(0.572m, 0.044m)
    ], 72).smooth(38deg).withTexture(alloy).smoothTextures(2, "linear")
        .withNormalMap(brushed, 0.19).material(0.82, 0.339).namedPart("bell/shell")
    let chevrons = revolve([
        point2(0.439m, 0.322m), point2(0.448m, 0.322m),
        point2(0.428m, 0.385m), point2(0.419m, 0.425m), point2(0.407m, 0.425m)
    ], 56).smooth(41deg).paint("#064057").material(0.36, 0.26).clearcoat(0.58, 0.21)
    let lips = merge([
        bead(0.665m, 0.055m, 0.019m), bead(0.538m, 0.175m, 0.015m),
        bead(0.457m, 0.294m, 0.008m), bead(0.445m, 0.322m, 0.012m),
        bead(0.417m, 0.425m, 0.013m), bead(0.404m, 0.457m, 0.008m),
        bead(0.358m, 0.879m, 0.009m), bead(0.351m, 0.936m, 0.014m),
        bead(0.329m, 1.046m, 0.012m), bead(0.209m, 1.132m, 0.013m)
    ])
    let ornaments = merge(range(24).map(i => box(0.036m, 0.036m, 0.013m)
        .rotate(0deg, 0deg, 45deg).at(0m, 0.373m, 0.434m).rotate(0deg, 15deg * i, 0deg)))
    let head = merge([
        torus(0.117m, 0.029m, 20, 8).rotate(90deg, 0deg, 0deg).at(0m, 1.263m, 0m),
        torus(0.107m, 0.026m, 20, 8).rotate(90deg, 90deg, 0deg).at(0m, 1.238m, 0m),
        cylinder(0.099m, 0.077m, 20).at(0m, 1.173m, 0m)
    ]).smooth(52deg)
    let finish = merge([mantle, chevrons, brass(merge([lips, ornaments, head])).namedPart("bell/trim")])
    return finish.at(0m, -1.58m, 0m)
}

pub input Bell: Mesh = foundry()
pub input Tongue: Mesh = merge([
    iron(cylinder(0.024m, 1.155m, 12).smooth(43deg).at(0m, -0.577m, 0m)),
    iron(sphere(0.119m, 18).smooth().at(0m, -0.963m, 0m)),
    brass(revolve([point2(0m, -1.267m), point2(0.083m, -1.245m),
        point2(0.066m, -1.219m), point2(0.04m, -1.082m), point2(0m, -1.082m)], 20).smooth(32deg))
]).namedPart("clapper")

pub input Hanger: Mesh = merge([
    iron(roundedBox(0.234m, 0.279m, 0.134m, 0.022m, 2).at(0m, -0.107m, 0m)),
    brass(wheel(0.096m, 0.334m, 22).rotate(0deg, 90deg, 0deg)),
    iron(wheel(0.061m, 0.354m, 8).rotate(0deg, 90deg, 0deg)),
    brass(wheel(0.039m, 0.376m, 16).rotate(0deg, 90deg, 0deg)),
    iron(cylinder(0.052m, 1.06m, 12).at(0m, 0.52m, 0m)),
    brass(cylinder(0.083m, 0.083m, 16).at(0m, 0.134m, 0m))
])

// A brass sign on enamel identifies every bell at rest as well as during
// the call. The raised outlines distinguish the notes without color.
pub fn enamel(i: Int) -> String {
    if i == 0 { return "#c63013" }
    if i == 1 { return "#076f92" }
    if i == 2 { return "#3d3c92" }
    if i == 3 { return "#bc245a" }
    return "#018469"
}

fn ray(i: Int, count: Int, inner: Float) -> Point2 {
    let angle = 90deg + i * (180deg / count)
    var r = 0.146m
    if i % 2 == 1 { r = r * inner }
    return point2(cos(angle) * r, sin(angle) * r)
}

fn star(n: Int, inner: Float) -> Mesh {
    return extrude(range(n * 2).map(i => ray(i, n, inner)), 0.018m)
}

fn icon(i: Int) -> Mesh {
    if i == 0 {
        let light = box(0.016m, 0.053m, 0.013m).at(0m, 0.119m, 0m)
        return merge(range(10).map(j => light.rotate(0deg, 0deg, j * 36deg)).append(cylinder(0.072m, 0.018m, 24).rotate(90deg, 0deg, 0deg)))
    }
    if i == 1 { return star(4, 0.335) }
    if i == 2 {
        let outer = range(21).map(j => point2(
            0.13m * cos(52deg + 12.8deg * j), 0.13m * sin(52deg + 12.8deg * j)))
        let inner = range(15).map(j => point2(
            0.116m + 0.111m * cos(245deg - 9.285714deg * j), 0.111m * sin(245deg - 9.285714deg * j)))
        return extrude(outer.concat(inner), 0.016m).rotate(0deg, 0deg, -18deg).at(0.022m, 0m, 0m)
    }
    if i == 3 {
        let petal = cylinder(0.045m, 0.017m, 12).rotate(90deg, 0deg, 0deg).scale(0.73, 1.21, 1)
            .at(0m, 0.089m, 0m)
        return merge(range(6).map(j => petal.rotate(0deg, 0deg, j * 60deg)).append(cylinder(0.024m, 0.017m, 12).rotate(90deg, 0deg, 0deg)))
    }
    return star(5, 0.446)
}

fn emblem(i: Int) -> Mesh {
    let gold = merge([
        torus(0.195m, 0.021m, 32, 6).smooth(),
        torus(0.158m, 0.006m, 32, 6).smooth(),
        cylinder(0.209m, 0.115m, 32).smooth(40deg).at(0m, -0.06m, 0m)
    ]).rotate(90deg, 0deg, 0deg)
    let color = wheel(0.184m, 0.018m, 40).rotate(0deg, 90deg, 0deg)
        .paint(enamel(i)).material(0.29, 0.38, enamel(i), 0.33).clearcoat(0.6)
    let mark = icon(i).paint("#fff2b3").material(0.47, 0.34, "#ffd989", 0.61).at(0m, 0m, 0.021m)
    return merge([brass(gold), color, mark]).at(0m, -0.902m, 0.423m)
}

input Sun: Mesh = emblem(0)
input Spark: Mesh = emblem(1)
input Moon: Mesh = emblem(2)
input Flower: Mesh = emblem(3)
input Star: Mesh = emblem(4)

pub fn sign(i: Int) -> Mesh {
    if i == 0 { return Sun }
    if i == 1 { return Spark }
    if i == 2 { return Moon }
    if i == 3 { return Flower }
    return Star
}
