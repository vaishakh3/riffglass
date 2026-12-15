# Install Riffglass from an archive

Use Node.js 22 or newer. Riffglass is a prerelease. These instructions start with a local npm archive from a source checkout. You can build and play the first game without a web server, FFmpeg or a separately installed Playwright browser.

## Build a game in a new directory

If you already have a trusted `riffglass-0.1.0.tgz`, skip straight to the second block. Otherwise, run these commands at the root of the Riffglass checkout.

```sh
npm run check:pack
npm pack --offline --ignore-scripts
```

From the folder containing the archive, run the following. The install needs access to npm dependencies or a populated npm cache. It skips optional desktop and film tools.

```sh
mkdir first-game
cd first-game
npm init -y
npm install --ignore-scripts --omit=optional ../riffglass-0.1.0.tgz
npx --no-install riffglass init yard --template game
npx --no-install riffglass check --project yard
npx --no-install riffglass build Switchyard --project yard
```

Open `yard/build/play/switchyard.html` directly in a browser. Edit `yard/main.rg` to change the game, then repeat the build command. Keep projects outside `node_modules` so an upgrade leaves your edits intact.

To record the supplied solution, use the input file that came with the template.

```sh
npx --no-install riffglass capture Switchyard --input solve.json --project yard
```

The command writes `yard/takes/final.take` and the replay path appears in its output. For 3D, create another project with `npx --no-install riffglass init dock --template stage` and build `DockingBay` with `--project dock`.

## Use the JavaScript package

Save this as `targets.mjs` inside `first-game` and run `node targets.mjs`.

```js
import { openProject } from 'riffglass';

const yard = openProject('yard');
console.log(yard.targets());
const game = yard.game('Switchyard').start();
console.log(game.step(['up']).tick);
```

The last line prints `1`. See the [JavaScript API](javascript-api.md) for model export and film tools. For a ready-to-use example, export the bundled bridge as a Wavefront OBJ with a material file.

```sh
npx --no-install riffglass init bridge --template asset
node node_modules/riffglass/docs/examples/tools/to-obj.mjs bridge CreekCrossing bridge.obj
```

Most guides give paths relative to a source checkout. The installed examples live under `node_modules/riffglass/docs/examples/`. Copy a complete project directory, including its `.rg` modules and both `riffglass*.json` files, to a writable location before building. Benchmark scripts, test fixtures and full-resolution comparison media live in the [source repository](https://github.com/vaishakh3/riffglass).

## Try a glider or a turntable

Run these commands in `first-game` after the minimal install. Each generator copies the shared Workshop modules it needs into a new directory. Pick unused project names.

```sh
node node_modules/riffglass/docs/examples/zephyr/create.mjs post
npx --no-install riffglass build Zephyr --project post
```

Open `post/build/play/zephyr.html`. Hold Space to lift the paper glider and release to dip. The [Zephyr guide](examples/zephyr/README.md) shows how to turn your flight into a film.

```sh
node node_modules/riffglass/docs/examples/breeze/create.mjs showroom
npx --no-install riffglass render Breeze --project showroom --glb --glb-subdivisions 4
```

The [South Wind turntable](examples/breeze/README.md) writes an animated GLB. For the same motion from JavaScript, use `openProject('showroom').film('Breeze').animationGlb({ subdivisions: 4 })`. Neither example above needs an encoder or a browser automation tool. Commands in the example guides that use `scripts/`, `test/` or `benchmarks/` require a source checkout with its development dependencies.

## Try the films in the README

The archive includes the projects and artwork. The film links below open MP4 files hosted on GitHub.

- [*Evening Service*](https://raw.githubusercontent.com/vaishakh3/riffglass/main/docs/benchmarks/demos/tidelands/Evening.mp4) follows a ferry along the inlet in [Tidelands](examples/tidelands/README.md). Copy `node_modules/riffglass/docs/examples/tidelands` to `harbor` in `first-game`. Run `npx --no-install riffglass build Tidelands --project harbor` and open `harbor/build/play/tidelands.html`.
- [*Solstice*](https://raw.githubusercontent.com/vaishakh3/riffglass/main/docs/benchmarks/films/Solstice.mp4) follows the light through two layers of glass. Run `npx --no-install riffglass init citrus --template stage`. Copy `node_modules/riffglass/docs/examples/solstice.rg` over `citrus/main.rg` in this new project, then run `npx --no-install riffglass build SolsticeBottle --project citrus`. See the [path tracing guide](path-tracing.md#solstice) for a one-frame preview.
- [*Golden Hour*](https://raw.githubusercontent.com/vaishakh3/riffglass/main/docs/benchmarks/demos/solstice-campaign/golden-hour-720p.mp4) is one of three [Les Heures editions](solstice-campaign.md). Run `node node_modules/riffglass/docs/examples/solstice-campaign/create.mjs hours` to create the project. Replace `NÉROLI` in `hours/brief.rg` with five to twelve capitals, then run `npx --no-install riffglass check Campaign --project hours`.

WebGL film delivery also needs Playwright, Chromium, FFmpeg and FFprobe. The minimal install above skips Playwright. To add it from `first-game`, run `npm install --omit=optional playwright@1.65.1` and `npx --no-install playwright install chromium`. Follow the film guides for FFmpeg requirements. Where a guide runs `node bin/riffglass.mjs` from a source checkout, use `npx --no-install riffglass` in your project.

## Review the archive

From a source checkout, run `npm run check:pack` before sharing an archive. This works offline, without Git or a dependency install. It compares the actual file names reported by an npm dry run with the individually reviewed paths in `package.json`. The same check runs before a normal npm publish. npm can include extra README and licence files at the root or match names with different capitalisation. Remove or move those files before sharing. To include new files, add their names to the appropriate brace group. Keep local builds, takes, recordings and save files out of these groups.

The check reviews paths only. Review edits to approved files separately, including any example input, output measurements, art and credits. Use `npm pack --offline --ignore-scripts --dry-run --json` to examine every shipped file and size. A plain `npm pack` does not invoke the review command.
