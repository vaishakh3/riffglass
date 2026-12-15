// Eight bars of lilting triple time. A beat is fifteen ticks at 30 Hz.
sound Bass = tune(120, [
    note("D3", 1.25), rest(0.25), note("A3", 0.5), note("E4", 0.75), rest(0.25),
    note("F#3", 1), note("B3", 0.5), rest(0.5), note("A3", 1),
    note("G2", 1.25), rest(0.25), note("D3", 0.5), note("A3", 0.75), rest(0.25),
    note("A2", 1), note("E3", 0.5), rest(0.5), note("C#4", 1),
    note("B2", 1.25), rest(0.25), note("F#3", 0.5), note("A3", 0.75), rest(0.25),
    note("G2", 1), note("D3", 0.5), rest(0.5), note("B3", 1),
    note("A2", 1), note("E3", 0.5), rest(0.25), note("A3", 0.75), rest(0.5),
    note("D3", 1.25), rest(1.75)
], "sine")

sound Koto = tune(120, [
    rest(0.5), note("A4", 0.25), note("D5", 0.75), note("E5", 0.5), note("F#5", 1),
    note("B4", 0.5), rest(0.5), note("D5", 0.25), note("A4", 0.75), rest(1),
    note("B4", 0.75), note("G4", 0.75), note("A4", 0.5), note("D5", 0.5), rest(0.5),
    note("C#5", 0.5), note("B4", 0.5), note("A4", 1), rest(1),
    rest(0.5), note("F#4", 0.25), note("A4", 0.75), note("B4", 0.5), note("D5", 1),
    note("E5", 0.5), rest(0.5), note("D5", 0.25), note("B4", 0.75), rest(1),
    note("C#5", 0.75), note("A4", 0.75), note("F#4", 0.5), note("E4", 0.5), rest(0.5),
    note("D4", 1.25), rest(1.75)
])

sound Reeds = tune(120, [
    note("F#4", 1.75), note("A4", 1.25), note("D4", 2), rest(1),
    note("G4", 1.75), note("B4", 1.25), note("E4", 2), rest(1),
    note("F#4", 1.75), note("D4", 1.25), note("G4", 2), rest(1),
    note("E4", 1.5), note("C#4", 1.25), rest(0.25), note("A3", 1.25), rest(1.75)
], "sine")

sound Surge = noiseBand(554, 1730ms, 922, q = 0.641, seed = 86, attack = 61ms, release = 121ms)

pub fn current(speed: Float, bells: Int, decay: Float) -> List<MusicLayer> {
    if decay <= 0 { return [] }
    let flow = abs(speed) / 5.83
    return [
        musicLayer(Bass, 0.318 * decay),
        musicLayer(Koto, 0.137 * decay),
        musicLayer(Reeds, (0.043 + bells * 0.026) * decay),
        musicLayer(Surge, (0.067 + flow * 0.299) * decay)
    ]
}

fn strike(note: String) -> Sound {
    return resonate(note, 1320ms, [
        overtone(1, 0.875, 312ms), overtone(2.046, 0.453, 192ms), overtone(3.117, 0.168, 237ms),
        overtone(5.86, 0.05, 131ms), overtone(6.33, 0.091, 58ms)
    ], attack = 2ms, release = 127ms)
}
pub sound BellWest = strike("D5")
pub sound BellEast = strike("A5")
pub sound BellNorth = strike("B5")
pub sound Landing = resonate("D4", 1582ms, [
    overtone(1, 0.87, 419ms), overtone(1.5, 0.546, 325ms), overtone(2, 0.33, 295ms),
    overtone(2.523, 0.265, 375ms), overtone(3.014, 0.215, 348ms), overtone(4.182, 0.187, 98ms)
], attack = 3ms, release = 124ms)
pub sound Fenders = noiseBand(794, 268ms, 164, q = 1.217, seed = 127, attack = 4ms, release = 186ms)
pub sound Whistle = tune(156, [note("A4", 0.55), note("D5", 0.923)], "sine")
