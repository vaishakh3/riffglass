// Append this cut to a staged copy of main.rg with create-cut.mjs.
const bridgeLight: String = control("#ff773a", label = "Bridge light", format = "hex6",
    choices = [choice("persimmon", "#ff773a"), choice("turquoise", "#24e4d2")])
const openingRoll: Angle = control(3deg, min = -12deg, max = 12deg, step = 1deg, label = "Opening roll")
const quayLight: String = control("#65a9ff", label = "Quay light", format = "hex6",
    choices = [choice("sky", "#65a9ff"), choice("apricot", "#ff9657")])

// Keep the real-time music and bells. Fade the music on either side of
// the jump in the game clock so that even a cut mid-note stays clean.
fn downbeat(at: Time) -> Clip {
    return passage.window(at - 500ms, at + 500ms).interpolated()
        .withShadows(0.89).withBloom(0.123, 1.061)
        .audioGain(1, fadeIn = 24ms, fadeOut = 31ms)
}

// Start alongside the starboard wheel and drift back towards the wake.
// Its quarter-speed recording is silent. The clean strike rings over the cut.
fn waterline(at: Time) -> Clip {
    let near = perspective(point3(2.31m, 0.398m, 1.54m), point3(1.103m, 0.381m, -0.086m), 51.5deg)
    let far = perspective(point3(2.574m, 0.503m, 2.548m), point3(0.688m, 0.651m, -0.235m), 45deg)
    return passage.window(at - 125ms, at + 125ms).fitDuration(1s).interpolated()
        .moveView(near.rolled(openingRoll), far.rolled(openingRoll), "linear")
        .travelingWith("ferry").withBloom(0.163, 1.187)
        .withLamp(point3(1.234m, 1.16m, 1.266m), "#ffc083", 1.213, 3.236m, space = "target")
        .audioGain(0)
}

fn firstBell(at: Time) -> Clip {
    let near = perspective(point3(5.43m, 3.961m, -5.27m), point3(-0.746m, 0.863m, -2.225m), 41deg)
    let far = perspective(point3(5.253m, 1.859m, -2.918m), point3(-0.434m, 1.083m, -0.612m), 43deg)
    return downbeat(at).moveView(near.rolled(-3deg), far.rolled(1deg), "linear").travelingWith("ferry")
}

// Dive from the overhead view into the channel behind the ferry.
// The wash under the arch catches the rail and the roof as the boat turns.
fn secondBell(at: Time) -> Clip {
    let high = perspective(point3(6.615m, 10.549m, 7.741m), point3(2.534m, 1.203m, 3.592m), 49deg)
    let low = perspective(point3(0.786m, 5.54m, 7.318m), point3(2.523m, 1.32m, -1.031m), 47deg)
    return downbeat(at).moveView(high.rolled(6deg), low.rolled(-3deg), "linear")
        .withLamp(point3(2.826m, 3.092m, 2.767m), bridgeLight, 7.947, 7.832m)
        .withLamp(point3(-2.063m, 4.517m, 2.554m), bridgeLight, 11.861, 6.528m)
}

fn towerQuay(at: Time) -> Clip {
    let close = perspective(point3(-3.569m, 1.89m, 5.81m), point3(0m, 1.385m, -0.121m), 46deg)
    let aloft = perspective(point3(-10.673m, 10.007m, 15.94m), point3(-0.924m, 3.53m, -1.398m), 44deg)
    return downbeat(at).moveView(close.rolled(-2deg), aloft, "linear").travelingWith("ferry")
        .withLamp(point3(-1.051m, 4.566m, -22.63m), quayLight, 29.12, 8.891m)
        .withLamp(point3(4.496m, 5.37m, -24.873m), quayLight, 23.651, 8.947m)
}

video SecondBell {
    let west = passage.events<Toll>().occurrence(0).time
    let arch = passage.events<Toll>().occurrence(1).time
    let land = passage.events<Arrived>().exactlyOne().time
    let cut = compose([
        waterline(arch).shot("paddle"), firstBell(west).shot("buoy"),
        secondBell(arch).shot("bridge"), towerQuay(land).shot("quay")
    ])
    let surge = noiseBand(445, 1420ms, 336, q = 0.71, seed = 17, attack = 243ms, release = 673ms)
    let pickup = tune(120, [note("D3", 0.75), note("A3", 0.25), note("E4", 1)], "sine")
    sequence [
        cut.score(surge, 0s, 0.347).score(pickup, 0s, 0.219, -0.131)
            .score(BellEast, 500ms, 0.406, 0.297).audioGain(1, fadeOut = 149ms)
    ]
}
export SecondBell to "film/second-bell.mp4" at 24fps
