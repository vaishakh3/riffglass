use "solstice.rg"
use "brief.rg"
use "bottle.rg"
use "studio.rg"

// Keep the chime and reveal together, even on the shortest edit.
const cut = seconds(round(runtime / 1s * 8.4), 24fps)

fn closeUp() -> Angle {
    if aspect < 0.85 { return 51deg }
    if aspect < 1.55 { return 31deg }
    return 24deg
}

const macro = perspective(point3(-1.01m, 1.49m, 1.86m), point3(-0.101m, 1.49m, 0.321m), closeUp() * 0.73).rolled(14deg)
const crest = perspective(point3(0.28m, 1.04m, 2.30m), point3(0m, 0.828m, 0.39m), closeUp()).rolled(-4deg)

fn picture() -> Clip {
    let sweep = [
        panelKey(0s, point3(-1.86m, 1.82m, 1.56m), point3(0m, 1.23m, 0m), 0.46m, 2.15m, "#fff0dc", 5.32),
        panelKey(cut, point3(-0.97m, 1.18m, 2.32m), point3(0m, 0.83m, 0m), 0.83m, 2.31m, "#fff3dc", 3.65, -6deg),
        panelKey(runtime, point3(-1.76m, 1.47m, 1.39m), point3(0m, 1.08m, 0m), 1.13m, 2.66m, "#fff4df", 3.64)
    ]
    let all = sceneShot(set, runtime).withPanelTrack(sweep)
    let close = all.withoutObjects(["signature", "floor"]).trim(0s, cut)
        .withViews([viewKey(0s, macro), viewKey(cut, crest)])
        .withLens(0.042m, samples = 4, blades = 7, sampling = "joint")
    let wide = all.trim(cut, runtime)
        .withViews([viewKey(0s, reveal), viewKey((runtime - cut) * 0.88, finalView, "out")])
    return compose([close.shot("seal"), wide.shot("edition")])
}

fn music(film: Clip) -> Clip {
    let breath = audioBus("breath")
    let strings = audioBus("strings")
    let tail = runtime - cut
    let swell = film
        .score(noiseBand(240, cut, 2700, q = 0.63, seed = 932, attack = cut * 0.91, release = cut * 0.09), 0s, 0.038, -0.42, breath)
        .score(noiseBand(1840, tail, 234, q = 0.86, seed = 733, attack = tail * 0.11, release = tail * 0.88), cut, 0.054, 0.42, breath)
        .score(tone(164.81, cut + tail * 0.42), 0s, 0.11, 0.37, strings)
        .score(tone(220, cut + tail * 0.45), 0s, 0.14, -0.32, strings)
        .score(tone(123.47, 260ms, 55), cut, 0.19, 0, strings)
        .score(tone(82.41, tail), cut, 0.21, 0, strings)
        .score(tone(246.94, tail), cut, 0.09, -0.41, strings)
        .score(tone(164.84, tail * 0.7), cut + tail * 0.3, 0.094, 0.37, strings)
        .score(tone(329.63, tail * 0.94), cut + tail * 0.06, 0.08, 0.4, strings)
    var mixed = chime(swell, 58ms, 659.25, 0.15, -0.27)
    mixed = chime(mixed, cut * 0.49, 880, 0.09, 0.4)
    mixed = chime(mixed, cut, 493.88, 0.17, -0.18)
    mixed = chime(mixed, cut + tail * 0.14, 739.99, 0.081, 0.31)
    mixed = chime(mixed, cut + tail * 0.34, 987.77, 0.079, -0.49)
    return mixed.audioGain(1.95, fadeIn = 120ms, fadeOut = tail * 0.37)
}

video Campaign { sequence [music(picture())] }
export Campaign to "les-heures.mp4" at 24fps
export Flacon to "flacon.glb"
