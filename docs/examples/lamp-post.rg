record Lamp(height: Length, arm: Length)

asset buildLamp(settings: Lamp) -> Mesh {
    let base = revolve([
        point2(0m, 0m), point2(0.3m, 0m), point2(0.3m, 0.08m),
        point2(0.12m, 0.2m), point2(0m, 0.2m)
    ], 16).paint("#3b4252").namedPart("base")
    let pole = revolve([
        point2(0m, 0.2m), point2(0.06m, 0.2m),
        point2(0.04m, settings.height), point2(0m, settings.height)
    ], 12).smooth().paint("#4c566a").material(1, 0.35).namedPart("pole")
    let bracket = extrude([
        point2(0m, 0m), point2(settings.arm, 0m), point2(settings.arm, 0.05m),
        point2(0.05m, 0.05m), point2(0.05m, 0.3m), point2(0m, 0.3m)
    ], 0.05m).at(0m, settings.height - 0.3m, 0m).paint("#4c566a").namedPart("bracket")
    let shade = box(0.2m, 0.06m, 0.2m)
        .rotate(0deg, 45deg, 0deg)
        .scale(1, 1.5, 1)
        .at(settings.arm, settings.height - 0.32m, 0m)
        .paint("#ffd580")
        .namedPart("shade")
    return merge([base, pole, bracket, shade])
}

const StreetLamp = buildLamp(Lamp(3m, 0.8m))

export StreetLamp to "assets/street-lamp.glb"
