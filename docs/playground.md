# Browser playground

Open the playground and change **Enamel** on the turning harbor lantern. Move **Lens height** to stretch the glass and rails together. The preview updates as the compiler checks the new code. Choose **Beacon · Model** under **Preview** to turn the lantern yourself, inspect the parts and download a GLB.

![Turning beacon source and six live settings alongside its paused lantern preview](playground/film-1280.png)

[See the phone layout](playground/film-390.png) · [Run locally](#run-locally)

## Try a different idea

| Example | Try changing | What you can take away |
| --- | --- | --- |
| Turning beacon | Enamel, light, lens, rails, camera angle, duration | A lantern GLB and a still from its turntable |
| Cut and smooth | Finish and bore radius | A bracket GLB |
| A tree that grows itself | Leaves and branch levels | A generated tree GLB |
| A camera that moves | Car color, field of view and camera lag | A flyby frame |
| Images from code | Stone tint, pattern and relief | A textured rock GLB and a scene frame |
| Night lights | Lamp color, strength and bloom | A lit scene frame |
| A shape that moves | Tint and stretch | A frame of a moving mesh |
| A game to play | Rover, goal and step distance | A playable preview and game source |
| Rover Rally | Wheel radius shared by the 3D and top-down games | Two playable previews and a rover GLB |

**Save source** downloads the file open in the editor. Save your changes before picking another example. Switching examples replaces `main.rg` and keeps added files.

## Edit the model, film or game

- Drag a model or focus it and use the arrow keys. **Inspect parts and materials** lists the first 24 mesh parts in mesh order with their base color or texture, metallic and roughness factors, and triangle counts. The overall dimensions and counts cover the full model.
- Play or pause a film and scrub its timeline. A reduced-motion preference starts playback paused. **Download picture** pauses and saves the current frame as a PNG. **Download GLB** saves the model. Images embedded in the GLB use uncompressed storage, which can make the file larger than a CLI build.
- Start a game in its frame and use the keys shown there. Changes restart the game. A save slot lasts only for this page.
- Select the line number on a control to jump to its literal. **Undo** and **Redo** cover the last 50 control edits. A slider drag counts as one edit. Changing the source directly, changing targets or adding or removing files resets this history.
- Press Enter or leave a text or number field to apply it. Escape restores its previous value. In the source editor, Tab indents and Escape followed by Tab leaves the editor. Select an error message or press Enter on it to reach the problem. The last good picture stays visible while the source has an error. Downloading that picture or model is disabled until the source compiles again.

## Add your own controls

Paste this complete program into the editor.

```riffglass
const paint: String = control("#349e96", label = "Finish")
const size: Length = control(0.5m,
    min = 0.2m, max = 1m, step = 0.05m, label = "Radius")

const Orb = sphere(size, 48).smooth().paint(paint)
export Orb to "orb.glb"
```

The first 24 controls referenced by the selected export appear automatically. A typed `const` can hold a number, a string or a Boolean. Give numeric controls a minimum, maximum and step in matching units. Six-digit hex colors get a picker. Other strings get a text field. A caption stays editable as text if you enter a hex value. The browser uses compiler locations to replace the selected literal, including in an imported file.

## Keep or share work

**New file** creates another source file. Select its name or `main.rg` to switch. **Add files** or drop files on the editor to add up to 16 files.

- Import `.rg` files up to 200 kB with `use "parts.rg"`.
- Load PNG, JPEG or WebP images with `textureFile("name.png")`. The browser makes textures opaque and fits them within 512 × 512 pixels. A CLI project uses `riffglass ingest` for images.
- Load a GLB up to 4 MB with `meshFile("name.glb")`. Use `.playing(name)` for rigged animations. Embedded PNG and JPEG images fit within 512 × 512 pixels by default. [Explicit requests](formats.md#imported-glb) can raise that to 1024 × 1024. An upload with larger maps must fit 8 MiB of decoded images, including those cached before the worker selects a target. Targets using larger maps also share the 8 MiB texture allowance. For trusted models, select **32 MiB for GLB textures** before adding the file to raise the combined limit for this page. The larger upload allowance includes other loaded models. Browser checks can count repeated maps separately. The selection resets after a reload and stays out of shared links. The 4 MB file limit still applies. Use the [project setting](formats.md#imported-glb) and the CLI for larger files up to 16 MiB. Browser decoding can differ slightly from CLI builds.

Wait for **Saved here** before reloading or closing the page. The playground starts saving edits to this browser’s IndexedDB as you type. The badge beside the file name confirms that the browser finished writing. Preview and storage run independently. **Storage off** or **Save failed** means changes may be lost. Use **Save source** for each file you want to keep. Opening the page, selecting a different preview and turning a model do not write your project. **Copy link** puts all source files in the compressed URL fragment. Anyone with the link can read them. Image and model files stay local. Opening another person's link leaves your saved work alone until you edit the linked project.

## Run locally

Run `npm run playground` and serve `dist/playground` over HTTP. For example, use `python3 -m http.server 8080 --bind 127.0.0.1 --directory dist/playground` and open [localhost](http://127.0.0.1:8080/). The site contains static files. It needs module workers, import maps, compression streams and `OffscreenCanvas`.

The browser uses the Riffglass compiler and evaluator in a worker. WebGL2 draws supported scenes at 960 × 540. Other shots and software fallback use 480 × 270, scaled up. On the software fallback, a moving slider can show a labeled 160 × 90 draft. Pausing or releasing the slider restores a full 480 × 270 picture before the browser enables downloads. Keyboard edits always produce full previews. Film text has no typography shaping. Use the CLI for MP4, production game packages, takes, media, fonts, subtitles and packages.

[Browser checks](../test/playground.test.mjs) · [Control and export checks](../test/playground-controls.test.mjs) · [Measured layouts](playground/README.md)
