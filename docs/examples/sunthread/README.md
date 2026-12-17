# Sunthread

Skim the Meridian line at sunset. Bank through six light curtains in 240 metres, threading the centre of each to buy more jet time. The glider, sunset, buildings, instruments and soundtrack are all made in Riffglass.

## Play

From the repository root after `npm ci --ignore-scripts`, run

```sh
cd docs/examples/sunthread
node ../../../bin/riffglass.mjs build
```

Open `build/play/sunthread.html` from disk and choose **Launch**. The same build exports the Nettle glider to `build/models/nettle.glb`.

| Key | Flight control |
| --- | --- |
| ← and → | Lean into a turn. Release early to let the ship straighten out. |
| ↑ | Throttle towards 24.5 m/s. Hands off, cruise towards 20 m/s. |
| ↓ | Brake towards 13 m/s and cut the jets. |
| Space | Spend one cell per tick to accelerate towards 34 m/s. |
| Escape | Pause, adjust the controls or save the input recording. |

The orange cursor tracks your glider. Keep it inside the mint band as the centre passes through each arch. A clear within 2.01 m of centre adds 12 cells. A bullseye within 0.47 m adds 22 instead. You launch with 26 and can store 48. At 24 ticks per second, a full charge buys two seconds.

A missed curtain costs 1.50 s and cuts speed to 74%. The side rails are solid. A scrape costs 0.75 s and cuts speed to 58%. Leaning against a rail incurs one penalty until you move away. Impacts never drop the ship below braking speed. The clock stops at the final curtain, interpolating between ticks and adding penalties before rounding.

| Medal | Qualifying total |
| --- | --- |
| Gold | At most 9 s, all six curtains cleared, no scrapes |
| Silver | At most 11 s |
| Bronze | At most 15 s |

## Cut the film

In this directory, capture the supplied [route](route.json), then try a frame and the mix.

```sh
node ../../../bin/riffglass.mjs capture Sunthread --input route.json --out takes/dash.take --compact
node ../../../bin/riffglass.mjs render LastLight --check
node ../../../bin/riffglass.mjs render LastLight --frame 29 --size 960x540 --spatial 2
node ../../../bin/riffglass.mjs render LastLight --audio-only --loudness=-16
```

To verify the take, run `node ../../../bin/riffglass.mjs replay Sunthread` followed by the `.replay.json` path printed by capture. To fly your own line, download a finished run from the game and substitute its filename for `route.json`. Let the coast and medal screen play out. The edit needs the third curtain event and the finish event, including 1.25 s of motion after crossing. The moving cameras follow Nettle and were composed for the supplied run.

**Last Light** is three six-beat shots at 144 BPM. The edit runs 7.5 s at 24 fps, with 180 frames and 360,000 stereo sample frames at 48 kHz. Its `circuit` bus follows the race, while `pulse` keeps the kick, clap and hi-hat on a continuous clock.

| Shot | Output frames | Source window |
| --- | --- | --- |
| `ignition` | 0–59 | First 2.5 s, starting behind the jets |
| `slalom` | 60–119 | 1.25 s either side of curtain three, looking back into the course |
| `home` | 120–179 | 1.25 s either side of the finish, swinging from overhead to the bow |

The cuts use `event.timeAt(event.fraction)` to place the two crossings at frames 90 and 150. A framing check at 640×360 flagged none of the 60 sampled frames with a 3% margin. Run `node ../../../bin/riffglass.mjs framing LastLight --subject nettle --margin 0.03 --stride 3` to repeat that check.

With FFmpeg installed, render the full film to `build/film/last-light.mp4` using

```sh
node ../../../bin/riffglass.mjs render LastLight --size 960x540 --spatial 2 --loudness=-16
```

## Inside the course

[nettle.rg](nettle.rg) lofts the hull, fins, glass canopy and vector jets. [district.rg](district.rg) builds the sky and a constant list of 1,037 named rigid props. [main.rg](main.rg) supplies the flight system, music, camera, HUD and cut. The scene adds the district with `.withInstances(district)`. At launch 16 distinct meshes expand to 1,038 objects, 3,419 placed parts and 72,736 triangles. Firing adds one exhaust object.

The supplied run lasts 221 ticks, including 36 for the coast. It crosses on ticks 32, 62, 93, 123, 154 and 185 with six bullseyes, zero scrapes and a Gold time of 7.67 s. The 19 input commands count ticks from one. Output frames start at zero.

For a slower collision check, hold ↓ and ← for 40 ticks, then repeat 1 tick of ↓ and → followed by 4 ticks of ↓ and ← until the finish. The measured run finished on tick 441 with 81 distinct scrapes and six misses, for 88.12 s including penalties. With the 36 coast ticks it took 477 ticks. Holding ↑ and → continuously instead produced one long scrape, six misses and 19.95 s over 281 ticks including the coast.

The 13 m/s floor guarantees at least 542 mm of forward travel per racing tick on the integer collision grid. Even at that minimum the crossing takes at most 443 ticks. Counting the opening state and the coast gives at most 480 poses × 1,039 objects, or 498,720 rows in the take.
