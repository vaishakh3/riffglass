// The flared, recurved face and the freckles share one chart.
// U is the width, V is the distance from the cup toward the tip.
fn silk() -> Surface {
    let t = fieldInput("v")
    let s = fieldInput("u").scale(2, -1)
    let edge = s.abs()
    let midrib = edge.smoothstep(0.012, 0.059).oneMinus()
    let path = edge.add(t.scale(0.13)).add(t.multiply(edge).scale(0.64))
    let pulse = path.scale(18).wave()
    let grain = noiseField(s.scale(64), t.scale(28), 148)
    let tint = colorField("#ffad29").mix(colorField("#f02b49"), t.smoothstep(0.18, 0.57))
        .mix(colorField("#ff8c82"), t.smoothstep(0.63, 1))
        .mix(colorField("#ffddab"), edge.smoothstep(0.74, 0.997))
    let freckles = noiseField(s.scale(13), t.scale(20), 36).smoothstep(0.75, 0.86)
    let spots = freckles.multiply(t.smoothstep(0.34, 0.76).oneMinus())
    let blush = tint.mix(colorField("#fff2bc"), midrib.scale(0.77))
        .mix(colorField("#74183f"), spots)
    let luster = grain.scale(0.14, 0.68).add(pulse.scale(0.23))
    return surface(blush.multiply(luster))
}

input fabric: Texture = bakeSurface(silk(), 256)

fn petal() -> Mesh {
    let t = fieldInput("z").scale(1, 0.5)
    let s = fieldInput("x").scale(2)
    let edge = s.multiply(s)
    let arch = t.power(1.62).scale(0.5).wave().scale(2, -1).saturate().power(0.69)
    let width = s.multiply(arch.scale(0.24, 0.023))
    let tip = t.power(2).multiply(edge)
    let ruffle = s.scale(2).add(t.scale(0.45)).wave().scale(0.035, -0.016)
    let height = t.power(1.95).scale(0.46, 0.026).add(edge.multiply(t).scale(-0.051))
    let bow = t.scale(0.386).wave().scale(0.498, -0.249)
    let lip = edge.scale(-0.039).multiply(arch).add(tip.multiply(ruffle))
    return sheet(1m, 1m, 24, 24)
        .warped(1m, width.subtract(fieldInput("x")), height, bow.add(lip).subtract(fieldInput("z")))
        .smooth(70deg).doubleSided().withTexture(fabric).smoothTextures()
        .paint("#fff4d3").material(0.058, 0.42, "#ee3065", 0.047)
}


// Five staggered lobes surround a trumpet of pollen.
pub asset Hibiscus() -> Mesh {
    let silk = petal()
    let ovary = sphere(0.068m, 24).scale(1.05, 1.12, 1.81).smooth()
        .paint("#ee6431").material(0.16, 0.39).at(0m, 0m, 0.05m)
    let filament = curve3d([
        point3(0m, 0.015m, 0.038m), point3(0m, 0.024m, 0.146m),
        point3(0m, 0.074m, 0.253m), point3(0m, 0.088m, 0.302m)
    ]).tube(0.006m, 9, 4, 0.56).smooth().paint("#ffce6d")
    let anther = sphere(0.014m, 10).scale(1, 1.28, 1).smooth()
        .paint("#ffb31f").material(0.24, 0.38, "#f56906", 0.37)
        .at(0m, 0.088m, 0.302m)
    let wand = merge([anther, filament])
    let calyx = loft([
        section(-0.271m, 0.043m, 0.045m),
        section(-0.142m, 0.064m, 0.058m),
        section(-0.055m, 0.135m, 0.15m),
        section(0.021m, 0.16m, 0.161m),
        section(0.075m, 0.074m, 0.065m)
    ], 16, 4).smooth().paint("#598a53").material(0.52, 0.32)
    var flower = [ovary, calyx]
    for i in range(5) {
        let shape = silk.scale(1.17, 0.94 + 0.08 * cos(i * 148deg), 1)
            .rotate(-5deg + 4deg * i, 12deg, i * 72deg)
        flower = flower.append(shape)
    }
    for i in range(15) {
        let reach = 0.856 + 0.131 * sin(i * 76deg)
        let fan = 0.724 + 0.355 * cos(i * 125deg)
        flower = flower.append(wand.scale(1, fan, reach).rotate(0deg, 0deg, i * 24deg))
    }
    return merge(flower)
}


// Arching leaves with a raised warm midrib.
fn leaf() -> Mesh {
    let blade = loft([
        section(0m, 0.008m, 0.004m),
        section(0.204m, 0.226m, 0.029m, y = 0.127m),
        section(0.415m, 0.329m, 0.036m, y = 0.166m),
        section(0.676m, 0.242m, 0.024m, y = 0.135m),
        section(0.91m, 0.079m, 0.011m, y = 0.06m),
        section(1.073m, 0.006m, 0.002m, y = -0.052m)
    ], 12, 4).smooth(68deg).paint("#167869").material(0.67, 0.33)
        .iridescence(367, 1.6, 0.51)
    let vein = curve3d([
        point3(0m, 0.004m, 0m), point3(0m, 0.143m, 0.204m),
        point3(0m, 0.186m, 0.415m), point3(0m, 0.148m, 0.676m),
        point3(0m, 0.066m, 0.91m), point3(0m, -0.052m, 1.073m)
    ]).tube(0.0075m, 6, 4, 0.16).smooth().paint("#ffc46a").material(0.93, 0.22)
    return merge([blade, vein])
}

pub asset Bough() -> Mesh {
    let arc = curve3d([
        point3(-0.42m, -2.82m, -0.56m), point3(-0.1m, -2.21m, -0.66m),
        point3(-0.22m, -1.62m, -0.7m), point3(-0.529m, -0.735m, -0.48m),
        point3(-0.382m, -0.213m, -0.307m), point3(-0.162m, -0.052m, -0.132m),
        point3(-0.032m, -0.013m, -0.032m)
    ]).tube(0.038m, 12, 10, 0.411).smooth().paint("#739c48").material(0.82, 0.26)
    let green = leaf()
    return merge([
        arc,
        green.rotate(38deg, 121deg, -8deg).at(-0.523m, -0.652m, -0.471m),
        green.rotate(57deg, -78deg, 17deg).at(-0.52m, -0.784m, -0.481m),
        green.scale(0.81, 0.81, 0.69).rotate(-14deg, 59deg, 8deg).at(-0.471m, -0.446m, -0.382m),
        green.scale(1.84, 1.22, 1.43).rotate(39deg, 64deg, -17deg).at(-0.385m, -1.243m, -0.622m),
        green.scale(1.72, 1.1, 1.72).rotate(12deg, -133deg, -17deg).at(-0.354m, -1.311m, -0.628m)
    ])
}
