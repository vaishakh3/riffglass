# Mix a film and deliver stems

Route dialogue, music, and effects to named buses in film source. Every delivery uses the same 48 kHz stereo sample clock for the master and stems.

## Route clips and automate levels

In this example, `dialogueWav` and `musicWav` are pinned `Media` inputs returned by `riffglass ingest`. [Import and pin media](media.md)

```riffglass excerpt=examples/audio-mix.rg
video Mix {
  let dialogue = audioBus("dialogue")
  let music = audioBus("music", gain = 0.3)
  let shot = card("RIFFGLASS", "The first signal", 3s)
  let voiced = shot.narrate(dialogueWav, at = 0s, bus = dialogue).audioAutomation([
    audioKey(0s, gain = 0.4, pan = -0.5),
    audioKey(2s)
  ])
  sequence [voiced.narrate(musicWav, at = 0s, bus = music)]
}

export Mix to "film/mix.mp4" at 24fps
```

`.narrate(..., bus = dialogue)` routes just that narration. `.withAudioBus(effects)` routes the wrapped clip's audio, including footage and recorded gameplay. Explicit narration routes and routing on inner clips take precedence. Unrouted sources feed `direct`. Bus names start with a lowercase letter and use up to 24 lowercase letters, digits, or hyphens. An edit supports up to 16 named buses. Reusing a bus name requires identical fader settings. `master` and `direct` are reserved.

Use `.audioGain` for a fixed level or fade. `.audioAutomation` accepts up to 64 strictly increasing `audioKey` times within the wrapped clip. Between keys, gain and stereo balance interpolate linearly. The endpoint values hold outside the keyed interval. An outer narration layer, such as music in the example, has its own level. Edits carry the envelopes through trims and retiming on the same clock as the picture.

Gain is a multiplier from 0 to 4. Pan is stereo balance from −1 to 1. At zero both channels retain their level. At −1 only the left channel remains, and at 1 only the right remains. Source gain, automation, and bus faders combine before summing channels. Export quantizes each resulting track independently to signed 16-bit PCM with hard clipping. Summing exported stems can differ from the master because of quantization and clipping.

## Follow a moving source

A car approaches on the left and passes the camera on the right. Attach the engine note to the car once. Moving the camera changes where you hear it.

```riffglass
const mic = perspective(point3(0m, 1m, 0m), point3(0m, 1m, -4m), 53deg)
const car = object3d("car", box(2m, 0.8m, 1m), point3(-9m, 1m, -4m)).motion([
    poseKey(0s, point3(-9m, 1m, -4m)), poseKey(2s, point3(9m, 1m, -4m))
])
const street = sceneShot(scene3d([car], mic), 2s)
video Pass {
    sequence [street.scoreAt(tone(135, 2s, 81), "car", 9m, gain = 0.6, bus = audioBus("motor"))]
}
export Pass to "pass.mp4" at 24fps
```

At one second the car is centered, four meters from the camera. Both channels get `0.6 × (1 − 4/9)` of the signal. Outside nine meters the car is silent. Balance follows the direction to the source projected onto the camera’s right axis. A source at the eye has full gain and zero pan. The pitch sweep above comes from `tone`. There is no automatic Doppler shift, occlusion or room simulation.

Use `scoreAt` on one 3D shot, a stage take or an edit. On a composite, the source and camera come from the base track. To listen from an overlay, score the overlay first and enable `sound = true` on it. A hidden model retains its position. A missing source goes silent until it reappears. If it never appears during an audible cue, the compiler reports `RG440`.

The mixer samples world transforms at 120 Hz on the edited clock and interpolates gain and balance for each PCM sample. At a cut the old level holds until the cut, then glides to the new one within 1/120 s. Fades, automation, trims and stem routing work as for `score`. The 131,072-key tracking budget covers all moving cues, including endpoints and cut boundaries.

Hear this in [Counterlight](examples/counterlight/). The bird has its own `flight` stem, while harp, strings and echo keep separate faders.

## Animate from the mix

Use `audioLevels(clip, bus = "master", attack = 25ms, release = 180ms, lowHz = 0, highHz = 24000)` inside a video to drive a needle, a light or a camera move. This example measures the low end twice per film frame. The ball moves on the bass hits while a higher note rings between them.

```riffglass
const centre = point3(0m, 0m, 0m)
const front = perspective(point3(0m, 0.62m, 4m), point3(0m, 0.4m, 0m), 32deg)

video LowEnd {
    let beat = tone(122, 340ms, 54)
    let song = card("", "", 2s).score(beat).score(beat, 1s)
        .score(tone(2500, 440ms), 500ms).score(tone(2500, 440ms), 1500ms)
    let bass = audioLevels(song, highHz = 220, attack = 8ms, release = 130ms)
    var keys: List<PoseKey> = []
    for i in range(101) {
        let t = 20ms * i
        keys = keys.append(poseKey(t, point3(0m, 2m * bass.at(t), 0m)))
    }
    let ball = object3d("pulse", sphere(0.18m).smooth().paint("#e6a454"), centre).motion(keys)
    let scene = scene3d([ball], front).lit(point3(2m, 3m, 4m))
    sequence [sceneShot(scene, 2s).overlay(song, 0s, opacity = 0, sound = true)]
}
export LowEnd to "low.mp4" at 25fps
```

