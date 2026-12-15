// Periapsis is a second edit in the scope of Aphelion’s main.rg.
// See CUT.md for the one-take comparison and standalone build.
fn cutLens(eye: Point3, mark: Point3, angle: Angle, roll: Angle, upright: Bool) -> View3D {
    if upright { return lens(eye, mark, angle * 1.63, 90deg + roll * 0.65) }
    return lens(eye, mark, angle, roll)
}

// In the close shots the aperture stays open while the shutter closes
// down for impact. In the traveling shots we want the felt rushing by.
fn freeze(clip: Clip, a: View3D, b: View3D) -> Clip {
    let span = clip.duration()
    return travel(clip, a, b)
        .withLens(0.01m, samples = 4, blades = 6, sampling = "joint")
        .withShutterTrack([
        shutterKey(0s, 166deg), shutterKey(span * 0.5, 18deg), shutterKey(span, 138deg)
    ]).withBloom(0.147, 1.43).graded(0.844, "aces")
}

// Look along the rail for the opening, then see it from above on the replay.
fn recoil(bank: Beat, edge: Time, span: Time, side: Float, low: Bool, upright: Bool) -> Clip {
    var inward = point3(0m, 0m, 1m)
    if bank.side == "west" { inward = point3(1m, 0m, 0m) }
    if bank.side == "east" { inward = point3(-1m, 0m, 0m) }
    if bank.side == "south" { inward = point3(0m, 0m, -1m) }
    let along = point3(inward.z, 0m, -inward.x).scale(side)
    var a = inward.scale(0.36).add(along.scale(0.27)).add(point3(0m, 0.94m, 0m))
    var b = inward.scale(0.49).subtract(along.scale(0.21)).add(point3(0m, 0.77m, 0m))
    if low {
        a = inward.scale(0.42).add(along.scale(0.86)).add(point3(0m, 0.254m, 0m))
        b = inward.scale(0.53).add(along.scale(0.56)).add(point3(0m, 0.303m, 0m))
    }
    let leg = action(bank.at - edge, bank.at + edge, span)
    return freeze(leg, cutLens(a, home, 25deg, -12deg * side, upright),
        cutLens(b, home, 29deg, 8deg * side, upright))
        .travelingWith("moon").focusedOn("moon")
        .audioGain(1, fadeIn = 14ms, fadeOut = 23ms)
}

// Build a local frame from the actual line of centers, even on a thin cut.
fn transit(index: Int, hit: Beat, side: Float, upright: Bool) -> Clip {
    let p = hit.pin
    let n = target(index).subtract(p).scale(1m / r)
    let tangent = point3(n.z, 0m, -n.x).scale(side)
    var rise = 0.89m
    if index == 0 { rise = 0.48m }
    if index == 2 { rise = 0.28m }
    let a = p.add(tangent.scale(1.08)).add(point3(0m, rise, 0m)).add(n.scale(0.15))
    let b = p.add(tangent.scale(1.23)).add(point3(0m, 0.64m, 0m)).subtract(n.scale(0.16))
    let leg = action(hit.at - 36ms, hit.at + 36ms, 1s)
    let shot = freeze(leg, cutLens(a, p.subtract(n.scale(0.073)), 30deg, 6deg * side, upright),
        cutLens(b, p.add(n.scale(0.063)), 26deg, -4deg * side, upright))
    return shot.audioGain(1, fadeIn = 16ms, fadeOut = 31ms)
}

fn streak(first: Time, last: Time, side: Float, high: Bool, upright: Bool) -> Clip {
    var from = point3(-0.827m, 0.556m, 0.152m)
    var to = point3(-0.52m, 0.73m, 0.8m)
    if high {
        from = point3(-0.176m, 1.437m, -0.537m)
        to = point3(0.413m, 0.775m, -0.773m)
    }
    let a = cutLens(point3(from.x * side, from.y, from.z), home, 39deg, -9deg * side, upright)
    let b = cutLens(point3(to.x * side, to.y, to.z), home, 31deg, 4deg * side, upright)
    return travel(action(first, last, 500ms), a, b).travelingWith("moon")
        .withShutterTrack([shutterKey(0s, 56deg), shutterKey(250ms, 168deg), shutterKey(500ms, 42deg)])
        .audioGain(1, fadeIn = 9ms, fadeOut = 19ms)
}

// A single wide beat shows the whole table before we cut across the line.
fn compass(first: Passage, upright: Bool) -> Clip {
    let a = cutLens(point3(-0.22m, 7.2m, 1.47m), home, 40deg, -6deg, upright)
    let b = cutLens(point3(0.19m, 6.67m, 0.79m), home, 42deg, 2deg, upright)
    return travel(action(first.launch, first.hit.at - 36ms, 500ms), a, b)
        .withShutter(96deg).audioGain(1, fadeIn = 9ms, fadeOut = 19ms)
}

