# Riffglass Studio

Studio opens a local project in a browser with its source, target inspector, picture preview, timeline, and job history. Meshes and games show their initial view. Film targets show rendered frames and clip thumbnails.

```sh
riffglass init stage-workshop --template stage
cd stage-workshop
riffglass studio --allow-write --allow-jobs
```

Open the link printed by the CLI. It includes an access token for this session. Studio binds to 127.0.0.1 and uses a free port by default. Use `--port` to choose a fixed port. Keep the terminal open while using Studio.

1. Select **Signal Broadcast** to see picture-in-picture, a transparent title, and a dissolve on separate timeline lanes. Click a clip or drag on the ruler to seek. Zoom the timeline for tighter frame selection. Use the safe-area button beside the frame field to see the 5% and 10% insets.
2. Select **Bindings** to follow a declaration into the source editor. Change the orthographic height from `5.3m` to `5.3s`. **Check** shows the compiler's unit error, and **Go to source** selects its location. Restore a length, check the draft, then choose **Apply** to save against the source revision you opened. The tab retains a draft across reloads when browser session storage is available.
3. Select **DockingBay** and choose **Capture** with the included `solve.json`. Once the job finishes, select **DockReview** and go to frame 12. The preview shows the docked module at 00:00.500. Use **Render** to write an MP4 or select **PNG and WAV**.
4. The **Jobs** panel shows output paths, cancellations, and diagnostic failures. The Studio and MCP panels share the project's completed job history.

Without flags, Studio supports source reads, draft checking, target inspection, and picture previews. `--allow-write` enables revision-checked applies. `--allow-jobs` enables artifact-producing commands. Add `--allow-gpu` to make WebGL delivery available, with `--chrome` to select a Chrome executable.

With the picture monitor focused, press **Space** to play or pause, **←** and **→** to step one frame, or hold **Shift** to step ten. Both tab bars support arrow-key navigation. The software preview shows stereo mix peaks for edits with sound. Studio waveform editing, interactive game embedding, native installers, and accessibility certification remain release work. [VS Code setup](editor.md)

![Riffglass Studio source mode showing typed code and declaration bindings](media/studio-source.png)

Studio bundles Geist Sans and Geist Mono 1.9.2 locally under the SIL Open Font License. [Upstream release](https://github.com/vercel/geist-font/releases/tag/v1.9.2) · [Bundled license](../src/studio/fonts/OFL.txt)

## Reproduce the browser check

```sh
RIFFGLASS_STUDIO_TEST=1 RIFFGLASS_CHROME="/path/to/chrome" node --test test/studio.test.mjs
```

The test opens an isolated localhost session, opens a layered edit, uses the safe-area and zoom controls, checks a typed source mistake and its location, reloads a draft, and saves against the revision. It also previews and captures a game, selects the event frame, and verifies binding navigation, keyboard controls, a 393-pixel layout, and rejection of an unrelated Origin.
