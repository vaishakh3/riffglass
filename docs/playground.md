# Playground

The playground is a web page that compiles and draws Riffglass code as you type, with nothing to install. It runs the same compiler, evaluator and renderers as the `riffglass` command, in the browser.

## What it shows

- **A model** (`export Thing to "thing.glb"`): lit from a fixed sun and sky; drag the picture, or focus it and use the arrow keys, to look around.
- **A film** (`export Film to "film.mp4" at 30fps`): play, pause and scrub its timeline. 3D scene shots are drawn with WebGL2; anything else is drawn by the software film renderer at half size.
- **A game** (`export Play to "play.html"`): the same page `riffglass build` would package, run in a frame beside the code. Select it and play with the keys it names; editing the code starts it again. Its save slot does not outlast the page.
- **Problems**: the first compile or evaluation error, with its code and line. Select the message to move the cursor there. The last good picture stays up.
- **Copy link** puts the whole source, compressed, after the `#` of the address, so a link opens with the same code. Nothing is sent to a server.

## What it does not do

- **Add files** (or dropping files on the code) puts up to 16 files beside the code: `.rg` files for `use "name.rg"`, PNG, JPEG or WebP images for `textureFile("name.png")`, and `.glb` models up to 4 MB for `meshFile("name.glb")`. A rigged model's animations play with `.playing(name)`; a wrong name is answered with the names the file has. A model's base-color images come with it; the browser decodes them, so a picture can differ slightly from the installed command's. An image larger than 512 pixels a side is scaled down to fit and loses any transparency. An installed project reads images through `riffglass ingest` instead, so the `textureFile` path differs there. **New file** makes an empty `.rg` file under a name you give. An added `.rg` file opens in the editor when its name is pressed, and `main.rg` brings the main code back; a mistake in an added file is reported with its name. The code and the files are kept in this browser (IndexedDB), so a reload brings them back; picking an example replaces the code and keeps the files. A copied link carries the main code and the added `.rg` files, not images or models; the button says how many were left behind. A page opened from a link shows that work and leaves the work kept in the browser alone until something is changed; from then on the linked work is what is kept.
- **Download GLB** saves the model on screen as the GLB the installed command would write, except that its images are stored unpacked, so a textured file is larger. **Download picture** saves the film frame on screen as a PNG. It does not write MP4, takes or game packages.
- Takes, media, fonts and subtitles report an error. Packages are not available. Images made by code (`checker`, `stripes`, `bricks`, `noise`, `relief`, `occlusion`) work without any file.
- A game's take and replay downloads, and loading a replay, have not been tried here. Filming a take needs the installed command.
- Text in films is not shaped, because the page does not load the typography engine.
- It compiles and draws in a worker, so typing stays live during a heavy recipe (a large Boolean cut, a traced `occlusion`); the status reads "Working…" until it finishes. An edit made while a recipe is running stops it and starts on the new code; the last picture stays until the new one is drawn. This needs a browser with module workers and `OffscreenCanvas`.
- It needs a browser with import maps and compression streams. Its browser test runs in Chrome, Firefox and Playwright's WebKit build on Linux, where WebKit has no WebGL2 and draws in software. Safari itself, and any phone browser, have not been tried.

## Build and host it

`npm run playground` writes the site to `dist/playground`: static files, with no server code. Serve that folder from any web host. Opening `index.html` straight from disk does not work, because browsers do not load modules from `file:` addresses.

For a host that builds from the repository, the build command is `npm run playground` and the folder to serve is `dist/playground`. The repository holds no deployment of its own.

[Browser test](../test/playground.test.mjs)