fn rushes(upright: Bool) -> Clip {
    let first = pathOf(1)
    let second = pathOf(2)
    let last = pathOf(3)
    let one = rebound(second, 0)
    let two = rebound(last, 0)
    let three = rebound(last, 1)
    return compose([
        recoil(three, 26ms, 1s, 1, true, upright).shot("echo"),
        streak(second.launch, one.at - 32ms, -1, true, upright).shot("crosswind"),
        recoil(one, 32ms, 500ms, -1, false, upright).shot("cushion"),
        transit(1, second.hit, 1, upright).shot("answer"),
        compass(first, upright).shot("draw"),
        transit(0, first.hit, -1, upright).shot("flare"),
        streak(last.launch, two.at - 29ms, 1, false, upright).shot("surge"),
        recoil(two, 29ms, 500ms, 1, false, upright).shot("first-bank"),
        streak(two.at + 29ms, three.at - 29ms, 1, true, upright).shot("sling"),
        recoil(three, 29ms, 500ms, -1, false, upright).shot("second-bank"),
        streak(three.at + 29ms, last.hit.at - 36ms, 1, false, upright).shot("seek"),
        transit(2, last.hit, 1, upright).shot("periapsis")
    ]).withAudioBus(audioBus("take", 0.34))
}

// The game sound bends with time. Double its attacks at real speed and let
// two early reflections decay across the edit. The soft nap follows the ball.
fn roomTone(clip: Clip) -> Clip {
    let dry = audioBus("attack")
    let walls = audioBus("room")
    let cloth = audioBus("felt")
    let nap = noiseBand(1520, 443ms, 274, q = 0.877, seed = 47, attack = 21ms, release = 321ms)
    var reel = clip
    for at in [1s, 3s, 4500ms] {
        reel = reel.scoreAt(Tip, "moon", 18m, at, 0.25, dry)
            .score(tone(122, 83ms, 51), at, 0.132, 0, dry)
    }
    for at in [1s, 3s, 4500ms, 5500ms, 6500ms] {
        reel = reel.scoreAt(nap, "moon", 11m, at, 0.097, cloth)
    }
    for at in [500ms, 1750ms, 5250ms, 6250ms] {
        reel = reel.scoreAt(Knock, "moon", 12m, at, 0.48, dry)
            .score(Knock, at + 38ms, 0.103, -0.62, walls)
            .score(Knock, at + 91ms, 0.057, 0.44, walls)
    }
    for at in [2500ms, 4s, 7500ms] {
        reel = reel.scoreAt(Click, "sun", 11m, at, 0.57, dry)
            .score(Click, at + 29ms, 0.12, 0.68, walls)
            .score(Click, at + 72ms, 0.062, -0.46, walls)
    }
    return reel
}

// Open fifths under an answering four-note phrase. Leave half a second
// of exposed table sound at the head, then tighten the pulse to the finish.
fn nocturne(clip: Clip) -> Clip {
    let low = audioBus("bow")
    let keys = audioBus("keys")
    let hall = audioBus("room")
    var reel = clip
    for chord in [
        Change(516ms, "D2", "A2", "E4"),
        Change(2260ms, "A#1", "F3", "D4"),
        Change(3810ms, "G1", "D3", "A3"),
        Change(5260ms, "A1", "E3", "C4"),
        Change(6830ms, "D2", "A2", "F4")
    ] {
        reel = reel.score(swell(chord.bass), chord.at, 0.236, -0.048, low)
            .score(swell(chord.middle), chord.at + 46ms, 0.166, 0.41, low)
            .score(swell(chord.top), chord.at + 114ms, 0.121, -0.37, low)
    }
    for noteAt in [
        Accent(552ms, "D3", 0.293), Accent(1s, "E4", 0.226),
        Accent(1375ms, "A4", 0.173), Accent(1750ms, "F4", 0.227),
        Accent(2500ms, "D4", 0.216), Accent(2750ms, "A3", 0.155),
        Accent(3s, "E4", 0.203), Accent(3375ms, "A4", 0.166),
        Accent(3750ms, "F4", 0.175), Accent(4s, "G3", 0.289),
        Accent(4500ms, "D4", 0.171), Accent(4750ms, "G4", 0.141),
        Accent(5s, "A4", 0.166), Accent(5250ms, "A2", 0.254),
        Accent(5500ms, "C5", 0.127), Accent(5875ms, "A4", 0.148),
        Accent(6250ms, "E4", 0.216), Accent(6500ms, "A3", 0.197),
        Accent(6750ms, "C4", 0.14), Accent(7s, "D3", 0.31),
        Accent(7500ms, "D5", 0.187)
    ] {
        let key = hammer(noteAt.key)
        reel = reel.score(key, noteAt.at, noteAt.gain, -0.086, keys)
            .score(key, noteAt.at + 157ms, noteAt.gain * 0.194, 0.64, hall)
    }
    return reel.audioGain(1, fadeOut = 350ms)
}

video Periapsis {
    sequence [nocturne(roomTone(rushes(false)))]
}
export Periapsis to "film/periapsis.mp4" at 24fps

video PeriapsisPortrait {
    sequence [nocturne(roomTone(rushes(true)))]
}
export PeriapsisPortrait to "film/periapsis-portrait.mp4" at 24fps
