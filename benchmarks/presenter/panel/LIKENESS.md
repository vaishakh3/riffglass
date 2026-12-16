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
