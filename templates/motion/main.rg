record Slate(title: String, subtitle: String, duration: Time)

const editionTitle: String = control("ORBIT STUDY", label = "Edition title")
const editionSubtitle: String = control("AN EXERCISE IN SCALE", label = "Edition subtitle")
const stationCaption: String = control("SURVEY STATION", label = "Station caption")
const wideCaption: String = control("WIDE CONFIGURATION", label = "Wide caption")
const accentColor: String = control("#ff729f", label = "Station base color")
const creditLine: String = control("BUILT FROM SOURCE", label = "Credit line")

fn title(slate: Slate) -> Clip {
    return card(slate.title, slate.subtitle, slate.duration)
}

asset station(width: Length = 1.8m) -> Mesh {
    let base = box(width, 0.26m, 1m).paint(accentColor)
    let core = box(0.6m, 0.62m, 0.63m).paint("#59dfc8")
    let wing = box(0.5m, 0.13m, 0.6m).paint("#f7b778")
    let offset = width / 2 + 0.18m
    return merge([
        base, core.at(0m, 0.41m, 0m),
        wing.at(-offset, 0.12m, 0m), wing.at(offset, 0.12m, 0m)
    ])
}

video OrbitStudy {
    let style = typography()
    let opener = title(Slate(editionTitle, editionSubtitle, 2s)).withTypography(style)
    let walkthrough = compose([
        showcase(station(), 5s).withCaption(stationCaption),
        showcase(station(width = 2.4m), 5s).withCaption(wideCaption)
    ])
    let ending = title(Slate("RIFFGLASS", creditLine, 3s)).withTypography(style)
    let edit = compose([
        opener,
        walkthrough.trim(1s, 9s).retime(4, 5).withTypography(style),
        ending
    ])
    let track = subtitles([
        subtitleCue(2s, 7s, stationCaption),
        subtitleCue(7s, 12s, wideCaption)
    ])
    sequence [edit.withSubtitles(track)]
}

export OrbitStudy to "film/orbit-study.mp4" at 30fps
