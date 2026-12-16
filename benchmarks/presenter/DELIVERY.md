# Direct one short line

Use [delivery.py](delivery.py) beside [speech.py](speech.py) to mark one word, lengthen a punctuation pause, or do both. This is an offline edit of the stock CMU Flite US SLT take. The [voice guide](VOICE.md) describes pronunciation, supported text and software attribution. Each run needs a fresh output folder.

Try two readings of the same question.

```sh
line="Be honest. Would you keep this take, or try one more?"
python3 benchmarks/presenter/delivery.py ../ask-you --line "$line" --emphasis you --pause-after take=120
python3 benchmarks/presenter/delivery.py ../ask-keep --line "$line" --emphasis keep --pause-after take=120
```

Listen to each `speech.wav`. With “you” louder, does the question sound more personal? With “keep” louder, does it sound like a choice between takes? Build the chosen pair to update the performance.

```sh
python3 benchmarks/presenter/build.py ../question --speech ../ask-you --probe
```

* **Emphasis** raises the strongest vowel by up to 4.5 dB with smooth ramps and a short transition into neighboring sonorants. The gain backs off near PCM limits. No pitch shift or time stretch is applied.
* **Pause** adds 1–400 whole milliseconds after a word followed by a comma, period, question mark or exclamation mark between words. For example, `take=120` adds 5,760 samples to the existing gap at 48 kHz. A quiet 97 ms gap becomes about 217 ms. Two 6 ms fades sit inside the quiet pause. Later sounds and timings move together. The inserted silence comes from the final padding, preserving a 650 ms minimum tail.
* **Repeated words** need a position counting from 1. Here `--emphasis 4 --pause-after 7=120` is equivalent to the first command. Each option can appear once. Unsupported edits fail before publication.

With stock duration and neither edit, the command keeps both stock files byte for byte on the same system. It invokes the synthesizer in a fresh process to isolate Flite’s noise state. The edited `speech.json` keeps the native synthesis record and adds `procedure.delivery` with the original WAV hash, zero-based word indices and exact sample intervals. The top-level hash identifies the final WAV.

Use the [recording importer](NARRATION.md) separately for an authorized WAV and human JSON or Praat TextGrid labels. These effects apply only to newly synthesized SLT takes. Run `python3 benchmarks/presenter/test_delivery.py` to check sample boundaries, cue timing, rejected edits and re-import.

## Direct the pace

Set `durationPercent` to a whole number from 85 to 145 in a `Reading`. Higher values give the voice more time. With `100` or the default, both stock files stay byte-identical on the same system. A recording supplied with `--speech` keeps its own timing.

```rg
use "presenter.rg"

const Shot = Reading(
    Presenter.Portrait("mara"), "Watch the light move across the glass.",
    camera = Framing.Handheld(), delivery = Delivery.Candid(),
    emphasis = "light", attitude = Attitude.Curious(),
    durationPercent = 125,
    pitch = [Pitch.Accent("light", 1, 1.9), Pitch.Turn("glass", 1, 0.9)]
)
```

Use the [hook](lines/mara-reveal.rg) and [closing line](lines/mara-finish.rg) with one [baked identity](PORTRAIT.md). To hear just the timing change, try the equivalent `--duration-percent` flag on `speech.py` or `delivery.py`.

```sh
p=benchmarks/presenter
python3 -B "$p/speech.py" ../slower --duration-percent 125 --line 'Watch the light move across the glass.'
```

The [Flite 2.2 state duration calculation](https://github.com/festvox/flite/blob/v2.2/src/cg/cst_cg.c#L261-L282) applies `duration_stretch` before it generates the wave. `speech.py` sets this on a fresh [utterance](https://github.com/festvox/flite/blob/v2.2/include/cst_utterance.h#L50-L55). The altered synthesis uses the [same text pipeline](https://github.com/festvox/flite/blob/v2.2/src/synth/flite.c#L204-L225) as the default. The duration factor is approximate because the synthesizer enforces minimum state lengths and a 5 ms audio grid. Read the measured sample boundaries from the new `speech.json`. Non-default takes record `procedure.durationPercent`. Emphasis, added silence and pitch changes follow synthesis.

On Debian `libflite1` 2.2-7 the hook’s last word moved from sample 86,155 to 102,895 at 48 kHz. The [visual cut](SEQUENCE.md) 80 ms before “glass” moved from frame 41 to 50. Both takes start speaking at sample 19,200. Rebuild the alignment, mouth tracks and dependent edits when changing the duration. The five-second limit, minimum tail and vowel checks still apply. For example, on this voice the first vowel of “detail” in the slower closing line was too short for the requested accent. The example uses the second vowel.

## Shape the pitch of a vowel

The optional [pitch editor](phrasing.py) changes how a word lands without moving a speech boundary. Use Python 3 and NumPy. Start with an unedited SLT pair or the output of `delivery.py`. Try a lift on “try”, a fall on “take” and a rising question on “more”.

```sh
p=benchmarks/presenter
python3 "$p/phrasing.py" ../ask-keep ../ask-again \
  --pitch try=+1.45 --turn keep=+0.6 --turn take=-0.8 --turn more=+1.1
python3 "$p/build.py" ../second-question --speech ../ask-again --attitude curious --probe
```

`--pitch` gives a sustained accent by inserting or removing a single glottal pulse. `--turn` starts in the opposite direction, reaches its target late in the vowel and returns to the original pitch without changing the number of pulses. Both accept signed semitones. Use 0.1 to 2.2 for an accent or 0.1 to 1.2 for a turn in either direction. A short vowel may only have room for a small turn. The amount controls the local slope of the phase curve. A pitch meter averaging over a longer window can measure a smaller shift.

Specify a word by unique spelling or one-based position. For a word with several vowels, add a dot and the vowel number. Try `Mira.1` to bend the first syllable of Mira’s name.

```sh
python3 "$p/delivery.py" ../say-name --emphasis smile --pause-after Mira=100
python3 "$p/phrasing.py" ../say-name ../another-name \
  --pitch Hi=+0.8 --turn Mira.1=-0.5 --turn smile=+0.65 --turn code=-0.8
```

The editor estimates local pitch marks, aligns and crossfades neighboring pulses, and compensates for changes in energy and its timing. It rejects weak or unstable pitch, clipped output, repeated edits and imported narration. Use a fresh output folder and return to the same original pair for a new interpretation. The WAV digest and target intervals in `procedure.phrasing` let you inspect which samples changed. The input metadata is a consistency check for your own takes.

On these two fixtures the edited takes changed 24,766 and 26,398 samples respectively out of 240,000 per take. All changes stayed within the eight selected vowel regions. The word and phone records and all 120 sampled poses stayed identical in the tested readings. Listen for roughness or flutter in short vowels. These tests establish timing and locality. They cannot tell you which reading sounds more human. Run `python3 benchmarks/presenter/test_phrasing.py` to check the controls.