Measure once and reuse the resulting `AudioLevels`. `levels.at(t)` returns linear amplitude, which can exceed 1 on a hot mix. `levels.db(t)` returns dBFS with a floor of −120. Time starts at zero on the clip you pass in and includes the end. Reads before or after that interval produce `RG440`. Measurements stay fixed when you seek or render frames out of order.

- Choose the full mix, `"direct"` for unrouted cues, or the exact name of an audible bus. The signal includes edits, playback speed, spatial panning, bus gain, fades and automation. Delivery normalization, limiting and quantization happen later. Apply the same clip to the picture to keep the sound in sync.
- The detector uses the trailing 10 ms of stereo RMS energy at 48 kHz. It starts in silence and updates at each completed millisecond and at the clip end. Attack and release are exponential time constants from 0 to 5 seconds. Zero tracks the window immediately. Channels with opposite polarity still register.
- Each active edge applies a second-order Butterworth filter per channel. Use 0 and 24000 Hz to disable the low and high cutoffs respectively. Active cutoffs run from 1 through 23999 Hz with at least 1 Hz between edges.
- Measure up to five minutes per clip, subject to the shared evaluation budget. Trim first for a long or dense score. A motion track accepts up to 512 pose keys. Use wider key spacing for long moves. [Stereo, band and timing tests](../test/audio-levels.test.mjs)

[Runout](examples/runout/) samples the music and record noise every 30 ms. A spring and damper turn those levels into a physical meter motion. The motor, click of the lift and room sound join the mix after measurement, so starting the turntable leaves the needle at rest.

## Export and verify

```sh
riffglass init stage-mix --template stage
cd stage-mix
riffglass capture DockingBay --input solve.json
riffglass render DockReview --audio-only --stems --range 12:18 --json
```

The Dock Review window covers `[24000, 36000)` and writes 12,000 stereo sample frames to both master and `effects`. Its two exposed sample peaks are **−13.47 dBFS left** and **−11.56 dBFS right**, with no clipped samples. Because this window has one route, both WAV files match byte for byte.

Omit `--range` for the entire edit. Omit `--audio-only` for an MP4, PCM master, and PCM stems. Add `--png-only` for a full PNG sequence and WAV delivery. The JSON lists `audio`, `stems`, and `manifest`. The manifest records absolute sample bounds, active buses, and the hashes and measurements for each output. Reruns verify the hashes before reusing a delivery. In Studio, select **WAV master and stems** from **Delivery** after choosing a film with audio routes. The completed job lists each WAV path. [Studio workflow](studio.md#preview-and-delivery)

`meters.master` and `meters.stems` report left and right `samplePeak` in linear amplitude, `peakDbfs` with `null` for silence, and `clippedSamples` before PCM saturation.

`truePeakDbtp` is the highest level the written sound reaches on or between its samples, left and right, in dBTP, with `null` for silence. A player rebuilds the sound between samples, where it can stand up to 3 dB above every sample, so a delivery asked to stay under -1 dBTP is judged by this figure and not by `peakDbfs`. It is measured at four times the sample rate as ITU-R BS.1770-4 describes, and reads test tones up to 15 kHz within 0.25 dB. The `--loudness` gain and limiter hold this figure, not only the samples, at -1 dBTP.

`loudnessLufs` is the programme loudness of the written sound, measured as ITU-R BS.1770-4 describes (both channels weighed as hearing does, 0.4 s blocks, quiet stretches left out). It is `null` for silence or less than 0.4 s. Without `--json` the render prints it on its own line, for example `sound · -16.2 LUFS, peak -1.3 dBFS`. Streaming services commonly ask for about -14 LUFS and broadcast for -23.

`--loudness <LUFS>` (from -40 to -5, in steps of 0.1) brings the film to that level. Riffglass measures the whole film once and applies one gain to the master, the MP4's sound and every stem, so a range or a shot delivered alone sounds as it does in the film. Where that gain would carry a peak, on or between samples, past -1 dBTP, a limiter turns the peak down, easing over 20 ms each side, by at most 6 dB; the stems are turned down with the master, so they still sum to it. `meters.loudness` reports `targetLufs`, `measuredLufs` before the gain, `gainDb`, `limiterDb` (the most the limiter takes off, 0 when it is not used), and `limited` when the target was still not reached. In Studio, **Sound level** under Delivery chooses -14, -16 or -23 LUFS, and each finished delivery in the job list shows its loudness and peak.

At 30000/1001 fps the conformance test trims and retimes a layered mix, renders ranges in reverse order, and compares their concatenated WAV payloads with the complete master and all four stems byte for byte. It also probes an AAC-LC delivery. The container's audio stream starts at zero and its initial packet carries encoder priming covered by FFmpeg's skip-samples metadata. The WAV and `mix.sampleRange` carry the authored samples directly. [Conformance test](../test/audio-bus.test.mjs) · [FFmpeg packet side data](https://www.ffmpeg.org/doxygen/trunk/group__lavc__packet__side__data.html)

## Read or render a mix over MCP

Use `riffglass_check` with the film target to discover `audioBuses`. Use `riffglass_audio_peaks` with an optional `bus` for a waveform of the first 30 seconds. `riffglass_audio_meter` accepts the selected `bus`, a `startSample` and a `sampleCount` of up to 1,440,000, and the inspected `fingerprint` to catch source changes. Omit `bus` to meter the master. With jobs enabled, `riffglass_job_start` takes a render operation with `stems: true`. `riffglass_job_wait` returns output paths and verified resource links for files within the attachment budget. [MCP job protocol](mcp.md#build-import-capture-and-render)
