# Use an authorized recording for Mira

Use your own voice or a recording whose speaker has agreed to this animated use and intended distribution. Check your rights to publish the audio. The importer works locally and uses the supplied word and phone boundaries. It does no voice identification, cloning or transcription. Anyone receiving the project can access its narration, transcript and timing.

## Make a take

Record one short English line in a quiet room. Export a mono or stereo PCM or floating-point WAV at 8–192 kHz. Keep the entire file at most five seconds. For a comfortable closing smile, aim for up to 3.9 seconds of speech and leave room for 0.4 seconds before the first sound and 0.65 seconds after the last.

Label the recording by hand using either format below. Measure seconds from the start of this exact WAV, including any silence already in it. The importer checks that the first sample above 0.1% of full scale is within one 24 fps picture of the first phone. If background sound triggers this check, clean the lead-in and align the final take again.

## Import and build

Run from the checkout with the same Python, NumPy and SciPy used for the presenter. Choose fresh output directories with existing parents.

```sh
python3 benchmarks/presenter/narration.py take.wav take.json ../my-speech
python3 benchmarks/presenter/build.py ../my-mira --speech ../my-speech --probe
```

The importer preserves the entire recording and adds silence to put the first phone at 0.4 seconds when possible. If the file already has a longer lead or needs more room, it adds only what fits. Use `--offset 0.15` to place the **start of the file** at 0.15 seconds. A negative offset or a take that would run over five seconds fails without truncation.

Stereo channels are averaged. Resampling uses a centered polyphase filter. Gain decreases only when needed to fit PCM16. The importer writes exactly 240,000 mono samples at 48 kHz to `speech.wav`, with matching `speech.json` and hashes of the take, alignment and output. Check the result by listening and inspecting lip contacts. The timing checks cannot determine whether the spoken words are correct.

## Compact JSON

Each row gives start seconds, end seconds and label. These illustrative timings would need to match the recording.

```json
{
  "line": "Hi, Mira.",
  "words": [[0, 0.31, "Hi"], [0.43, 0.99, "Mira"]],
  "phones": [
    [0, 0.08, "HH"], [0.08, 0.31, "AY1"],
    [0.43, 0.51, "M"], [0.51, 0.67, "IY1"],
    [0.67, 0.80, "R"], [0.80, 0.99, "AX0"]
  ]
}
```

Use the English ARPAbet labels in [cues.py](cues.py). Case and vowel stress digits are optional. Gaps, empty labels and phone labels `sil`, `sp` and `pau` become pauses. Order both lists by time, with no overlap within a list. Each spoken phone must fit inside one word. Align the first and last phones to that word’s edges. Repeat words as separate entries.

The transcript is optional. If present, its words must match the labels, ignoring case and straight versus curly apostrophes. Use letters, internal apostrophes, spaces and simple punctuation. Keep the line within 120 characters and 24 words.

An optional top-level `sha256` binds the alignment to the source WAV. An existing presenter `speech.json` also works with its matching WAV. The importer verifies supplied hashes, sample counts, rates, sample positions and word references.

## Praat TextGrid

In Praat, create two interval tiers named `words` and `phones` over the entire sound, starting at zero. Leave silence intervals blank. Save as a long text `.TextGrid` in UTF-8 or UTF-16 with a byte-order mark. Use separate entries for contractions only when the transcript also splits them. To keep punctuation, pass the transcript explicitly.

```sh
python3 benchmarks/presenter/narration.py take.wav take.TextGrid ../my-speech --line "Hi, Mira."
```

## Test

Run `python3 benchmarks/presenter/test_narration.py`. To include byte-for-byte and timing checks on an existing stock [Flite pair](VOICE.md), set `PRESENTER_SPEECH` to the directory containing that pair.
