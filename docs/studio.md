# Riffglass Studio

Studio opens a local project in a browser with its source, target inspector, picture preview, timeline, and job history.

```sh
riffglass init stage-workshop --template stage
cd stage-workshop
riffglass studio --allow-write --allow-jobs
```

Open the link printed by the CLI. It includes an access token for this session. Studio binds to 127.0.0.1 and uses a free port by default. Use `--port` to choose a fixed port. Keep the terminal open while using Studio.

1. Select **KineticSignal** to inspect scene nodes and source bindings. Click a timeline clip, scrub, or enter a frame number. The inspector follows the selected clip and shows its camera and caption. **SignalBroadcast** adds overlay lanes and a dissolve.
2. Open **Source** and change the orthographic height from `5.3m` to `5.3s`. **Check** shows the compiler's unit error. **Go to source** selects the location. Restore a length, check the draft, then choose **Apply** to save against the source revision you opened. The tab retains a draft across reloads when browser session storage is available.
3. Select **DockingBay** and choose **Capture** with the included `solve.json`. Once the job finishes, select **DockReview** and go to frame 12. The preview shows the docked module at 00:00.500. Use **Render** to write an MP4 or select **PNG and WAV**.
4. The **Jobs** panel shows output paths, cancellations, and diagnostic failures. The Studio and MCP panels share the project's completed job history.

Without flags, Studio supports source reads, draft checking, target inspection, and picture previews. `--allow-write` enables revision-checked applies. `--allow-jobs` enables artifact-producing commands. Add `--allow-gpu` to make WebGL delivery available, with `--chrome` to select a Chrome executable.

The current workspace plays software picture previews and shows stereo mix peaks for edits with sound. Studio waveform editing, native installers, interactive game embedding, and certified accessibility profiles remain release work. The VS Code extension provides richer text-editor commands. [Editor setup](editor.md)

## Reproduce the browser check

```sh
RIFFGLASS_STUDIO_TEST=1 RIFFGLASS_CHROME="/path/to/chrome" node --test test/studio.test.mjs
```

The test opens an isolated localhost session, checks a typed source mistake and its location, reloads a draft, saves against the revision, captures the game, and selects the event frame. It also verifies keyboard tab navigation, a 393-pixel layout, and that an unrelated Origin cannot access the API.
