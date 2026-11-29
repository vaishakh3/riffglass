// A high or low detail Scout comes from the same dimensions and materials.
pub asset scout(radius: Length = 0.29m, sides: Int = 24) -> Mesh {
    let tire = wheel(radius, 0.24m, sides).paint("#393044")
    let hub = wheel(radius * 0.52, 0.08m, sides).paint("#ffb47c")
    let chassis = box(1.18m, 0.28m, 1.77m).paint("#b9fa55")
    let cabin = box(0.76m, 0.31m, 0.72m).paint("#5ce7cd")
    let light = box(0.21m, 0.11m, 0.06m).paint("#ff6996")
    let rail = box(0.97m, 0.08m, 0.14m).paint("#f9efe1")
    return merge([
        chassis.at(0m, radius + 0.05m, 0m),
        cabin.at(0m, radius + 0.34m, 0.12m),
        rail.at(0m, radius + 0.2m, -0.52m),
        light.at(-0.37m, radius + 0.08m, -0.9m),
        light.at(0.37m, radius + 0.08m, -0.9m),
        tire.at(-0.65m, radius, -0.59m),
        tire.at(0.65m, radius, -0.59m),
        tire.at(-0.65m, radius, 0.59m),
        tire.at(0.65m, radius, 0.59m),
        hub.at(-0.75m, radius, -0.59m),
        hub.at(0.75m, radius, -0.59m),
        hub.at(-0.75m, radius, 0.59m),
        hub.at(0.75m, radius, 0.59m)
    ])
}

pub asset arch(opening: Length, height: Length) -> Mesh {
    let post = 0.15m
    let offset = (opening + post) / 2
    let upright = box(width = post, height = height, depth = post)
    let beam = box(width = opening + 2 * post, height = post, depth = post)
    return merge([
        upright.at(-offset, height / 2, 0m),
        upright.at(offset, height / 2, 0m),
        beam.at(0m, height + post / 2, 0m)
    ])
}
