# Direct a line by word

Generate one self-contained editor file for a five-second presenter project.
Run these commands from the repository root, replacing the project path
with your generated take. The destination must be new.

```sh
node benchmarks/presenter/web/words.mjs ../mira ../direct-mira.html
node benchmarks/presenter/web/words.mjs ../ines ../direct-ines.html
```

Double-click the HTML file. It works offline in a current browser without
Studio, a local server, WebGL, a movie or a model download. It contains
**the original source, spoken line and full narration**. Keep it private
when those inputs are private. It can travel alongside a packed player
as a separate file. The player keeps its existing controls and movies.

## Try an edit

1. Choose **smile** in Mira’s line or **keep** in Inés’s. The arrow keys
   move between words. Repeated words have distinct times. **Hear word**
   plays the selected word with a little context. The timeline and **Play**
   let you listen across the entire line.
2. Choose **Lift**, then move **Accent timing** 20 ms earlier. Compare the
   dashed original curve with the solid edit. A 30% lift closes 30% of the
   remaining distance to a fully raised brow. **Soften** moves toward rest.
   **Original** removes this word’s accent. The feedback shows the combined
   brow lift at the accent peak. Adjacent accents can overlap.
3. Choose **Split after** to start a new caption after the selected word.
   **Join groups** removes that break. This enables timed captions. Clear
   **Export timed captions** to leave them out. Captions use the spoken
   text with its punctuation. A full Riffglass delivery can write separate
   WebVTT and SRT files. No text is burned into the picture.
4. **Download .rg** saves `performance.rg`. **Copy source** copies the same
   complete module. **Reopen edit** restores a download in this editor.
   Undo, redo and reset work in the current tab. Download before closing.

The display previews the original recording and the two motion curves.
Use Studio or a newly packed player to see the face. Editing the brow does
not retime the spoken line, move lip contacts or change blink keys.

## Validate and use the edit

```sh
node benchmarks/presenter/web/words.mjs --verify ../mira ../performance.rg
```

The verifier reads the original take, reconstructs the complete edit
from the final comment, compares the source byte for byte and runs the
Riffglass single-module compiler. A different source, timing file, voice
object or hand edit invalidates that comparison. It checks the submitted
alignment against the transcript and recording metadata. It does not
recognize speech or test the actual mesh deformation.

To continue, put the edited source at `main.rg` in a **copy** of the
original project. Keep its meshes, guides, media and project files.
Open the copy in Studio and check the edited film. The original receipts
and performance measurements describe the earlier source. Review the
edited take again and rebuild the web site and any rendered deliveries
you plan to use. An existing MP4 will still show the original motion.

### Play timed captions

Save an edit with **Export timed captions** enabled, verify it against
the original and put it in a copy of that same take as `main.rg`. Pack
the copy into a fresh directory. Both fixed views and views from
`--camera phone --handheld` work.

```sh
node benchmarks/presenter/web/words.mjs --verify ../mira ../performance.rg
node --expose-gc --max-old-space-size=1680 benchmarks/presenter/web/pack.mjs ../mira-edited ../mira-site
```

[Serve the new site locally](README.md) to view it. **CC** starts on.
Click it or use Enter or Space while focused to switch captions off and
on. The visible text follows the live audio clock, frame seeks and both
movie editions, even while muted. The full quote remains available to
screen readers. Movies also expose a standard text track. Switching
editions preserves the caption setting.

The packer reads the evaluated subtitle track. Each group must match the
exact text and millisecond boundaries of consecutive words from this
take, in order, covering the complete line. The original recording must
match the mix. Cues include the start and exclude the end. A gap between
groups clears the text. Burned captions and unrelated tracks need the
regular Riffglass film workflow. The web pack does not modify video files.
Rebuild and attach movies from the edited project as its fingerprint
changes even when the only edit is timing.

## Supported takes

Use an unedited single-module presenter source with one 24 fps sequence,
one five-second scene and a pinned, unshifted stereo narration. Provide
`speech.json` with the original hash, 48 kHz sample count, transcript
and 1–24 non-overlapping word intervals in samples. Timings round to
milliseconds. The tool discovers the video, voice and shared brow list
from parsed source. It expects literal, ordered, linear `shapeKey` weights
from 0 to 1 covering the full shot. It refuses curves shared with other
morph channels or with inline comments inside the list.

The center of each accent starts 42% into its word. Move it up to 120 ms
either way. An accent adds up to seven keys, with smooth ramps over the
word and its immediate context. Export is limited to the engine’s 256
keys. The recording and all unrelated source text stay unchanged.

## Small local example

These commands create a small practice project with **four tones
and two moving boxes**, using no downloaded media or portrait inputs.
Choose the second **One** and try a different lift.

```sh
node benchmarks/presenter/web/words/example.mjs ../practice
node benchmarks/presenter/web/words.mjs ../practice ../practice.html
node --test benchmarks/presenter/web/words.test.mjs benchmarks/presenter/web/play.test.mjs
```

The tests check all 120 poses of both boxes against the edited curve,
read the actual SDK caption intervals, compare the audio samples and
reject malformed or stale inputs. They also pack caption edits with
fixed and moving views and exercise the player clock at cue boundaries.
They produce no film renders.
