# Direct a reading with facial coefficients

Give [read.py](read.py) a private JSON track and a calibration for one rig.
It blends the selected movements into the existing Riffglass curves. The
browser and offline renderer play the same generated `main.rg`. Playback
uses no model, network connection or external animation clock.

## Try it with Mara

Run the [presenter setup](README.md#make-your-first-shot) first. Use a fresh
directory. The fixture writes **synthetic** 30 Hz signals for brow lift,
jaw opening and left and right smile. They exercise retargeting and do
not predict speech. The native alignment still drives articulation.

```sh
export OPENBLAS_NUM_THREADS=1
p=benchmarks/presenter
ref=$p/portrait/fixtures/mara
m=../mara-expressions
mkdir "$m"
python3 -B "$p/reconstruct.py" "$ref/mara.png" "$ref/landmarks.json" "$m/identity" --orbital-support
python3 -B "$p/delivery.py" "$m/voice-a" --line "Maybe Bob prefers blue."
python3 -B "$p/delivery.py" "$m/voice-b" --line "We were really early."

for line in a b; do
  python3 -B "$p/check_expressions.py" fixture "$m/identity" "$m/voice-$line" "$m/input-$line"
  python3 -B "$p/read.py" "$p/lines/mara-$line.rg" "$m/$line" \
    --identity "$m/identity" --speech "$m/voice-$line" --short-vowels --labiodental --tongue-lift \
    --expressions "$m/input-$line/track.json" --expression-map "$m/input-$line/map.json"
done
```

Open the generated players by following [web/README.md](web/README.md).
To check the inputs before building, replace the output folder with
`--check`. Without `--speech`, this check reports `audioChecked: false`.
A build always checks the SHA-256 of the actual five-second mono WAV,
including its header, against the track and alignment. Any change to
the spoken line or recording requires a matching track.

## Bring an authorized track

Keep the two JSON files outside the project. Use a public version label
for `sourceModel`. Use the exact WAV digest recorded in `speech.json`.

```json
{
  "names": ["jawOpen", "mouthSmileLeft", "mouthSmileRight"],
  "metadata": {
    "fps": 30,
    "sourceModel": "my-exporter@7",
    "audioSha256": "<64 lowercase hex digits>"
  },
  "frames": [
    {"time": 0.0, "weights": [0.2, 0.03, 0.04]},
    {"time": 0.033, "weights": [0.4, 0.05, 0.06]}
  ]
}
```

Supply every frame. The two rows above only illustrate the format.
Each row has one finite weight per unique channel, in the original order.
Supply strictly increasing `time` values in seconds on every row or omit
all of them and supply positive `fps`. Explicit timestamps take precedence.
The importer evaluates linearly between samples and holds each endpoint
outside the source range. It never loops. A positive `offsetSeconds`
delays the track. Frame 1 at 24 fps samples position 1.25 in a uniform
30 fps source. Frame 12 samples position 15.

```json
{
  "format": "riffglass.expression-map/v1",
  "rig": "stock:mira",
  "offsetSeconds": 0,
  "mix": 0.25,
  "calibration": {
    "open": [["jawOpen"], 0.05, 0.75, 0.63],
    "smile": [["mouthSmileLeft", "mouthSmileRight"], 0.04, 0.80, 0.42]
  }
}
```

- Set `rig` to `stock:mira`, `stock:ines` or `portrait:` followed by the
  full `sha256` from the fitted cache's `identity.json`.
- Each row lists source names, measured neutral, measured peak and desired
  native peak in (0, 1]. The importer averages the named channels, remaps
  the result linearly and clamps to the calibrated native interval. `mix`
  is the imported fraction in (0, 1], default 0.25. The numbers here are
  illustrative. Check aperture, teeth and lip corners on your own rig.
- If a source exporter omits `sourceModel`, `audioSha256` or `fps`, supply
  them in the map with `sourceSha256`, the digest of the original track file.
  Conflicting declarations fail. A digest binds inputs to each other. It
  cannot establish who generated the weights or whether they match speech.
- Use regular UTF-8 JSON files up to 2 MiB for the track and 64 KiB for
  the map. Maximums are 65,536 frames, 256 channels and 128 printable
  characters per label. Keep personal details and file paths out of labels.

[expression_track.py](expression_track.py) preserves the exact bytes,
timestamps, signed weights and original left and right channels in memory.
`read_track(path).at(t)` samples any time in seconds. For standalone
resampling, `track.frames(120, fps=24, contacts=[(1/30, ["jawOpen"])])`
pins a known value to its nearest visible frame, resolving ties forward.
Conflicting pins on the same channel and frame fail. The presenter uses
its own verified speech intervals for closure.

## Boundaries and editing

Both `read.py` and `build.py` accept the paired options. Imports enable
independent cheeks and contact and eye probes. Only `open`, `round`, `wide`,
`smile` and `brow` are mappable. The original blink, gaze, cheek, head,
breath and closure curves keep their timing. Lip targets taper with
pressure and reach zero through every complete M, B or P seal. Tongue
and lower lip corrections use the blended jaw and contact curves.

Keys use whole milliseconds for the words editor. A narrow peak falling
between ticks can occupy both adjacent milliseconds. Each control fits
at most 128 keys. Inspect `performance.json` under
`expressions.mapping.<control>.maxFitError` for the largest absolute
weight error measured at 24 fps frame starts and sampled fitting knots.
Very rapid changes between samples can be lost.

The project records model and channel labels, hashes of the original
JSON, map, time vector, audio, alignment and facial meshes, plus the
resolved calibration and timing. Keep the original files privately to
recover every coefficient. The player receives evaluated motion. The
project never copies raw samples, extra metadata fields or input paths.

A comment in `main.rg` binds the receipt to the mapped, blink, gaze and
seal curves. The timing and sequence checks reject stale bindings.
Caption edits remain valid. Editing a mapped brow with the words editor
invalidates that receipt. Leave `brow` unmapped to author word accents,
or adjust the source track and rebuild. No third-party model or audio
weights are bundled. Check the rights for any external inputs separately.

The [LAM WebRender study](WEB-RENDER.md) checks sparse morphs and a real
coefficient file, including timestamps between SDK frames. Channel names must
be matched explicitly. No source slot matches the mesh by index in that fixture.

## Compare a control and its imported motion

Use the same cache, line, WAV and direction. This script checks geometry
and weights in SDK captures, independently of the player.

```sh
for line in a b; do
  python3 -B "$p/read.py" "$p/lines/mara-$line.rg" "$m/control-$line" \
    --identity "$m/identity" --speech "$m/voice-$line" --short-vowels --labiodental --tongue-lift --no-player
  for take in "$line" "control-$line"; do
    node --max-old-space-size=1768 "$p/cycles/sample.mjs" . "$m/$take/project" Mira 540 960 1 > "$m/$take.bin"
  done
  python3 -B "$p/check_expressions.py" compare "$m/control-$line/project" "$m/control-$line.bin" \
    "$m/$line/project" "$m/$line.bin"
  python3 -B "$p/cycles/check_clearance.py" "$m/$line.bin"
done
python3 -B "$p/validate_portrait.py" "$m/a/project" "$m/b/project" --identity "$m/identity" \
  --capture "$m/a.bin" --other-capture "$m/b.bin"
(cd "$p" && python3 -B -m unittest test_expression_track)
```

A Linux CPU run with the 1024 px Mara cache `6d86a4c47f4b…` and
`synthetic@1` at 18% mix measured the following maximum per-vertex
distances from each control across all 120 SDK frames.

| Line | Face | Brows | Oral | Sealed frames | Blinks | Clearance intervals |
| --- | ---: | ---: | ---: | ---: | --- | ---: |
| Maybe Bob prefers blue. | 2.436 mm | 0.438 mm | 1.512 mm | 9 | 5, 54 | 483 |
| We were really early. | 1.302 mm | 0.458 mm | 0.560 mm | 0 | 5, 43 | 424 |

All six model hashes, camera poses, unmapped weights and eye, hair and
outfit positions matched each control. All six bilabial contacts on
the first line survived. Both captures passed the 0.01 mm clearance
check and 62 combined seek evaluations. Maximum ordinary gaze error
was 1.085° or less. These checks measure motion and geometry.
Perceived realism and the quality of learned motion remain untested here.
