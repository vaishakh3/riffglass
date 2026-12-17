# Correct a portrait trace

Open a local editor for an existing v1 trace, including an automatic draft.
Start with the bundled fictional Mara portrait to try it.

```sh
p=benchmarks/presenter
m=$p/portrait/fixtures/mara
python3 -B "$p/trace.py" "$m/mara.png" "$m/landmarks.json" ../mara-trace.html
```

Open `../mara-trace.html` in a current browser. The file embeds the oriented
portrait, its annotations and any review notes. It works offline. Treat this
file as privately as the portrait. Edits live in the tab until you choose
**Download JSON**. Closing or reloading the tab discards unsaved edits.

## Check the face

1. Open **Review notes** if present. Right and left always belong to the
   subject. Their right eye appears on the left of an upright frontal image.
2. Select a landmark from the menu or click its mark. Drag it, click its new
   location, or type X and Y in oriented pixel centers. The top-left pixel is
   `0, 0`. Check the eye corners, nose tip and mouth before fine detail.
3. Green circles guide fitting. Amber diamonds are held out for evaluation.
   Hide occluded points or choose zero confidence to exclude them. A cross
   marks an excluded point. Preserve an independent holdout set across fits.
4. Switch to **Contours** to adjust appearance regions. Select a path and
   vertex, then move it, insert a point after it, or delete it. Trace the
   hairline from image left to right, then follow the cheek, chin and opposite
   cheek clockwise. Both paths update the same outline. The two iris centers
   and other contour vertices are independent of fit and holdout landmarks.
5. Correct any message in the inspector. A passing geometry check covers
   structural constraints. Check the actual placement visually. Downloading
   preserves identity, source digest, draft provenance and styling. It never
   certifies a draft as reviewed.

| Action | Shortcut |
| --- | --- |
| Move the view | Drag empty space, or hold Space and drag |
| Zoom around the pointer | Mouse wheel |
| Zoom to selection / fit portrait | F / 0 |
| Hide or show overlays | H |
| Step through landmarks or vertices | [ / ] |
| Nudge on the focused portrait | Arrows for 1 px, Shift for 5 px, Alt for 0.1 px |
| Undo / redo | Ctrl or ⌘ Z / add Shift |

## Check a saved edit

Use the downloaded JSON with the **original** source image. To continue
editing, run `trace.py` again with the downloaded file and a new output path.
For a 3D check, follow the [portrait setup](../PORTRAIT.md) and run the fit
in a fresh directory. Substitute the actual download path on your machine.

```sh
python3 -B "$p/reconstruct.py" "$m/mara.png" "$HOME/Downloads/mara-landmarks.json" ../mara-edited --review
```

## Test the editor

With Playwright and Chromium installed, run the browser check on the
unmodified Mara HTML generated above. Set `RIFFGLASS_CHROME` to an alternate
Chromium executable if needed.

```sh
node "$p/portrait/check-trace.mjs" ../mara-trace.html
```

The smoke test opens a single offline page, rejects unexpected requests and
checks original, edited and restored downloads. Embedded script and style
blocks use SHA-256 hashes in the content security policy. Update those hashes
after changing the corresponding block, including its leading and trailing
newlines. The JSON payload is inert and must escape literal `<` as `\u003c`.
