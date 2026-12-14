// Half a turn between strokes. The rush of air peaks at the fast part
// of each sweep, 75 ms after the wing reverses at the top or bottom.
fn wingbeats(film: Clip) -> Clip {
    let flight = audioBus("flight")
    var mix = film
    for turn in range(27) {
        let start = 300ms * turn
        let down = noiseBand(1270, 165ms, 297, q = 0.93, seed = 503 + turn, attack = 73ms, release = 92ms)
        let up = noiseBand(420, 141ms, 1820, q = 0.67, seed = 891 + turn, attack = 67ms, release = 74ms)
        mix = mix.scoreAt(down, "glint", 9m, start, 0.257, flight)
            .scoreAt(up, "glint", 9m, start + 150ms, 0.151, flight)
    }
    return mix
}

// The second string in each pair beats very gently against the first.
fn bow(film: Clip, at: Time, pitch: String, length: Time, level: Float, pan: Float) -> Clip {
    let string = resonate(pitch, length, [
        overtone(1, 1, 3s), overtone(1.004, 0.61, 2.6s), overtone(2, 0.34, 1.8s),
        overtone(3.002, 0.18, 1.23s), overtone(5, 0.08, 1.52s), overtone(7, 0.042, 1s)
    ], attack = 385ms, release = 911ms)
    return film.score(string, at, level, pan, audioBus("strings"))
}

fn pluck(film: Clip, at: Time, pitch: String, level: Float, pan: Float) -> Clip {
    let key = resonate(pitch, 1.92s, [
        overtone(1, 1, 504ms), overtone(2.004, 0.36, 211ms), overtone(3.07, 0.1, 146ms),
        overtone(5.38, 0.15, 92ms), overtone(8.2, 0.063, 37ms), overtone(11.1, 0.037, 20ms)
    ], attack = 6ms, release = 325ms)
    let echo = audioBus("echo")
    return film.score(key, at, level, pan, audioBus("harp"))
        .score(key, at + 151ms, level * 0.21, -pan * 0.73, echo)
        .score(key, at + 306ms, level * 0.098, pan * 0.82, echo)
}

pub fn soundtrack(film: Clip) -> Clip {
    var mix = wingbeats(film)
    mix = bow(mix, 0s, "D3", 2.77s, 0.172, -0.17)
    mix = bow(mix, 120ms, "A3", 3.03s, 0.115, 0.29)
    mix = bow(mix, 410ms, "E4", 2.92s, 0.078, -0.34)
    mix = pluck(mix, 35ms, "D5", 0.17, 0.19)
    mix = pluck(mix, 637ms, "A4", 0.119, -0.22)
    mix = pluck(mix, 937ms, "F#5", 0.156, 0.34)
    mix = pluck(mix, 1512ms, "E5", 0.117, -0.13)

    mix = bow(mix, 1.79s, "B2", 3.25s, 0.234, 0.01)
    mix = bow(mix, 1.94s, "F#3", 2.55s, 0.092, -0.31)
    mix = bow(mix, 2.48s, "D4", 2.36s, 0.094, 0.16)
    mix = pluck(mix, 2s, "B4", 0.207, 0.1)
    mix = pluck(mix, 2450ms, "D5", 0.105, -0.21)
    mix = pluck(mix, 2750ms, "F#5", 0.124, 0.24)
    mix = pluck(mix, 3.33s, "A5", 0.22, -0.17)
    mix = pluck(mix, 3.445s, "B5", 0.082, 0.29)

    // Reveal the reflected answer. Its melody moves left as the
    // camera pulls back and the bird's own sound recedes on the right.
    mix = bow(mix, 3.95s, "G2", 3.22s, 0.244, -0.03)
    mix = bow(mix, 4.05s, "D3", 3.71s, 0.115, 0.36)
    mix = bow(mix, 4.25s, "A3", 3.58s, 0.11, -0.45)
    mix = pluck(mix, 4.25s, "G4", 0.214, 0.33)
    mix = pluck(mix, 4.55s, "D5", 0.125, 0.09)
    mix = pluck(mix, 4.85s, "A5", 0.139, -0.24)
    mix = pluck(mix, 5.29s, "F#5", 0.106, -0.38)
    mix = pluck(mix, 5.83s, "E5", 0.173, -0.48)
    mix = bow(mix, 5.86s, "D2", 2.14s, 0.242, 0)
    mix = bow(mix, 6.16s, "F#3", 1.84s, 0.1, 0.28)
    mix = pluck(mix, 6.62s, "D4", 0.221, 0.16)
    mix = pluck(mix, 6.72s, "A4", 0.119, -0.13)
    mix = pluck(mix, 6.78s, "D5", 0.142, -0.31)
    mix = pluck(mix, 6.94s, "E6", 0.052, 0.32)
    // A small glass harmonic answers from each side of the stage.
    let dew = resonate("D6", 1.57s, [
        overtone(1, 1, 398ms), overtone(1.999, 0.28, 283ms), overtone(2.63, 0.081, 68ms),
        overtone(4.69, 0.054, 37ms), overtone(6.13, 0.013, 15ms)
    ], attack = 9ms, release = 311ms)
    mix = mix.scoreAt(dew, "hibiscus", 7m, 3.32s, 0.133, audioBus("echo"))
        .scoreAt(dew, "mirror", 11m, 5.76s, 0.162, audioBus("echo"))
    return mix.audioGain(1, 34ms, 690ms)
}
