# Riffglass Studio

Studio opens a local project in a browser with its source, target inspector, picture preview, timeline, and job history. Meshes and games show their initial view. Film targets show rendered frames and clip thumbnails.

```sh
riffglass init stage-workshop --template stage
cd stage-workshop
riffglass studio --allow-write --allow-jobs
```

Open the link printed by the CLI. It includes an access token for this session. Studio binds to 127.0.0.1 and uses a free port by default. Use `--port` to choose a fixed port. Keep the terminal open while using Studio.

![Signal Broadcast in Studio, with the picture monitor, layered timeline, and delivery controls](media/studio.png)

1. Select **Signal Broadcast** to see picture-in-picture, a transparent title, and a dissolve on separate timeline lanes. The picture lane samples several frames from wider clips. Click a clip or drag on the ruler to seek. The timeline header shows the current clip and has buttons to jump between cuts. Zoom in for tighter frame selection or collapse the timeline to make room for source. Use the safe-area button beside the frame field to see the 5% and 10% insets.
2. Select **Bindings** to follow a declaration into the source editor. Change the orthographic height from `5.3m` to `5.3s`. **Check** shows the compiler's unit error, and **Go to source** selects its location. Restore a length, check the draft, then choose **Apply** to save against the source revision you opened. The tab retains a draft across reloads when browser session storage is available.
3. Select **DockingBay** and choose **Capture** with the included `solve.json`. Once the job finishes, select **DockReview** and go to frame 12. The preview shows the docked module at 00:00.500. Press **Play** to hear the docking cue from that exact frame. In **Delivery**, choose **WAV master and stems** to export the stereo master and a synchronized `effects.wav`. Use **PNG and WAV** for both intermediates or an MP4 profile for playback. [Film mix and stems](audio-mix.md)
   For an authored 3D game, choose **Compact · lossless** under **Take format** to force [indexed poses and compressed meshes](formats.md#recording-a-stage). **Automatic** chooses the first format that fits.
   A rally game such as Rover Rally's **TimeTrial3D** needs no script: with **Input script** left empty, **Capture** and **Trace** drive straight at full throttle. Name a script of held keys there, such as the template's `drive.json`, to capture or trace that run instead. The field offers the project's scripts with the ticks each plays: every JSON file outside `build/`, `takes/` and `packages/` whose `commands` list a game can play, leaving out a recording made of another game or build; a path can also be typed.

   **Trace** plays the same script without starting a job and lists each tick: the keys held, every state field that changed with its value before and after, and the events emitted. It shows 256 ticks at a time, and a step that fails ends the list with its error and a button to its place in the source. It works without `--allow-jobs`. Above the list is the game's picture: it opens on the game as the first listed tick finds it, and choosing a tick's name, such as **Tick 135**, draws the game after that tick, with its HUD over it. **Previous tick** and **Next tick**, or the left and right arrow keys, step the picture one tick; with Shift, ten. The entry that tells the shown tick is marked, and stepping past the listed ticks turns the list to the page that tells it. A rally game needs no script: its trace drives straight at full throttle and tells each run of steady driving as one entry. Under its picture are the clock, the gates cleared and the speed at that tick.
4. The **Jobs** panel shows output paths, cancellations, and diagnostic failures. Studio and MCP share the project's queue and job history. After reopening Studio, choose **Resume** for an interrupted job or **Retry** for a failed or cancelled attempt. [Checkpoint recovery](mcp.md#resume-a-job)

### Draft a model

Choose **Draft model** in the project navigator. Studio starts with a small bench. Try this parts list or edit the example in place.

> A wide box bench (#ef825d). Two narrow cylinders (#42b8b2) below it. A medium sphere (#ffd065) above the bench, shifted left. Overall height 45 cm.

![Studio’s parts list for a coral bench with two teal legs and a gold ball, alongside the rendered turntable, frame slider, color swatches and entry replacement checkbox](https://raw.githubusercontent.com/vaishakh3/riffglass/main/docs/media/studio-draft.png)

- Click a swatch to change a color. Drag **Turntable** or use the arrow keys to see another frame. Open **Generated source** to review the complete program. **Plan JSON** and **Download .rg** save the current plan and source without changing the project. **Esc** closes the draft. The parts list and its colors stay in this tab until you reload.
- Start with a short English list of 1–24 boxes, cylinders, cones, spheres or tori, including repeats. Give each group a count and a `#RRGGBB` color. Name earlier parts for placement. Specify an overall height in m, cm or mm. Studio uses the local `riffglass draft` parser. It suggests proportions and placement, defaults to 1 m tall and makes a two-second turntable. Check the picture before saving. [Brief syntax and limits](mcp.md#draft-a-model-from-a-parts-list)
- **Replace file** replaces the **entire entry module** with the generated `Model` and `Film`. For a separate project, run `riffglass init bench --template asset` and open Studio there. Saving requires `--allow-write`, a project that compiles, no pending source or control edits, and the confirmation checkbox. Studio rechecks the original revision, generated source and reviewed Film before writing. Other files stay on disk even when the new entry no longer imports them.
- Studio opens **Split** at the reviewed frame. Edit the program or use **Controls** to adjust the colors, camera elevation, framing and duration. **Undo** and **Redo** in Controls can restore the full entry in the same tab while the saved revision matches. Use **Delivery** with jobs enabled to export.

#### Build a workshop prop

Choose **Workshop recipes** in **Draft a model**. Try **Arc Lamp**, set **Hinge height** to 240 mm, then change **Enamel** to `#ac507a`. Turn the lamp with the frame slider. Other props include **Desk Fan**, **Flat File**, **Sketchbook**, **Cedar Pencil** and **Pencil Cup**. Each offers its own controls. Select **Reset prop** to restore the current recipe’s defaults.

**Desk Plant** starts with an indigo and terracotta pot. Check **Custom glaze** to use one color instead. Enter a six-digit `#RRGGBB` value or choose a swatch. Uncheck it to restore the original finish. The plan omits `pot` unless the custom glaze is on.

Switch between **Write a brief** and **Workshop recipes** with the arrow keys while the selector has focus. Studio keeps each prop’s settings, your parts list and its repaint requests separate until you reload. Invalid values hide the preview and downloads until corrected. **Plan JSON** includes the current settings, with distances in metres and angles in degrees. **Download .rg** includes an editable standalone program with the recipe and a two-second turntable. Both downloads work in read-only mode.

**Replace file** follows the same review and undo process as a parts list. This replaces the whole entry, including any existing game or movie. Select **Generated source** before saving to check the result.

#### Repaint one group

In **Parts list**, try `A #314562 box panel. Two #ff9836 spheres lamps on the front and back of the panel.` Then enter `Repaint the front lamp (+Z) #55bbff. Keep the rear lamp #ff9836.` in **Repaint one group**. The preview identifies `lamps_front` and shows the old and new colors. Scrub half a turn to see the orange rear lamp. Use **Keep change** before editing another group, or **Undo color** to remove the last request. Both downloads include the current preview.

A swatch with its own hex value edits the list directly. Opposite faces and reused colors have separate controls even when they share a word in the list. Their swatches fill in an exact-ID request. Each request overrides one group while the original text stays visible. Editing the parts list clears the overrides. All copies in a row still share a control. Try `Repaint id lamps_back #34b677` when a name is ambiguous. The [offline repaint parser](javascript-api.md#repaint-one-group) accepts one change at a time. Studio allows 12 changes totaling up to 8,192 UTF-8 bytes. **Keep change** only keeps the color in the draft. Saving the entry still requires confirmation.

### Review a contact sheet

Open **Contact sheet** beside the monitor for a mesh or film. Select a picture to inspect it. Use **←**, **→**, **Home** or **End** on a picture to move through the set. **Save PNG** downloads the complete labelled sheet. Review works with read-only source and jobs off.

- For a mesh, start with the six fitted angles. Select **All eight** and **Update** for the low and rear views. **Find part** marks which views sampled a named group and selects its first hit. The panel lists size, frame coverage and parts missed across the entire sheet. A thin detail can fall between rays. **Unknown** means a truncated list could have omitted that hit.
- For a film, Studio picks up to six moments across the timeline. Name a shot in **Review shot**, set **Count** to 2–8 or use **By number** for 1–8 distinct, zero-based frame numbers in any order. For example, compare `89, 90, 91` either side of a cut at 90. Select **Update**, choose a picture, then **Go to frame** to seek the saved timeline.
- Select an object in the scene tree before opening the sheet, or enter its ID in **Subject**. Set **Margin (%)** to `5` to flag geometry inside the outer five percent. The details show object pose, frame coverage, visibility and blockers. For a recording with sub-tick contact data, enter the numeric field name in **Event fraction**. The selected event shows its tick and fraction when available.
- To check a detail, enter an exact **Part key** such as `face/letters` on the subject, then choose **Update**. Studio suggests keys from the last review of that subject, including hidden parts. You can type a key even if it’s missing from the list. Leave the field empty to check the whole object. Margin, coverage and visibility now measure the selected part, and **Blocked by** can identify another part of the same object. Pose and automatic frame selection still follow the object. With fewer than four rays through a part, visibility is unknown. [Review the picture](render-quality.md#check-the-framing) before deciding whether to change the shot.

To inspect an edit, change the source in **Source** or **Split** and choose **Review draft**. This uses only the open file’s unsaved text. Other files come from disk. For a control, choose **Preview change** and then **Contact sheet** in the proposed edit. Both paths leave the monitor and project source unchanged.

**Compare with saved** requests the same angles or absolute frame numbers on the saved output. Drag the divider slider to reveal saved pixels on the left and proposed pixels on the right. A changed-pixel count identifies where to look. It measures exact differences at the sampled resolution, including changes in fit, framing or timing. The details and downloaded PNG still describe the proposed version. If a frame no longer exists in both versions, choose frame numbers in their overlap. **Keep these frame numbers** pins the current selection while changing **Source** or **Subject**.

![Six views of a portable radio in Studio. A divider in each picture compares the saved red cabinet on the left with the teal draft on the right.](media/studio-compare.png)

To try this comparison, [compose the radio example](inspection.md#six-angles-in-one-call), start Studio in the radio project and select **Model**. In **Split**, change the body paint from `#ac3d2f` to `#26879b` and the trim from `#8b3529` to `#235574`. Choose **Review draft**, then **Compare with saved**. In **Find part**, choose `body`. Five angles sample the body. The back shows the new trim.

Studio checks the saved fingerprint or the draft’s source revision before inspection, and pins the proposed fingerprint for updates. In write-enabled sessions, **Apply reviewed draft** rechecks both the file and the reviewed output before saving. This catches edits to imported dependencies that would change the output. Close the sheet to cancel. If the file changed on disk, keep a copy of the draft before reopening the source. The [inspection guide](inspection.md) explains the base-scene geometry measurements, layout preview, part-list limits and worker budgets.

### Describe one change

Create [South Wind](examples/breeze/) from a checkout. Use a fresh directory.

```sh
node docs/examples/breeze/create.mjs showroom
node bin/riffglass.mjs studio --project showroom --allow-write
```

Select **Breeze → Controls**. In **Describe one change**, enter `Set Housing color to persimmon` and press **Enter**. The review lists **Breeze**, **Fan** and **Still**. They share that finish. **Planter** keeps its own pot color. Compare the proposed frame and the highlighted source before choosing **Apply edit**. **Undo** restores the old color.

![The proposed persimmon fan, affected exports and source diff in Studio](benchmarks/demos/breeze/review.jpg)

The editor matches one explicit value or authored preset against controls in the selected output. It runs offline. Try a project suggestion, type up to 512 characters, or use a slider directly. A request like `Set rotor speed to 300` leaves the file alone and shows the allowed range. You can open a contact sheet or close the proposal without applying it. If another editor changes the file, review again. Omit `--allow-write` to try proposals in read-only mode.

### Edit a control

String controls whose saved value is a six-digit hex color include a swatch beside the editable text. Incomplete colors hide the picker and preserve what you typed.

Select **Signal Broadcast** and seek to frame 120. Open **Controls**, change **Orthographic height**, and choose **Preview change**. Studio renders the proposed shot and highlights the changed source token. **Apply edit** writes the checked change and refreshes the monitor at the current frame. **Undo** and **Redo** restore the exact source for control edits made in this Studio session. Studio checks the file revision before each write. [Declaring typed controls](language.md#author-inspector-controls)

![Studio reviewing an orthographic camera adjustment with the proposed frame and source diff](media/studio-controls.png)

Without flags, Studio supports source reads, draft checking, target inspection, and picture previews. `--allow-write` enables revision-checked applies. `--allow-jobs` enables artifact-producing commands. Add `--allow-gpu` to make WebGL delivery available, with `--chrome` to select a Chrome executable.

Open **Quick open** with **⌘ K** or **Ctrl K**, then search by output name, kind, destination path, or source file. Use **↑** and **↓** to select a match, **Enter** to open it, and **Esc** to dismiss the list.

Open **Library** in the top bar to see every output with its picture: a model on its turntable, a game at its first tick, and a film at its middle frame. Filter by kind, then choose a card to open that output. A film whose take is missing shows the reason in place of a picture. Pictures are drawn one at a time and kept until the project changes; a large project fills in slowly. The Library lists exported outputs only, not unexported assets, imported files, or the parts inside a scene.


For a film showing a 3D scene, the Inspector’s **Scene** section is a tree of the scene’s objects and groups under the playhead. Each row gives the world position, turn and scale at the shown frame, the number of keys, and any clip it plays; the numbers follow the playhead. Fold a group with a click or **←** and **→**, and move with **↑** and **↓**. Choose a row to graph that object’s own keyed motion over the clip: one line for each of X, Y, Z, turn and scale that changes, each drawn to its own range, with the value at the playhead beside it. A numbered mark sits at each key; choose one to move the playhead there. Keys outside the clip are counted, not shown. Edit the keys in the source. The graph is read-only.

Open **Camera path** for a 3D scene or a recorded 3D game window on the base track. **Lens** shows the field of view or orthographic height, roll, and any focus distance, aperture and [shutter angle](render-quality.md#shutter-angle-by-shot). **Eye** and **Aim** show world coordinates, including travel with a subject and delayed tracking. Each changing value has its own vertical range. The graph uses up to 120 frames from the current clip. The numeric readout follows the exact selected frame, even on longer shots. Click a **View**, **Focus** or **Shutter** key to seek to its nearest displayed frame. The times follow the edit through trims and speed changes. A key at the cut belongs outside the outgoing shot.

For an unknown name (`RG205`), the status bar offers up to three module names or builtins one edit away, such as **Replace pedestl with pedestal**. A tooltip beginning with “Then” tells you which error remains. In a function, use `let` for local variables. In a call, use `box(width = 1m, height = 2m, depth = 0.2m)`. If you wrote `const` locally or used colons for argument labels, `RG101` explains the syntax. Studio offers these replacements only when the edited program passes the compiler.

Choose a fix to change and recheck the draft. For an error in another file, open that draft from the diagnostic and check it first. Typing or switching files clears old suggestions. Review the result and use **Apply** to save the project source.

When a check passes but the source declares a local, constant or function nothing uses, or a `use` line that brings in nothing used, the status bar adds the first such warning, such as **RG801 The constant orphan is never used. (and 1 more)**. **Go to source** opens its place, and **Remove orphan** takes the line out of the draft where one line holds the whole declaration.

The tree does not select an object in the picture, jump to its source, or edit it. Scenes inside layered tracks and 3D games are not shown.
Click **Focus monitor** to hide the project and inspector panes while keeping the timeline and playback controls. With the picture monitor focused, **F** toggles that view, **Space** plays or pauses, and **←** and **→** step one frame. Hold **Shift** to step ten. Use **[** and **]** to jump to the previous or next cut with focus in the monitor or on a timeline button. Both tab bars support arrow-key navigation. **Mute** affects the monitor while delivery uses the authored mix. The software preview shows stereo mix peaks for the first 30 seconds of an edit.

### Work in Split

Choose **Split** to keep the picture and source visible together. Drag the divider or focus it and use **←** and **→** to change the pane widths. On narrow screens, the source editor sits below the transport. **Check** compiles a draft. **Go to source** selects a diagnostic in the editor, and **Apply** saves the revision and refreshes the current frame. **Focus split workspace** gives both panes more room.

Studio keeps unsaved edits in the tab and under `build/_studio-drafts` in the project. It sends the latest change after 400 ms without typing. Hiding the tab or leaving the page sends pending drafts immediately. Small requests can continue during navigation, with a shared 60 KiB allowance for this batch and control changes sent first. A large source file, interrupted connection or abrupt browser shutdown can leave the last edit only in the tab. Save important work before closing Studio.

When the next Studio finds a kept source draft, it opens the edited file and reports **Recovered unsaved edits in main.rg**. If several files have drafts, Studio opens the entry file first when available and offers **Open …** for the others. Each has a **draft** label. Changes to the source file on disk mark the draft `RG411` to prevent overwriting newer work. Copy what you need, then discard the stale draft. Saving or discarding clears the kept copy. Studio keeps drafts for up to 64 files.

A control value waiting for **Apply edit** reappears with **Not applied. The source has …** until you apply it, choose **Reset**, or the source value changes. Recovery leaves source files untouched.

![Signal Broadcast at frame 120 beside its Riffglass source and declaration bindings](media/studio-split.png)

### Preview and delivery

For a film with a lens or path tracing, **Preview quality** sits next to the monitor title. Use **Layout** (480 × 270) to check cuts and composition with a pinhole camera. A traced shot uses raster lighting with shadows off. An interior lit entirely by emitting surfaces gets a temporary sky and key light. Filmstrip and library thumbnails also use Layout.

Switch to **Draft** (256 × 144) to check depth of field. It keeps focal distance, aperture and blade count. A traced shot has at most four paths per pixel, one indirect bounce, 8,192 photons and denoising on. A raster lens uses four views. **Authored** (320 × 180) keeps the full lighting and lens settings. All three show one instant of the edit. They also apply to inserts and control previews. The **Delivery** settings, including shutter samples and output dimensions, are independent.

Studio keeps the last inspected film in memory for subsequent frames, curves and estimates. A separate worker draws the monitor. Scrubbing away from an expensive traced preview cancels that request. Each reuse verifies the bytes of the source files, manifest, lockfile, installed packages and other inputs consumed by that film. Changing a mesh or recording on disk can require reopening a film even when the code stays the same.

Select **Signal Scope** to inspect the feathered camera inset and polygon title. **Details** lists active layer masks. In **Controls**, preview a change to **Scope feather** at the current frame. [Signal Scope recipe and layouts](compositing.md#try-signal-scope)

For a film, **Delivery** offers proxy, 1080p, and 4K MP4 profiles alongside the default sizes. Choose **Shot** to render only a named portion of the timeline. **Sampling** controls spatial edge coverage and shutter averaging. Choose 4 or 8 samples for a first pass. Try 16 or 32 if fast motion leaves visible gaps. The estimate below the controls shows dimensions, frame count, and the increase in raster work so you can choose a profile before queuing the job. [Render quality](render-quality.md)

When a film contains a traced shot, **Delivery** also offers [OpenEXR](path-tracing.md#linear-openexr-plates) in three sizes. Select **Linear RGBA** for the scene before grading or **RGBA + guides + mattes** for 23 channels including depth, normals and Cryptomatte. The estimate counts primary rays, photons and uncompressed storage. Choose a traced shot if another part of the film uses a layer or raster output. A plate contains only picture. Use **WAV master and stems** to deliver the sound separately.

Playback uses the 48 kHz stereo export mix in blocks of up to two seconds. Studio advances the picture against the audio output clock and skips picture frames when rendering falls behind. If an audio block is late, Studio holds the last buffered frame until sound resumes. Seeking, switching targets, opening source, or hiding the page stops playback. Studio checks the target revision on picture and audio requests so external edits require reopening the target. [Web Audio timing](https://www.w3.org/TR/webaudio/#dom-audiocontext-getoutputtimestamp)

Numbered PNG and JPEG sequences appear in the picture lane after they are imported and referenced with `imageSequence`. Click the clip to seek to its first visible frame. The monitor reports the original image number for a direct sequence preview, while the inspector reports its source rate and image count. [Import a numbered range](media.md#cut-a-numbered-image-sequence)

In a Rover Rally project, capture a run and open **Checkpoint Refresh**. The inspector's **Current clip** section shows the rebind and the named camera socket. Open **Controls** to preview a wheel-radius change against that same captured frame. [Take appearance workflow](language.md#replace-appearance-in-a-take)

In the `asset` template, select **Creek Crossing** to see its dimensions and **Named parts** in the inspector. Preview a **Creek span** control edit, apply it, and choose **Build** to export the updated mesh, collision proxy, and atlas. The **Deck finish** control sets the material on the `deck` key for both bridge variants. [Bridge source and key contract](language.md#name-mesh-parts-and-override-materials)

When the selected asset uses a texture, the monitor shows the mapped finish and the inspector reports the texture dimensions. [Sample textured bridge](language.md#map-a-texture-to-a-mesh)

![Dock Review at frame 12, with the captured docking cue beginning under the playhead in the stereo waveform](media/studio-audio.png)

Studio waveform editing, interactive game embedding, native installers, and accessibility certification remain release work. [VS Code setup](editor.md)

![Riffglass Studio source mode showing typed code and declaration bindings](media/studio-source.png)

Studio bundles Geist Sans and Geist Mono 1.9.2 locally under the SIL Open Font License. [Upstream release](https://github.com/vercel/geist-font/releases/tag/v1.9.2) · [Bundled license](../src/studio/fonts/OFL.txt)

## Reproduce the browser check

```sh
RIFFGLASS_STUDIO_TEST=1 RIFFGLASS_CHROME="/path/to/chrome" node --test test/studio.test.mjs
```

The tests open an isolated localhost session and verify keyboard switching, monitor focus, cut navigation, filmstrip alignment, timeline collapse, and time labels at phone widths. They resize Split with a mouse and keyboard, check that it stacks on phones, follow a diagnostic within Split, and verify that applying a recovered draft refreshes the same frame. They also preview a camera change, apply and undo it, then redo it and check the resulting source bytes. A captured game provides exact audio offset, buffering, mute, and cancellation checks in Chromium at a 390-pixel viewport. A server test rejoins two audio preview blocks and compares them byte for byte with the export mix.
