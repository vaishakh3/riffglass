# One direction, two speaking characters

What has to change when another character reads a line? We built ten five-second projects with [the presenter generator](../../../benchmarks/presenter/). They used two fictional adults, two local stock-voice recordings, two camera positions and the measured and casual deliveries. Every project went through CLI checking and geometry probes. No manual refit was needed between builds.

## Results

| Read | Camera | Motion | Blinks at frames | Largest gaze error | Frames with full lip seal |
| --- | --- | --- | --- | ---: | ---: |
| Smile | Studio | Casual | 41, 97 | 0.808° | 7 |
| Question | Studio | Casual | 59, 100 | 0.931° | 7 |
| Smile | Phone | Casual | 41, 97 | 0.802° | 7 |
| Question | Phone | Casual | 59, 100 | 0.928° | 7 |
| Question | Phone | Measured | 59, 100 | 1.209° | 7 |

Each row matched for both performers. The eye measurement tests the two pupil axes against the camera while at least half the normal eye opening is visible. The closed frames had no visible gap or teeth in the sampled projection. The two characters share the eye-fitting method and timing, so these are five pairs of checks. [Raw hashes and measurements](cast.json) include each program, audio file, GLB and set of hair guides.

* Replacing the speech changed the recorded audio and `main.rg`. All six GLBs and the guides stayed byte-identical within each of the four performer and camera combinations.
* Switching to the nearer camera changed the eye GLB for convergence. The other five GLBs, guides and narration stayed identical.
* With the same line, movement and lens, switching performers kept `main.rg` byte-identical. Mira’s knitted outfit and updo take 113,152 triangles including the head. Inés’s jacket and bob take 151,822.
* The measured and casual question used the same assets, lens and speech. Their direction keys differ.

We also ran [the SDK preview](../../../benchmarks/presenter/check.mjs) on the two casual phone shots. Turning Smile from one to zero, at 144 × 256, changed 3,271 pixels in Mira’s held smile and 3,218 in Inés’s at frame 104. The first sampled sealed frame changed zero pixels in each (27 and 10). Returning to frame 104 out of order reproduced its original RGBA hash. Both native stereo mixes reproduced the 240,000 narration samples on each channel. The six input models in each take passed the glTF validator. See [Mira’s check](mira-phone.json) and [Inés’s check](ines-phone.json).

The probes test projected geometry, timing and edit isolation. They do not measure perceived realism, attention or acting. No human ratings were collected. These new results use different sculpts, clothing, audio edits and lighting from the [first two takes](README.md). Keep the earlier measurements tied to their original code.

## Reproduce

Use the [listed dependencies](../../../benchmarks/presenter/). We used Node 24.22.3 and Python 3.12 on Linux x64 with Debian’s CMU Flite US SLT. Library and voice versions can change bytes. Run in a fresh directory for outputs with space for temporary projects.

```sh
p=benchmarks/presenter
python3 "$p/check_cast.py" > cast.json
python3 "$p/delivery.py" ../smile --emphasis smile --pause-after Mira=100
python3 "$p/delivery.py" ../question --line "Be honest. Would you keep this take, or try one more?" \
  --emphasis keep --pause-after take=120
python3 "$p/build.py" ../mira-phone --performer mira --camera phone --delivery casual --probe --speech ../smile
python3 "$p/build.py" ../ines-phone --performer ines --camera phone --delivery casual --probe --speech ../question
for actor in mira ines
do
  node --expose-gc --max-old-space-size=1768 "$p/check.mjs" "../$actor-phone" --preview > "$actor-phone.json"
done
```

The optional candid direction tests intentional off-lens gaze separately. It is excluded from this lens-contact table. See [the planned direction and how to verify it](../../../benchmarks/presenter/CUES.md#a-glance-between-phrases).
