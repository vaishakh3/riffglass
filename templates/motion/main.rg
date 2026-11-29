record Slate(title: String, subtitle: String, duration: Time)

fn title(slate: Slate) -> Clip {
    return card(slate.title, slate.subtitle, slate.duration)
}

asset station(width: Length = 1.8m) -> Mesh {
    let base = box(width, 0.26m, 1m).paint("#ff729f")
    let core = box(0.6m, 0.62m, 0.63m).paint("#59dfc8")
    let wing = box(0.5m, 0.13m, 0.6m).paint("#f7b778")
    let offset = width / 2 + 0.18m
    return merge([
        base, core.at(0m, 0.41m, 0m),
        wing.at(-offset, 0.12m, 0m), wing.at(offset, 0.12m, 0m)
    ])
}

video OrbitStudy {
    let opener = title(Slate("ORBIT STUDY", "AN EXERCISE IN SCALE", 2s))
    let walkthrough = compose([
        showcase(station(), 5s).withCaption("SURVEY STATION"),
        showcase(station(width = 2.4m), 5s).withCaption("WIDE CONFIGURATION")
    ])
    let ending = title(Slate("RIFFGLASS", "BUILT FROM SOURCE", 3s))
    sequence [
        opener,
        walkthrough.trim(1s, 9s).retime(4, 5),
        ending
    ]
}

export OrbitStudy to "film/orbit-study.mp4" at 30fps
