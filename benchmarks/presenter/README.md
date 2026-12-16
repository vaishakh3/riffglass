# Direct a speaking presenter

Choose a performer, write one sentence and change the performance in Riffglass. Each build makes a five-second vertical video project with 120 frames, synchronized speech and six editable models. Both characters are fictional adults. The geometry starts from [CC0 MakeHuman head topology and expression data](source/). Code shapes the two identities and builds the eyes, mouth, complexion, hair and clothes. No portrait, face capture, cloned voice or video generator is involved.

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
| `--handheld` | With `--camera phone`, move the lens as the hand settles and the chest rises. Each performer has a repeatable camera path. The eye keys follow it through the planned glance. |
| `--delivery measured`, `casual` or `candid` | Use restrained movements, wider turns or a thought glance during a pause. Candid falls back to casual if there is no suitable gap. |
| `--jaw-inertia` | Dampen the jaw response to short vowels while keeping the original M, B and P closures. The [timing notes](CUES.md#jaw-motion-between-lip-contacts) explain the tradeoff. |
| `--independent-cheeks` | Add a separate cheek and lid curve from the phrase gesture. Lip contacts stay on their original keys. The smile control scales both curves in the project and web player. |
| `--structure` | Change the jaw, cheek pads, chin, nose and upper neck by performer before computing expressions. The lids, oral anchors, scalp fit and neck edge stay pinned. |
| `--mandible` | Soften the lower ear contour and the transition from cheek to jaw and neck. This also selects `--proportions`. Check the profile and open mouth after a change. |
| `--proportions` | Shape each cheek and chin, broaden the neck and raise the fitted collar. This includes `--structure`. Both choices appear in `performance.json`. |
| `--speech DIR` | Supply a matched `speech.wav` and `speech.json`. Use [an aligned recording](NARRATION.md), [stock speech](VOICE.md) or [a new reading with emphasis and pauses](DELIVERY.md). Without a directory the builder generates the character’s default line. |
| `--refine` | Shape the nasal tip and wings and vary the colour and roughness of the lips from the inner lining outwards. The control leaves the eyelid anchors and mouth perimeter in place. |
| `--native-mouth` and `--native-eyes` | Add [resting shadows](NATIVE-SHADE.md) independently. Inspect closed lips and side glances after moving the camera or changing the light. |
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
