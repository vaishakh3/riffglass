// Two soft rushes each beat. Track the fast parts of the wing stroke.
// The forewing velocity extrema are 142.5 ms and 243.7 ms after phase zero.
fn silk(film: Clip) -> Clip {
    var mix = film
    let rustle = audioBus("wings", 1.46)
    for i in range(32) {
        let phase = i * 250ms
        let softness = 0.82 + 0.18 * seeded(72, i)
        let lower = noiseBand(1540, 107ms, 362, q = 0.84, seed = 731 + i, attack = 49ms, release = 58ms)
        let upper = noiseBand(477, 94ms, 2180, q = 0.66, seed = 184 + i, attack = 42ms, release = 52ms)
        mix = mix.scoreAt(lower, "selene", 0.59m, phase + 94ms, 0.175 * softness, rustle)
            .scoreAt(upper, "selene", 0.59m, phase + 202ms, 0.109 * softness, rustle)
    }
    return mix
}

// The breeze arrives in the two channels at different times. Three
// insect calls answer one another through the gaps in the melody.
fn canopy(film: Clip) -> Clip {
    let trees = audioBus("canopy")
    var mix = film
    for i in range(3) {
        let t = i * 2.32s
        let leaves = noiseBand(610, 4.2s, 2350, 0.66, 2104 + i, 1.78s, 2.42s)
        let wind = noiseBand(392, 3.8s, 143, 0.72, 302 + i, 1.97s, 1.83s)
        mix = mix.score(leaves, t, 0.044, -0.73, trees)
            .score(wind, t + 371ms, 0.093, 0.67, trees)
    }
    for i in range(3) {
        let pan = 0.62 - 0.53 * i
        for j in range(4) {
            let song = resonate("A7", 56ms, [
                overtone(1, 1, 48ms), overtone(1.023, 0.75, 25ms), overtone(2.03, 0.27, 13ms)
            ], attack = 7ms, release = 24ms)
            let start = 342ms + i * 2703ms + j * 88ms
            mix = mix.score(song, start, 0.008 * (1 + 0.12 * j), pan, trees)
        }
    }
    return mix
}

fn reed(film: Clip, pitch: String, at: Time, duration: Time, gain: Float, pan: Float) -> Clip {
    let low = resonate(pitch, duration, [
        overtone(1, 1, 4s), overtone(0.997, 0.45, 3.17s), overtone(2.001, 0.22, 2.6s),
        overtone(3, 0.31, 2.38s), overtone(4.003, 0.072, 1.74s), overtone(5, 0.105, 1.4s)
    ], attack = 312ms, release = 809ms)
    return film.score(low, at, gain, pan, audioBus("reeds"))
}

// A felt mallet on a tine. The attack contains a short, high partial
// with an inharmonic second mode, followed by two softer reflections.
fn tine(film: Clip, pitch: String, at: Time, gain: Float, pan: Float) -> Clip {
    let bell = resonate(pitch, 2.26s, [
        overtone(1, 1, 510ms), overtone(1.002, 0.27, 1.12s), overtone(2, 0.16, 237ms),
        overtone(2.756, 0.43, 63ms), overtone(5.404, 0.21, 38ms), overtone(8.929, 0.062, 21ms)
    ], attack = 6ms, release = 514ms)
    let keys = audioBus("tines")
    return film.score(bell, at, gain, pan, keys)
        .score(bell, at + 189ms, gain * 0.187, -pan, keys)
        .score(bell, at + 378ms, gain * 0.079, pan * 0.74, keys)
}

pub fn dusk(film: Clip) -> Clip {
    var mix = canopy(silk(film))
    mix = reed(mix, "F#2", 0s, 2.99s, 0.207, -0.09)
    mix = reed(mix, "C#3", 163ms, 2.64s, 0.147, 0.28)
    mix = reed(mix, "A3", 665ms, 2.73s, 0.122, -0.29)
    mix = tine(mix, "C#5", 139ms, 0.106, -0.31)
    mix = tine(mix, "E5", 875ms, 0.176, 0.27)
    mix = tine(mix, "G#5", 1.25s, 0.12, 0.41)
    mix = tine(mix, "B4", 1.812s, 0.166, 0.29)
    mix = tine(mix, "A4", 2.188s, 0.091, 0.19)

    mix = reed(mix, "D2", 2.21s, 2.45s, 0.267, 0.01)
    mix = reed(mix, "A2", 2.31s, 2.65s, 0.132, -0.22)
    mix = reed(mix, "F#3", 2.52s, 2.19s, 0.114, 0.34)
    mix = tine(mix, "C#5", 2.5s, 0.221, 0.04)
    mix = tine(mix, "E5", 3.064s, 0.15, -0.29)
    mix = tine(mix, "A5", 3.25s, 0.111, -0.39)
    mix = tine(mix, "F#5", 3.821s, 0.092, -0.11)

    mix = reed(mix, "E2", 3.96s, 2.51s, 0.243, -0.08)
    mix = reed(mix, "B2", 4.09s, 2.39s, 0.153, 0.18)
    mix = reed(mix, "G#3", 4.17s, 2.47s, 0.119, -0.28)
    mix = tine(mix, "B4", 4.25s, 0.194, 0.16)
    mix = tine(mix, "F#5", 4.625s, 0.142, 0.32)
    mix = tine(mix, "E5", 5s, 0.119, 0.29)
    mix = tine(mix, "G#4", 5.568s, 0.154, 0.02)
    mix = reed(mix, "A2", 5.78s, 2.22s, 0.21, -0.27)
    mix = reed(mix, "E3", 6.02s, 1.98s, 0.162, 0.36)
    mix = tine(mix, "E4", 6.085s, 0.16, 0.11)
    mix = tine(mix, "C#5", 6.152s, 0.152, -0.23)
    mix = tine(mix, "E5", 6.223s, 0.106, 0.32)
    mix = tine(mix, "B5", 6.312s, 0.088, -0.37)
    return mix.audioGain(1, 25ms, 760ms)
}
