# Mira’s voice

Mira is a fictional presenter. Her line is “Hi, I'm Mira. Even this smile was made with code.” [The generator](speech.py) uses the stock CMU Flite US SLT synthetic voice locally. It takes no recording or speaker reference.

Run from the checkout with Python 3 and Debian’s `libflite1` installed. Choose a new directory with an existing parent. Generation uses the Python standard library and system shared libraries. It needs no development headers, Python packages or network access.

```sh
python3 benchmarks/presenter/speech.py ../mira-speech
sha256sum ../mira-speech/speech.wav ../mira-speech/speech.json
```

For recorded speech see [bringing your own take](NARRATION.md). It accepts WAV audio and a human word and phone alignment.

For a change in emphasis, a pause, or a local pitch turn on a vowel, see [direct one short line](DELIVERY.md).

## Change the line

Pass one short English sentence or phrase. The same command accepts repeated words and straight or curly internal apostrophes. Flite can split a contraction into multiple sounds. The aligner assigns each sound to the original written token, including adjacent identical tokens.

```sh
python3 benchmarks/presenter/speech.py ../another-read \
  --line "Be honest. Would you keep this take, or try one more?"
```

Use English letters and spaces, with optional comma, period, exclamation mark or question mark. Keep the read short enough for 400 ms of lead and at least 650 ms of tail. The script also bounds input at 120 characters, 24 words and 30 characters per word. It rejects an overlong read before creating output. The default keeps the original speed. Use [duration control](DELIVERY.md#direct-the-pace) to change the duration of the synthesized states. Pronunciation and prosody depend on the stock voice. Listen to the result before relying on it.

## Give Dev a separate voice

Choose `--voice rms` for CMU US RMS. Omit the flag or use `--voice slt` for the existing SLT reading. Only these two installed voices are accepted. A missing voice fails before writing the output. Dev can reuse the same identity with either reading.

```sh
p=benchmarks/presenter
python3 -B "$p/speech.py" ../dev-a --voice rms --line "Maybe Bob prefers blue."
python3 -B "$p/speech.py" ../dev-b --voice rms --line "We were really early."
```

Pass `--speech-a ../dev-a --speech-b ../dev-b` to the [two-reading builder](PAIR.md) with its default test sentences. Each directory pairs one WAV with its own alignment. For a single reading, pass the corresponding directory to `read.py --speech` with exactly matching text. Set any `--duration-percent` on `speech.py` when generating the pair. Leave emphasis, pause, pitch and pace off a reading that supplies speech. The pitch editor remains calibrated for SLT.

On Debian x86-64 with `libflite1` 2.2-7, RMS started both lines at sample 19,200. The last word ended at sample 105,315 on A and 74,707 on B. All six M/B/P intervals on A included a fully closed frame in the 24 Hz candid lip curves. B had none of these sounds. These measurements describe synthesized timings and control curves. Check lip geometry separately. For repeatable audio, use one CLI process per line because Flite advances its noise generator between utterances.

## Reading the files

`speech.wav` is five seconds of mono PCM16 at 48 kHz. `speech.json` contains the exact line, voice, WAV digest, sample rate, sample count, words, phones and generation procedure. Every interval includes `startSample` and excludes `endSample`. The corresponding `start` and `end` values are seconds from the start of the WAV. A phone’s `word` is a zero-based index into `words`, or null for `pau`. The two outer pauses include the added silence.

Both the waveform and phone boundaries come from one Flite utterance. A temporary pronunciation dictionary maps Flite’s normalized `im` to `ay m` and `mira` to `m iy r ax` (“MEE-ruh”). The generator reads Flite’s Segment relation and uses the syllable structure to identify each word. These are synthesis timings. Actual sound onsets and visible mouth movements can differ.

For Mira’s default SLT line the native 16 kHz wave has 55,920 samples on the tested system. The generator interpolates two samples between successive originals with a centered 24-tap Lanczos filter, preserving the time base. It places the first consonant at sample 19,200 (0.400 s), fades in over 3 ms, and fades out over the last 20 ms of the native wave’s final pause. The last consonant ends at sample 170,933 (3.561 s). The file ends with 60,798 samples of digital silence.

On Debian x86-64 with `libflite1` 2.2-7, Python 3.12.14 and 3.13.5 generated identical bytes for that same SLT command. Voice data or library changes can change both the sound and the timing. Regenerate the two files together.

| File | SHA-256 |
| --- | --- |
| `speech.wav` | `5c2d817cf4b4e7e435f7a3033b2ad440c135e52fc653a9a36b887eee66507250` |
| `speech.json` | `531eec1d88aa6d232dec836eef7ccba5b468674524a01b48173630728fa3f150` |

## Attribution and distribution

The speech uses Carnegie Mellon University’s Flite synthesizer and the stock CMU US SLT or RMS voice. The generator calls the installed libraries. It distributes no Flite code or voice data.

Debian’s `/usr/share/doc/libflite1/copyright` credits the Language Technologies Institute at Carnegie Mellon University and, for parts of US English processing, the Centre for Speech Technology Research at the University of Edinburgh. Its software terms allow use and distribution, require retaining notices and authorship, marking changes, and avoiding claims of endorsement. The installed 2.2-7 notice lists no separate conditions on synthesized audio for either voice. It does not grant rights to a script or imply speaker endorsement. If redistributing Flite itself or its voice files, consult the complete package notice for the applicable component terms.
