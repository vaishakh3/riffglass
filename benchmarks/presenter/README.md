# Direct a speaking presenter

Choose a performer, write one sentence and change the performance in Riffglass. Each build makes a five-second vertical video project with 120 frames, synchronized speech and six editable models. Both stock characters are fictional adults. The geometry starts from [CC0 MakeHuman head topology and expression data](source/). Code shapes the two identities and builds the eyes, mouth, complexion, hair and clothes. The stock reads need no source picture or video generator.

**[Fit a portrait once and direct two readings](PAIR.md)** with Mara, Nari or Simone. [Compare the fits and watch both films](../../docs/benchmarks/portrait/). The [reconstruction notes](PORTRAIT.md) cover the camera, geometry and rig. See [approach and license comparisons](RESEARCH.md) for the alternatives. This experimental path uses [editable landmarks](portrait/TRACE.md), an estimated camera and depth-tested texture transfer. Start by hand or [draft the points locally from one still](PAIR.md#start-with-an-unmarked-photo). It reuses the same speaking rig, browser player and offline film tools.

[Import facial motion](EXPRESSIONS.md) from a timestamped coefficient track, calibrate it to a fitted head and keep the native blinks, gaze and speech contacts.

**[Cut from a presenter to a product](SEQUENCE.md)** with the [Solstice insert](insert/). Make a captioned 15-second film with two readings and [word-timed cuts from a cached pair](CAMPAIGN.md).

**Current limit** — The results still look synthetic. [How to judge realism](REALISM.md) separates geometry checks from a blinded comparison with consenting filmed controls. The [local comparison kit](panel/) has passed a rehearsal with synthetic inputs. We have no independent human-equivalence result.

## Make your first shot

Run from the checkout root with Node 22+, Python 3.10+, FFmpeg and Debian’s `libflite1` for the stock voice. Use a virtual environment for Python. Choose **fresh paths** for the outputs.

```sh
npm ci
python3 -m pip install numpy scipy Pillow
python3 benchmarks/presenter/build.py ../mira --probe
node --expose-gc --max-old-space-size=1768 benchmarks/presenter/check.mjs ../mira --preview
```

Mira says “Hi, I'm Mira. Even this smile was made with code.” Open `../mira/main.rg`. The four controls change head sway, eye contact, smile and breathing. The shot, lights, joint rotations, expression curves, timing and voice are editable source. The second performer uses the same video target, `Mira`, so commands and tools work on both takes. [The first measurements](../../docs/benchmarks/mira/) cover an earlier version. Regenerating with this version changes the meshes and the performance.

## Direct a take in a short script

[Inés](lines/ines.rg) and [Mira](lines/mira.rg) use the same [typed record](lines/presenter.rg). Edit a line of dialogue, set an emphasis and give the speaker room to breathe.

```rg
use "presenter.rg"

const Shot = Reading(
    Presenter.Ines(), "Be honest. Would you keep this take, or try one more?",
    emphasis = "keep", pauseAfter = "take", extraPause = 120ms
)
```

Use the dependencies above. The first command checks the direction without generating speech. The second builds the complete take in a new folder.

```sh
p=benchmarks/presenter
python3 -B "$p/read.py" "$p/lines/ines.rg" --check
python3 -B "$p/read.py" "$p/lines/ines.rg" ../reading
python3 -m http.server 8044 --bind 127.0.0.1 --directory ../reading/web
```

For a fitted close-up, run `python3 -B "$p/read.py" "$p/lines/lift.rg" ../portrait --portrait`. This uses the question’s written pitch accents and camera, fits the jaw, eyes, nose, teeth and cheeks, and changes the live lighting and hair. The phone shot refocuses on the lens. The studio camera keeps its original gaze. Add `--portrait` to the first command above to inspect the active options without speaking or building a model. The ordinary reading remains available with the original rig.

Go to [localhost:8044](http://localhost:8044) to play and adjust the live 3D scene. Open `../reading/words.html` from disk to hear the line, move a brow accent or regroup captions. Reset restores the direction, including its initial caption setting. Save an edit and reopen it in that same HTML file. Replace `main.rg` in a **copy** of `../reading/project` with the downloaded source. [Repack](web/) the copy for an updated player. Rebuild into another new folder to change the words or the timing of the speech. The HTML and project contain the sound and transcript.

The original direction and library are saved with the take. The runner uses one import of its own bundled `presenter.rg` and one `const Shot` with literal fields, up to 8 KiB of UTF-8. It never opens a library from the script directory. The compiler checks the types and binds the fields. This is a restricted entry point for this example. Use the expanded project for general Riffglass code.

| Field | Choices |
| --- | --- |
| `actor`, `line` | `Presenter.Mira()`, `Presenter.Ines()` or a [baked portrait](PORTRAIT.md) and one short [English line](VOICE.md). Some lines will exceed the available speech time. |
| `camera` | `Framing.Handheld()` by default, `Framing.Phone()` for a fixed phone or `Framing.Studio()` for the long lens. |
| `delivery` | `Delivery.Casual()` by default. [Measured or candid](CUES.md) changes the gestures and gaze. |
| `attitude` | `Attitude.Presenting()` by default. [Curious, reflective or warm](CUES.md#expression-and-release) changes the face and the head independently of the narration. |
| `emphasis` | Choose a unique word or its one-based position as a string. |
| `pauseAfter`, `extraPause` | Choose an internal punctuation break and add [1–400 whole milliseconds](DELIVERY.md). Omit both for stock timing. |
| `durationPercent` | Set stock speech [duration](DELIVERY.md#direct-the-pace) from 85 to 145. Higher values slow the read. The default is 100. |
| `pitch` | An optional list of [vowel accents and turns](DELIVERY.md#shape-the-pitch-of-a-vowel) for stock speech. Defaults to `[]`. |
| `captions` | Defaults to `true`. The player has a CC button. Film export uses separate subtitle files. |

Try [the rising question](lines/lift.rg) with NumPy installed. The last field can be as short as `pitch = [Pitch.Accent("try", 1, 1.45), Pitch.Turn("more", 1, 1.1)]`. Give a unique word or its one-based position as a string, the one-based vowel number, then the signed semitone change. Use up to 24 targets and two decimal places. `--check` resolves word choices and rejects duplicate targets without generating audio. The pitch editor checks the vowel and its usable voiced duration after synthesis.

Use `--speech DIR` for [prepared narration](NARRATION.md) with identical text. Omit emphasis, pause, duration and pitch controls with supplied speech. The initial check compares the transcript and file digest. Construction also validates the wave format, timing and actual mouth and lid contacts. Phone takes include `timing.json` with 120 projected samples. The camera-space audit excludes studio framing. Pass `--no-player` to skip the web build. This command invokes the Python generator and a local compiler. It does not run Cycles or encode a movie.

**Source size.** The original [Mira](lines/mira.rg) and [Inés](lines/ines.rg) directions produced the same six model files, speech data, media and performance records as the equivalent manual builds with refinement, jaw shaping, separate cheeks, jaw damping, native mouth and eye shading, handheld motion and probes. Each added three timed caption groups. Counting each complete UTF-8 file including its final newline with `js-tiktoken` 1.0.21 and `o200k_base` gave 60 tokens for Mira and 52 for Inés, plus 111 for the [original shared library](https://github.com/vaishakh3/riffglass/blob/a548a7b536454634bea312b5ee201d1937439c2e/benchmarks/presenter/lines/presenter.rg). The library with `Attitude` took 138. The version with `Pitch` took 184. The current library with `durationPercent` takes 199, and the [hook](lines/mara-reveal.rg) and [closing line](lines/mara-finish.rg) take 97 each. [The four-target reading](lines/lift.rg) takes 126. [The question](lines/question.rg) takes 60 and [the quieter delivery](lines/confiding.rg) takes 69. The original two generated `project/main.rg` files were 19,983 and 19,184 tokens. Generation still depends on the bundled rig, data and code. This measures source length only. No model prompts, repair calls or asset bytes are included.

To check the local editor against the expanded project, run `node benchmarks/presenter/reading-smoke.mjs ../reading` with Playwright and Chromium installed. Set `RIFFGLASS_CHROME` to use a particular browser executable. The script tests offline download, reset and reopening on desktop and mobile layouts.

## Ask the same question two ways

```sh
p=benchmarks/presenter
python3 "$p/delivery.py" ../question --line "Be honest. Would you keep this take, or try one more?" \
  --emphasis keep --pause-after take=120
python3 "$p/build.py" ../ines --performer ines --camera phone --delivery casual --speech ../question --probe
python3 "$p/build.py" ../glance --performer ines --camera phone --delivery candid --speech ../question --probe
node --expose-gc --max-old-space-size=1768 "$p/check.mjs" ../ines --preview
```

Both projects use the same recording and the same models. Inspect the middle of the line. In the candid version the eyes leave the lens, the head follows and the eyes return before the head settles. `performance.json` records the intended point, times and measured directions. [How the cues work](CUES.md) explains which pause qualifies and how to edit the keys.

| Choose | Effect |
| --- | --- |
| `--performer mira` or `ines` | Mira wears a high knit with her hair pinned up. Inés wears a denim jacket and has a loose bob. The sculpt, brows, irises, skin and shoulder line change with the cast. |
| `--camera studio` or `phone` | Change field of view from 23.2° to 36°, move closer and refit each eye to the new lens. The camera stays fixed by default. |
| `--refocus` | With `--camera phone`, [look up from the display](CUES.md#finding-the-phone-lens) before speaking and shift fixation during long holds. Works with a fixed or moving phone. |
| `--handheld` | With `--camera phone`, move the lens as the hand settles and the chest rises. Each performer has a repeatable camera path. The eye keys follow it through the planned glance. |
| `--delivery measured`, `casual` or `candid` | Use restrained movements, wider turns or a thought glance during a pause. Candid falls back to casual if there is no suitable gap. |
| `--jaw-inertia` | Dampen the jaw response to short vowels while keeping the original M, B and P closures. The [timing notes](CUES.md#jaw-motion-between-lip-contacts) explain the tradeoff. |
| `--attitude curious` | Lift the chin and brows on the last vowel, then listen. Try `warm`, `reflective` or the original `presenting` expression. Combine with `--independent-cheeks` to let the cheek follow the mouth with a short delay. |
| `--independent-cheeks` | Add a separate cheek and lid curve from the phrase gesture. Lip contacts stay on their original keys. The smile control scales both curves in the project and web player. |
| `--structure` | Change the jaw, cheek pads, chin, nose and upper neck by performer before computing expressions. The lids, oral anchors, scalp fit and neck edge stay pinned. |
| `--nasal-shape` | Fit the bridge, tip, wings and nostril openings to the performer. Check the profile under side light. |
| `--alar-roll` | Round the front of each nostril and deepen the shallow groove above the upper lip. Includes `--nasal-shape` and keeps the original expression offsets. Check the relaxed face and a smile at both three-quarter angles. |
| `--smile-shape` | Turn each mouth corner into the cheek and raise the tissue below the eye. Combine with `--independent-cheeks` to keep the cheek lift during a lip closure. |
| `--sockets` | Fit eye spacing, depth, width and slant per performer. The lids, mobile eye surfaces and lash roots move together. The hidden edge of each globe recedes into the socket above the outer lid so that the sclera stays behind the face in a three-quarter view. Use `--probe` to check fixation and blink closure. The [studio](cycles/) option `--lid-fit` can also shape the opening during the line. |
| `--chin-shape` | Taper the chin into the jaw, bring the pads forward on rounded vowels and lift them as the lips close. Inspect a three-quarter view during a P, B or M. |
| `--mandible` | Soften the lower ear contour and the transition from cheek to jaw and neck. This also selects `--proportions`. Check the profile and open mouth after a change. |
| `--proportions` | Shape each cheek and chin, broaden the neck and raise the fitted collar. This includes `--structure`. Both choices appear in `performance.json`. |
| `--speech DIR` | Supply a matched `speech.wav` and `speech.json`. Use [an aligned recording](NARRATION.md), [stock speech](VOICE.md) or [a new reading with emphasis and pauses](DELIVERY.md). Without a directory the builder generates the character’s default line. |
| `--refine` | Shape the nasal tip and wings and vary the colour and roughness of the lips from the inner lining outwards. The control leaves the eyelid anchors and mouth perimeter in place. |
| `--incisor-contours` | Round the inner shoulders of the four upper front teeth where the crowns meet. The movement is less than half a millimetre on the two fitted heads. Inspect an open smile from both sides. |
| `--native-mouth` and `--native-eyes` | Add [resting shadows](NATIVE-SHADE.md) independently. Inspect closed lips and side glances after moving the camera or changing the light. |
| `--native-hair` | Add [tapered locks and rooted hairs](NATIVE-SHADE.md#hair-in-the-player). The loose bob has two visible sides and finer ends. The offline groom still reads the original guides. |
| `--native-window` | Approximate daylight from the left with [three native lights](NATIVE-SHADE.md#window-light). Works with both camera positions. |
| `--probe` | Measure the actual eyelids, pupils and visible opening between the lips against the planned direction and speech at every displayed frame. |

The defaults are `mira`, `studio` and `measured`. Both performers use the same stock English SLT voice unless you supply a recording. Changing `--delivery` changes motion. Use `delivery.py` to change the sound.

## Watch and edit

Choose a word in the [offline editor](web/WORDS.md) to hear it, adjust brow emphasis, split captions and export `main.rg`. Run `node benchmarks/presenter/web/words.mjs ../mira ../direct-mira.html` and open the HTML file. It embeds the source and the original narration.

Build a [browser player](web/) to scrub the performance, listen to the take or adjust the smile at a chosen frame. Attach the [native MP4](web/NATIVE.md) to play without drawing each frame on the device. The live controls use the actual rig.

Use the same camera and performance for an [offline studio render](cycles/) in Blender Cycles. That version adds a room, strand hair, eye and skin detail, lens blur and light transport. It keeps the Riffglass timing and stereo mix. The look and rendering cost differ from the browser version. [Check the delivered film](FILMCHECK.md) for timing, repeated frames and local motion reversals.

## Check a change

```sh
python3 -m unittest discover -s benchmarks/presenter
python3 benchmarks/presenter/check_cast.py > cast.json
```

The second command builds ten projects in temporary directories. [The recorded run](../../docs/benchmarks/mira/cast.md) checks that a new line preserves the six GLBs, a new lens refits only the eyes, and casting the other performer keeps the direction code intact. The SDK preview also changes the smile and compares a sealed mouth with a held expression.

The study covers framed speech, two fitted heads and two outfits. It does not establish full-body motion, arbitrary scripts, other languages, live conversation or real-time rendering. Inspect the final pixels at normal speed as well as the timing and rig checks.
