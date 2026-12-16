# Review a fitted portrait and its speech offline

Use this optional diagnostic to decide what to fix next. Everyone sees that the faces are synthetic. The page hides variant names and file paths, labels **Source** and **Render**, and randomizes the order within each block and the sides of each picture pair. Stills come first. Speech clips play individually, without a source picture. Use separate packets for the two blocks if seeing a face first would bias motion ratings.

**This cannot establish human equivalence.** There are no filmed controls, calibrated sample sizes or population estimates. Keep results separate from the [registered presenter study](README.md). Only use trusted, rights-cleared fictional adult fixtures, consented audio and private storage outside checkouts and synced folders. The HTML embeds the full media, even though the response contains only random identifiers and ratings. Keep both private. Participation is optional.

## Make one packet

Use the [portrait setup](../PORTRAIT.md) with Python 3.11+, Pillow, NumPy and SciPy. For speech use FFmpeg and FFprobe too. From the checkout root, follow the two speaking takes, delivery verification and [fitted camera](../PORTRAIT.md#inspect-the-fitted-camera) instructions. Put the neutral inspection first and use zero yaw and pitch. Copy the source to the private study directory. Bind each native [film review](../FILMCHECK.md) to its original project.

```sh
p=benchmarks/presenter
m=../mara-study
cp "$p/portrait/fixtures/mara/mara.png" "$m/mara.png"
for take in a b; do
  python3 -B "$p/filmcheck.py" "$m/$take-native" "$m/$take-bound" \
    --tracks "$m/$take/timing.json" --project "$m/$take/project"
done
cat > "$m/review.json" <<'JSON'
{
  "stills": [["mara.png", "identity", "views"]],
  "speech": [["a", "a-native", "a-bound"], ["b", "b-native", "b-bound"]]
}
JSON
python3 -B "$p/panel/likeness.py" issue "$m/review.json" "$m/packet"
```

Paths are relative to the manifest and must stay beneath it. Either block may be omitted. To compare Mara, Nari and Simone, use all three rows in a common private directory, for example

```json
{
  "stills": [
    ["mara/mara.png", "mara/identity", "mara/views"],
    ["nari/nari.png", "nari/identity", "nari/views"],
    ["simone/simone.png", "simone/identity", "simone/views"]
  ]
}
```

* Stills use the original image, identity folder and Cycles inspection folder. The packer checks the source and identity hashes, fitted camera, neutral pose and frame receipt. It matches the oriented source to the rendered dimensions and strips metadata from both PNGs.
* Speech uses the take, verified native or Cycles delivery and project-bound audit directories. The packer checks the manifest, master, movie, timing and performance hashes. It remuxes the H.264 and AAC streams without user tags, compares compressed packet hashes and timestamps, and checks all 120 display times. Use fresh trusted receipts. A matching audit does not mean the film passed a perceptual test.
* Use 1–16 items and at most 48 MiB of prepared media per packet. Use the same framing, resolution, light and audio across variants of a given stimulus. Record which setting changed per input row. The tool allows different revisions across blocks. Check the identity hashes before interpreting a cross-block comparison.

## Review and reveal

Open only `packet/view.html` locally on a disconnected machine with H.264 and AAC support. Keep `key.json` out of view. No server is needed. Use **Enlarge pair** for detail. For speech, play the whole clip at normal speed with sound before rating. Replay to mark a defect if useful. Frame numbers are approximate browser positions at 24 fps, starting at zero. Anyone can skip, discard the session or save a local JSON file at the end. Run `issue` with a fresh destination for each new session.

```sh
python3 -B "$p/panel/likeness.py" reveal "$m/packet" PATH_TO_SAVED_RESPONSE.json
python3 -B -m unittest discover -s "$p/panel"
```

The local report maps each trial back to its one-based manifest row, media hashes, display order and identity digest. It keeps skips as null. Read the 1–5 scores separately. Likeness measures resemblance to the source, realism measures how filmed the render looks, and speech has separate timing and expression scores. Confidence applies to the item. Review the first reported defect and inspect nearby frames. Include skips and counterexamples when comparing variants. The tool checks for mixed-up packets, changed pages and invalid responses. It cannot authenticate reviewers or confirm what they watched.

## Can a viewer identify a face after a turn?

Use the optional [three-person test](match.py) with the three fictional adults
in the [portrait fixtures](../portrait/fixtures/). The first block shows **only**
the nine neutral renders. Rate each for photographic appearance from 1 to 5.
Then match each render to one of three shuffled source portraits, none or
unsure. Rate confidence in the choice separately. The page gives no feedback.

### Prepare matched views

Use the same [fitted camera](../PORTRAIT.md#inspect-the-fitted-camera) recipe
on all three people. Put the neutral pose at frame zero and set pitch to zero.
For each identity keep one SDK capture and use three separate output folders
for yaw 0, −15 and +15 degrees in that order. For example, after capturing
`a540.bin` in each private study directory, repeat this command with `m`
set to each directory in turn.

```sh
c=$p/cycles
render_angle() {
  blender --factory-startup -b -t 1 --python-exit-code 1 --python "$c/look.py" -- \
    "$m/a540.bin" "$m/a/project" "$m/$1" 0 --source-view "$m/identity" \
    --source-height 701 --source-fixate --source-smooth --portrait-surface \
    --portrait-light front --yaw "$2" --samples 12
}
render_angle front 0
render_angle left15 -15
render_angle right15 15
```

Put `angles.json` in the common private directory, with five relative paths
per row. Each person must have a distinct source and fitted identity.

```json
{
  "stills": [
    ["mara/mara.png", "mara/identity", "mara/front", "mara/left15", "mara/right15"],
    ["nari/nari.png", "nari/identity", "nari/front", "nari/left15", "nari/right15"],
    ["simone/simone.png", "simone/identity", "simone/front", "simone/left15", "simone/right15"]
  ]
}
```

The packer checks the source, baked models, hair guides, fit, frame and
recipe digests. Use the same renderer revision and settings. Rebaking
requires fresh matching inspections. Every picture uses the same crop
from 12% to 88% of width and 9% to 78% of height to hide the sweater.
Inspect this crop before the session. Hair, skin tone and background can
still give clues. A match among three distinctive subjects tells us little
about subtle facial structure or unseen views of the actual source.

### Rehearse and summarize

```sh
study=../portrait-review
python3 -B "$p/panel/match.py" issue "$study/angles.json" "$study/practice" --seats 2
node "$p/panel/match-smoke.mjs" "$study/practice"
python3 -B "$p/panel/match.py" report "$study/practice"
```

The optional [Chromium check](match-smoke.mjs) uses the checkout's Playwright
and installed Chromium or `RIFFGLASS_CHROME`. It exercises both blocks offline
at desktop and narrow touch widths, verifies the downloads, then discards
them. All practice sessions are excluded. With no eligible returns,
`results` is null.

For an independent local review, preselect the number of participants and
use `issue` with `--live --seats N` in a new directory. Keep the key private.
Use one unique `view-NNN.html` per consenting viewer, opened locally with
Web Crypto available. The seed in `key.json` determines the two presentation
orders and the order of choices on each trial. Reuse it via `--seed` only
for exact reproduction. The optional local download has anonymous item
identifiers, selections, session and integrity fields. It contains no media,
names or timestamps. Keep all answers private.

```sh
python3 -B "$p/panel/match.py" report "$study/live" "$study/answers/"*.json
```

Pass all returned JSON files together. With no returns, omit the glob.
The report verifies page, key and response checksums and rejects duplicate,
foreign and reordered submissions. Browser automation marked by WebDriver
is excluded even in a live run. Checksums catch accidental changes. The
tool cannot authenticate respondents or detect every scripted submission.

* `cells` gives match counts per one-based person row and yaw. The five bins
  in `human` and `confidence` run from 1 to 5. A high confidence rating can
  accompany a wrong answer.
* `allAngles` counts a pass only when one viewer chose the correct person
  in all three views. Wrong, none and unsure are observed failures.
  Skips and missing returns leave a pass unresolved unless another view
  already failed.
* `match95` uses [exact binomial intervals](panel_stats.py) over all
  completions of the unknowns. It allows for 12 comparisons using
  Bonferroni correction. Each interval uses at most one outcome per
  eligible seat. Excluded sessions contribute no votes. Interpretation
  assumes independent viewers drawn under comparable conditions. The
  subjects were chosen in advance and repeat across trials. The intervals
  cannot establish recognition of other people, photographic realism or
  human equivalence.
