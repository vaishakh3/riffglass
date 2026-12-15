# Aphelion

Play a three-shot game of carom. Your completed game becomes **Eclipse**, a 13-second short with fourteen cameras and an original score. The cameras follow the rails you hit, even if you find a different way across the table.

![The final shot in Aphelion. The dotted path runs from the ivory Moon to the lower rail, the upper rail and the amber Sun.](guide.jpg)

[Watch Eclipse in 1080p](../../benchmarks/films/Eclipse.mp4) · [Frame and audio comparison](../../benchmarks/films/Eclipse.json) · [Source used for this edition](https://github.com/vaishakh3/riffglass/tree/be48e7cc443fb281026e1c5f7b4a63e89c76bb44/docs/examples/aphelion)

The cameras in this edition follow the supplied recording. Each frame combines four samples across a 108° shutter. The decode retained all 312 frames, with mean SSIM 0.993401 against the original pictures. The 48 kHz stereo track measures −16.02 LUFS with a −1.39 dBTP peak.

## Play

With Node.js 22 or newer, start at the repository root.

```sh
npm ci --ignore-scripts
cd docs/examples/aphelion
node ../../../bin/riffglass.mjs build Aphelion
```

Open `build/play/aphelion.html` offline. Send the ivory Moon into the amber Sun. Go **directly** on the first shot, off **one rail** on the second and off **two rails** on the third. Only the Moon’s banks before first contact count. Each eclipse earns 1,000 points. A miss costs 100 and leaves the angle set for another try.

Drag on the table or steer with **← →**. Hold **↑** as you turn for ⅛° steps. The two outer buttons nudge by ½°. Tap **Strike** or press **Space** to launch. Each dot predicts where the center will be one tick later. Look for a mint square at the Sun.

## Film the three hits

Finish a game, open **Saves & recording** and download the inputs. Put that JSON file here and substitute its name for `route.json` below. The supplied [route](route.json) works immediately. Your recording needs the same game build, starting from the beginning, through the result screen. The [recording limits](../../language.md#pointer-input) apply.

```sh
node ../../../bin/riffglass.mjs capture Aphelion --input route.json --out takes/orbit.take --compact
node ../../../bin/riffglass.mjs render Eclipse --audio-only --stems
node ../../../bin/riffglass.mjs render Eclipse --shot meet --renderer webgl --preset proxy
```

For the full film, install Chromium and FFmpeg. If needed, add `--chrome /path/to/chrome`.

```sh
node ../../../bin/riffglass.mjs render Eclipse --preset 1080p --renderer webgl \
  --temporal 4 --shutter 108 --stems --loudness=-16
```

Find the MP4, 48 kHz stereo mix and seven stems under `build/film`. Solo `ivory` to hear the recorded game slowing down. Add `wood` for the short attack on each impact. The other stems are `felt`, `piano`, `strings`, `glass` and `room`.

| Listen for | Frame at 24 fps, counting from zero | What the edit does |
| --- | --- | --- |
| First eclipse | 66 | The eye swings across the contact normal so both balls stay in view. |
| One bank | 108 | The camera looks in from the rail that the player chose. |
| Second eclipse | 150 | A second chord answers the strike. |
| Two banks | 189 and 225 | The eye follows the Moon between the rails, independent of its spin. |
| Last eclipse | 264 | The camera pulls back as the two balls separate. |

## Inside the project

- [The table](table.rg) builds mahogany, cloth, inlay and enamel from fields. Build `Case`, `Moon` and `Sun` to get three separate GLBs under `build/models`. The compass and lettering are separate objects in the scene.
- [The game](main.rg) uses the same [rolling sphere solver](../../collision.md#rolling-spheres) for aiming and play. The cloth adds rolling resistance. The rails use a different bounce and friction.
- In [the edit](main.rg), `pathOf` finds the final release and successful hit for each rack. `timeAt` resolves the impact within a tick. `fitDuration` fits the paths to the music. In each close-up, 100 ms of actual play lasts a full second.
- [The tests](../../../test/aphelion.test.mjs) check save and resume, the guide, frame margins, the contact points, stereo timing, the export and an alternate game with a miss. Run `node --test test/aphelion.test.mjs` from the repository root.

To try every ⅛° angle, run `node benchmarks/aphelion.mjs` from the repository root. It checks each rack independently, then combines the winning shots into full games. It checks the required balls at half-frame intervals and immediately before cuts. Each check projects the silhouette of a sphere and traces a ray to its center through the table geometry. The [recorded sweep](../../benchmarks/aphelion.json) found 519 winning angles in 8,640 attempts. In 257 games it checked 119,140 camera samples and 180,093 clear sightlines. The tightest margin was 3.42% at the start of `meet`. Dragging can select intermediate angles.

For a browser check, set `RIFFGLASS_CHROME` to Chromium and run `node benchmarks/tidemark-play.mjs --aphelion --input touch`. It taps the table and the Strike button offline, downloads the inputs, compares Web Audio buffers and replays the game. Add `--webgpu` for the WebGPU path or replace `touch` with `mouse` to aim with a mouse and launch with Space. The browser clock is controlled, so this does not measure frame rate.

## Try another cut

[Periapsis](CUT.md) plays the same winning game in eight seconds. Watch the opening cushion strike return from above in the final rack. [Watch in landscape](../../benchmarks/demos/aphelion/Periapsis.mp4) or [watch in portrait](../../benchmarks/demos/aphelion/PeriapsisPortrait.mp4).
