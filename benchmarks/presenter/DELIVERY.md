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

With neither edit, the command keeps both stock files byte for byte on the same system. It invokes the synthesizer in a fresh process to isolate Flite’s noise state. The edited `speech.json` keeps the native synthesis record and adds `procedure.delivery` with the original WAV hash, zero-based word indices and exact sample intervals. The top-level hash identifies the final WAV.

Use the [recording importer](NARRATION.md) separately for an authorized WAV and human JSON or Praat TextGrid labels. These effects apply only to newly synthesized SLT takes. Run `python3 benchmarks/presenter/test_delivery.py` to check sample boundaries, cue timing, rejected edits and re-import.
