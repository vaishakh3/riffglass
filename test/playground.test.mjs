import assert from 'node:assert/strict';
import { launchPlayground } from './playground-browser.mjs';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import validator from 'gltf-validator';
import { compile } from '../src/compiler.mjs';
import { projectText, rigFile } from './fixtures/light-rig.mjs';
import { examples } from '../playground/examples.mjs';
import { lineNumbers } from '../playground/gutter.mjs';
import { graphics, png } from '../src/artifacts.mjs';
import { buildPlayground } from '../scripts/build-playground.mjs';

test('the static playground includes every module needed to build a game, even without a browser', async t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-playground-files-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const engine = join(buildPlayground(join(root, 'site')), 'engine');
  const { webFiles } = await import(pathToFileURL(join(engine, 'web-package.mjs')));
  const images = await import(pathToFileURL(join(engine, '..', 'images.mjs')));
  assert.equal(typeof images.picturesIn, 'function');
  assert.equal(images.pictureKey(48, 77, 512), '48:77');
  assert.equal(images.pictureKey(48, 77, 1024), '48:77:1024');
  const controls = await import(pathToFileURL(join(engine, '..', 'controls.mjs')));
  assert.equal(typeof controls.literalEdits, 'function');
  const gutter = await import(pathToFileURL(join(engine, '..', 'gutter.mjs')));
  assert.equal(typeof gutter.lineNumbers, 'function');
  for (const path of webFiles) assert.ok(readFileSync(join(engine, path)).length > 0, path);
});

test('gutter resizes coalesce outside observer delivery while scroll and edits update immediately', () => {
  let resize, scroll;
  const frames = [], labels = [], shifts = [];
  const view = {
    ResizeObserver: class {
      constructor(callback) { resize = callback; }
      observe(element) { assert.equal(element, source); }
    },
    requestAnimationFrame(callback) { frames.push(callback); },
    getComputedStyle: () => ({ lineHeight: '20px', paddingTop: '14px' }),
  };
  const source = {
    ownerDocument: { defaultView: view }, value: 'long\n'.repeat(10000),
    clientHeight: 40, scrollTop: 0,
    addEventListener(type, callback) { assert.equal(type, 'scroll'); scroll = callback; },
  };
  const refresh = lineNumbers(source, {
    set textContent(text) { labels.push(text); },
    style: { set transform(value) { shifts.push(value); } },
  });
  refresh();
  source.clientHeight = 80;
  resize();
  resize();
  source.clientHeight = 60;
  assert.equal(frames.length, 1);
  assert.deepEqual(labels, ['1\n2\n3\n4']);
  assert.deepEqual(shifts, ['translateY(0px)']);
  frames.shift()();
  assert.equal(labels.at(-1), '1\n2\n3\n4\n5');
  source.scrollTop = 205;
  scroll();
  assert.equal(labels.at(-1), '10\n11\n12\n13\n14');
  assert.equal(shifts.at(-1), 'translateY(-25px)');
  resize();
  source.value = 'short\n';
  source.scrollTop = 0;
  refresh();
  assert.equal(labels.at(-1), '1\n2');
  frames.shift()();
  scroll();
  assert.equal(labels.length, 4);
  assert.equal(shifts.length, 3);
});

test('every playground example compiles and exports something to show', () => {
  assert.ok(examples.length >= 3);
  for (const [name, text] of examples) {
    const program = compile('main.rg', () => text);
    assert.ok([...program.exports.values()].some(item => ['Mesh', 'Video', 'Game'].includes(item.type)), name);
  }
});

test('the built playground compiles, draws, reports problems and shares links in a browser', { skip: !process.env.RIFFGLASS_CHROME, timeout: process.env.CI ? 360_000 : 120_000 }, async t => {
  const { browser, home } = await launchPlayground(t);
  const context = await browser.newContext({ viewport: { width: 1280, height: 760 } });
  const page = await context.newPage();
  page.setDefaultTimeout(process.env.CI ? 60_000 : 20_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(home);
  await page.waitForFunction(() => window.riffglassPlayground?.ready);
  const settled = (timeout = 20_000) => page.waitForFunction(() => !document.body.dataset.compiling && /^No problems/.test(document.querySelector('#problem').textContent), null, { timeout });
  // The share of the visible canvas that is not its corner color, and a digest of it to tell two pictures apart.
  const picture = async () => {
    // The worker's WebGL frame reaches the page a frame after the status that announces it.
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    const shot = (await page.locator('canvas:not([hidden])').screenshot()).toString('base64');
    return page.evaluate(async shot => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${shot}`)).blob());
      const pen = new OffscreenCanvas(image.width, image.height).getContext('2d');
      pen.drawImage(image, 0, 0);
      const { data } = pen.getImageData(0, 0, image.width, image.height);
      let [drawn, sum] = [0, 0];
      // Sample inside the rounded corners.
      const corner = (12 * image.width + 12) * 4;
      for (let at = 0; at < data.length; at += 4) {
        if (Math.abs(data[at] - data[corner]) + Math.abs(data[at + 1] - data[corner + 1]) + Math.abs(data[at + 2] - data[corner + 2]) > 24) drawn++;
        sum = (sum * 31 + data[at] + data[at + 1] * 3 + data[at + 2] * 7) % 1_000_000_007;
      }
      return { drawn: drawn / (data.length / 4), sum };
    }, shot);
  };

  // Resize the editor with the text scrolled partway down a line. The
  // numbers must track its current height and stay aligned after each resize.
  const longSource = suffix => '// line\n'.repeat(120) + 'const Tile = box(1m, 1m, 1m)' + suffix +
    '\nexport Tile to "tile.glb"' + '\n// line'.repeat(80);
  await page.fill('#source', longSource(''));
  await settled();
  await page.locator('#source').evaluate(source => {
    source.blur();
    source.scrollTop = 215;
  });
  const gutter = async height => {
    await page.setViewportSize({ width: 1280, height });
    await page.waitForFunction(height => {
      if (window.innerHeight !== height) return false;
      const source = document.querySelector('#source'), lines = document.querySelector('#lines');
      const style = getComputedStyle(source);
      const step = parseFloat(style.lineHeight);
      const numbers = lines.textContent.split('\n');
      const first = Number(numbers[0]) - 1;
      const shift = lines.getBoundingClientRect().top - source.getBoundingClientRect().top;
      const top = shift + parseFloat(style.paddingTop);
      return first > 0 && top <= 0 && top > -step && Math.abs(shift - (first * step - source.scrollTop)) < 1 &&
        numbers.length === Math.ceil(source.clientHeight / step) + 2 &&
        numbers.every((number, i) => Number(number) === first + i + 1);
    }, height);
    return (await page.textContent('#lines')).split('\n').length;
  };
  const short = await gutter(560);
  assert.ok(await gutter(760) > short);
  // A jump from the diagnostic must reveal both the caret and its number.
  await page.fill('#source', longSource('.paint(4)'));
  await page.waitForFunction(() => document.querySelector('#problem').textContent.startsWith('RG204 line 121:'));
  await page.click('#problem');
  await page.waitForFunction(() => {
    const source = document.querySelector('#source'), lines = document.querySelector('#lines');
    const row = lines.textContent.split('\n').indexOf('121');
    const style = getComputedStyle(lines), step = parseFloat(style.lineHeight);
    const top = lines.getBoundingClientRect().top + parseFloat(style.paddingTop) + row * step;
    const bounds = source.getBoundingClientRect();
    return document.activeElement === source && source.value.slice(0, source.selectionStart).split('\n').length === 121 &&
      row >= 0 && top >= bounds.top && top + step <= bounds.bottom;
  });

  for (const [index, [name, text]] of examples.entries()) {
    await page.selectOption('#example', String(index));
    await settled();
    assert.equal(await page.inputValue('#source'), text);
    if (await page.isVisible('#game')) continue;
    const { drawn } = await picture();
    assert.ok(drawn > 0.01, `${name} drew on ${(drawn * 100).toFixed(2)}% of the picture.`);
  }

  // The worker builds its own graphics helpers. Exercise both axes of
  // the brushed highlight through the published page and its renderer.
  const grain = async degrees => {
    await page.fill('#source', `const centre = point3(0m, 0m, 0m)
const brass = sphere(0.8m, 32).smooth().paint("#e3bb7a").material(1, 0.26).brushed(0.94, ${degrees}deg)
const face = perspective(point3(0m, 0m, 3m), centre, 42deg)
const world = scene3d([object3d("ball", brass, centre)], face, "#020204").lit(point3(1m, 2m, 4m))
video Bronze {
    let cue = card("", "", 1s).score(tone(400, 800ms))
    let level = audioLevels(cue).at(125ms)
    sequence [sceneShot(world, 1s).graded(1 + level)]
}
export Bronze to "bronze.mp4" at 24fps`);
    await settled(process.env.CI ? 60_000 : 20_000);
    const { drawn, sum } = await picture();
    assert.ok(drawn > 0.03, 'The brushed sphere is visible.');
    return sum;
  };
  assert.notEqual(await grain(0), await grain(90), 'The highlight turns with the grain.');

  // A game is the packaged page in a frame: it starts on a key, steps, and draws its scene.
  const game = page.frameLocator('#game');
  const playGame = async (text, name, key) => {
    await page.fill('#source', text);
    await page.waitForFunction(name => [...document.querySelector('#target').options].some(option => option.value === name), name);
    await page.selectOption('#target', name);
    await page.waitForFunction(() => !document.body.dataset.compiling && /^No problems/.test(document.querySelector('#problem').textContent) && !document.querySelector('#game').hidden);
    await game.locator('canvas:visible').first().waitFor();
    const still = (await game.locator('canvas:visible').first().screenshot()).toString('base64');
    // Different frame widths put Play at different heights.
    await game.locator('#menu-play').click();
    await page.keyboard.down(key);
    await game.getByText(/^Tick [1-9]\d/).waitFor().catch(async error => { throw new Error(`${name}: ${await game.getByText(/^Tick/).textContent()}; ${errors.join(' | ')}`, { cause: error }); });
    await page.keyboard.up(key);
    assert.notEqual((await game.locator('canvas:visible').first().screenshot()).toString('base64'), still, `${name} drew a different picture after ${key}.`);
  };
  await playGame(examples.find(([name]) => name === 'A game to play')[1], 'Collect', 'ArrowRight');
  // A Rally game starts from its button and takes the up arrow as throttle.
  for (const name of ['TimeTrial3D', 'TimeTrial2D']) {
    await page.fill('#source', examples.find(([name]) => name === 'Rover Rally')[1]);
    await page.waitForFunction(() => document.querySelector('#target').options.length === 3);
    await page.selectOption('#target', name);
    await page.waitForFunction(() => !document.body.dataset.compiling && /^No problems/.test(document.querySelector('#problem').textContent) && !document.querySelector('#game').hidden);
    // The frame may still hold the previous game for a moment.
    await game.getByRole('heading', { name: new RegExp(name, 'i') }).waitFor();
    await game.getByRole('button', { name: 'Start run' }).click();
    await page.keyboard.down('ArrowUp');
    await game.locator('#speed').filter({ hasText: /^[1-9]/ }).waitFor();
    await page.keyboard.up('ArrowUp');
  }
  // The shipped stage template, with a save slot and sounds, runs from the same page.
  await playGame(readFileSync(new URL('../templates/stage/main.rg', import.meta.url), 'utf8'), 'DockingBay', 'ArrowUp');

  // A film has a clock that the slider sets; a model has none and turns under the pointer.
  await page.selectOption('#example', '0');
  await settled();
  await page.click('#play');
  await page.fill('#time', '0.5');
  await page.waitForFunction(() => /^1\.50 \/ 3\.00 s$/.test(document.querySelector('#clock').textContent));
  await page.selectOption('#target', 'Beacon');
  await settled();
  assert.ok(await page.isHidden('.transport'));
  const before = await picture();
  const box = await page.locator('canvas:not([hidden])').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const frames = await page.evaluate(() => Number(document.body.dataset.frames));
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 30, { steps: 4 });
  await page.mouse.up();
  await page.waitForFunction(frames => Number(document.body.dataset.frames) > frames, frames);
  const after = await picture();
  assert.ok(after.drawn > 0.01 && after.sum !== before.sum, 'Dragging turned the model.');

  // A heavy recipe runs in the worker: the page keeps drawing frames and says it is working.
  await page.fill('#source', 'const Ball = sphere(1m).subtract(box(1m, 1m, 3m)).unwrap()\ninput shade: Texture = occlusion(Ball, 256)\nconst Shaded = Ball.withShadeMap(shade)\nexport Shaded to "ball.glb"');
  await page.waitForFunction(() => document.querySelector('#problem').textContent === 'Working…');
  const waited = await page.evaluate(async () => {
    const start = performance.now();
    for (let frame = 0; frame < 10; frame++) await new Promise(done => requestAnimationFrame(done));
    return { ms: performance.now() - start, compiling: Boolean(document.body.dataset.compiling) };
  });
  assert.ok(waited.compiling && waited.ms < 1000, `Ten frames took ${Math.round(waited.ms)} ms while the engine worked.`);
  // The bake takes most of the default wait when the rest of the suite shares the machine.
  await settled(90_000);
  assert.ok((await picture()).drawn > 0.01);

  // A function may call itself 64 deep in this browser, through thirty-two brackets a call, and one deeper is refused by name.
  const deep = calls => `fn down(n: Int) -> Int {\n    if n == 0 { return 0 }\n    return ${'(0 + '.repeat(32)}1 + down(n - 1)${')'.repeat(32)}\n}\nconst A = box(1m, 0.03m * down(${calls - 1}), 1m)\nexport A to "a.glb"`;
  await page.fill('#source', deep(64));
  await settled();
  assert.ok((await picture()).drawn > 0.01);
  await page.fill('#source', deep(65));
  await page.waitForFunction(() => document.querySelector('#problem').className === 'bad');
  assert.match(await page.textContent('#problem'), /^RG303 line 1: Calls are nested more than 64 deep in down\./);

  // A new edit stops a recipe that is still running instead of waiting behind it, and the last picture stays meanwhile.
  await page.fill('#source', 'const B = sphere(1m)\nexport B to "b.glb"');
  await settled();
  assert.ok((await picture()).drawn > 0.01);
  await page.fill('#source', 'const Ball = sphere(1m).subtract(box(1m, 1m, 3m)).unwrap()\ninput shade: Texture = occlusion(Ball, 512)\nconst Shaded = Ball.withShadeMap(shade)\nexport Shaded to "ball.glb"');
  await page.waitForFunction(() => document.querySelector('#problem').textContent === 'Working…');
  const stopped = Date.now();
  await page.fill('#source', 'const A = box(1m, 2m, 1m)\nexport A to "a.glb"');
  assert.ok((await picture()).drawn > 0.01, 'The last picture stays while the engine restarts.');
  await settled();
  assert.ok(Date.now() - stopped < 4000, `The new code took ${Date.now() - stopped} ms behind a stopped recipe.`);
  assert.ok((await picture()).drawn > 0.01);
  const turned = await picture();
  await page.locator('canvas:not([hidden])').press('ArrowLeft');
  await page.waitForTimeout(300);
  assert.notEqual((await picture()).sum, turned.sum, 'The model still turns after the engine was replaced.');

  // A mistake is reported with its code and line, and the last good picture stays.
  await page.fill('#source', 'const A = box(1m, 1m, 1m)\nconst B = A.paint(4)\nexport B to "b.glb"');
  await page.waitForFunction(() => document.querySelector('#problem').className === 'bad');
  assert.match(await page.textContent('#problem'), /^RG\d{3} line 2: /);
  assert.ok((await picture()).drawn > 0.01);
  // A target the playground cannot show says so instead of failing.
  await page.fill('#source', 'const A = box(1m, 1m, 1m)\nexport A to "a.glb"');
  await settled();
  await page.fill('#source', 'input model: Mesh = meshFile("m.glb")\nexport model to "a.glb"');
  await page.waitForFunction(() => document.querySelector('#problem').className === 'bad');
  assert.match(await page.textContent('#problem'), /"m\.glb" is not among the playground's files/);

  // Files added beside the code: an image for textureFile() and a source file for `use`.
  const tile = graphics.raster(4, 4);
  for (let at = 0; at < 16; at++) tile.pixels.set([255, 0, 0, 255], at * 4);
  const usesFiles = 'use "shapes.rg"\ninput skin: Texture = textureFile("red.png")\nconst Block = slab().paint("#ffffff").withTexture(skin)\nexport Block to "block.glb"';
  await page.fill('#source', usesFiles);
  await page.waitForFunction(() => /shapes/.test(document.querySelector('#problem').textContent));
  assert.match(await page.textContent('#problem'), /"shapes\.rg" is not among the playground's files/);
  await page.setInputFiles('#picked', [
    { name: 'shapes.rg', mimeType: 'text/plain', buffer: Buffer.from('pub fn slab() -> Mesh {\n    return box(2m, 2m, 2m)\n}\n') },
    { name: 'red.png', mimeType: 'image/png', buffer: png(tile) },
    { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('not an image') },
  ]);
  await settled();
  assert.deepEqual(await page.locator('#files li').allTextContents(), ['main.rg', 'shapes.rg×', 'red.png (4×4)×']);
  assert.match(await page.textContent('#note'), /notes\.txt: not a \.rg file, a \.glb model or an image/);
  // The block fills the middle of the picture and is the image's red, lit.
  // The picture may still be the one before the files arrived, so look until it turns red or five seconds pass.
  const middle = await page.evaluate(async () => {
    for (let tries = 0; ; tries++) {
      const shot = document.querySelector('canvas:not([hidden])');
      const copy = new OffscreenCanvas(shot.width, shot.height).getContext('2d');
      copy.drawImage(shot, 0, 0);
      const pixel = [...copy.getImageData(shot.width >> 1, shot.height >> 1, 1, 1).data];
      if (pixel[0] > 120 && pixel[1] < 40 && pixel[2] < 40 || tries === 50) return pixel;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  });
  assert.ok(middle[0] > 120 && middle[1] < 40 && middle[2] < 40, `The block's middle is ${middle}.`);
  // The textured block downloads as a GLB that the Khronos validator accepts, with the image inside.
  const [saved] = await Promise.all([page.waitForEvent('download'), page.click('#download')]);
  assert.equal(saved.suggestedFilename(), 'Block.glb');
  const model = readFileSync(await saved.path());
  const report = await validator.validateBytes(new Uint8Array(model));
  assert.deepEqual([report.issues.numErrors, report.issues.numWarnings], [0, 0], JSON.stringify(report.issues.messages));
  assert.deepEqual([report.info.totalTriangleCount, report.info.resources.map(resource => resource.mimeType)], [12, ['application/gltf-buffer', 'image/png']]);
  await page.click('[aria-label="Remove red.png"]');
  await page.waitForFunction(() => /red\.png/.test(document.querySelector('#problem').textContent));
  assert.match(await page.textContent('#problem'), /RG401 line 2: "red\.png" is not among/);
  // The downloaded GLB, added back as a file, is read by meshFile() with its image: the same red block, with no image file beside it.
  await page.setInputFiles('#picked', [
    { name: 'block.glb', mimeType: 'model/gltf-binary', buffer: model },
    { name: 'broken.glb', mimeType: 'model/gltf-binary', buffer: model.subarray(0, 200) },
  ]);
  await page.fill('#source', 'input block: Mesh = meshFile("block.glb")\nexport block to "again.glb"');
  await settled();
  const again = await page.evaluate(async () => {
    const shot = document.querySelector('canvas:not([hidden])');
    const copy = new OffscreenCanvas(shot.width, shot.height).getContext('2d');
    copy.drawImage(shot, 0, 0);
    return [...copy.getImageData(shot.width >> 1, shot.height >> 1, 1, 1).data];
  });
  assert.deepEqual(again, middle);
  await page.fill('#source', 'input block: Mesh = meshFile("broken.glb")\nexport block to "again.glb"');
  await page.waitForFunction(() => /RG443/.test(document.querySelector('#problem').textContent));
  assert.match(await page.textContent('#problem'), /RG443 line 1: The GLB length does not match its header/);
  // A camera stored in a GLB is read by viewFile(): looking straight at an orange block it fills the middle of the film's picture.
  const stored = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: 'Lens', camera: 0, translation: [0, 0, 4] }], cameras: [{ type: 'perspective', perspective: { yfov: 0.7, znear: 0.1 } }] }));
  const text = Buffer.concat([stored, Buffer.alloc((4 - stored.length % 4) % 4, 32)]);
  const head = Buffer.alloc(20);
  head.write('glTF');
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(20 + text.length, 8);
  head.writeUInt32LE(text.length, 12);
  head.write('JSON', 16);
  await page.setInputFiles('#picked', [{ name: 'cam.glb', mimeType: 'model/gltf-binary', buffer: Buffer.concat([head, text]) }]);
  const through = name => `input shot: View3D = viewFile("cam.glb"${name})
video Look { sequence [sceneShot(scene3d([object3d("b", box(1m, 1m, 1m).paint("#ff8000"), point3(0m, 0m, 0m))], shot, background = "#000000"), 1s)] }
export Look to "look.mp4" at 30fps`;
  await page.fill('#source', through(''));
  await settled();
  const seen = await page.evaluate(async () => {
    const shot = document.querySelector('canvas:not([hidden])');
    const copy = new OffscreenCanvas(shot.width, shot.height).getContext('2d');
    copy.drawImage(shot, 0, 0);
    return [[shot.width >> 1, shot.height >> 1], [2, 2]].map(([x, y]) => [...copy.getImageData(x, y, 1, 1).data]);
  });
  assert.ok(seen[0][0] > 150 && seen[0][2] < 60, `The block shows in the middle: ${seen[0]}`);
  assert.ok(seen[1][0] < 30, `The corner is background: ${seen[1]}`);
  await page.fill('#source', through(', "Other"'));
  await page.waitForFunction(() => /RG443/.test(document.querySelector('#problem').textContent));
  assert.match(await page.textContent('#problem'), /RG443 line 1: No camera in cam\.glb is named "Other"\. It has: "Lens"\./);
  await page.click('[aria-label="Remove cam.glb"]');
  await page.click('[aria-label="Remove broken.glb"]');
  await page.click('[aria-label="Remove block.glb"]');

  // The opening room uses a primitive. Tick two needs all three inputs
  // from an external file in the sandboxed, packaged game.
  await page.setInputFiles('#picked', [{ name: 'set.glb', mimeType: 'model/gltf-binary', buffer: rigFile() }]);
  await playGame(projectText, 'Gallery', 'ArrowRight');
  await page.click('[aria-label="Remove set.glb"]');

  // A rigged model made by another tool (Khronos's RiggedSimple sample) plays its animation: the picture changes with the clock.
  await page.setInputFiles('#picked', [{ name: 'rigged.glb', mimeType: 'model/gltf-binary', buffer: readFileSync(new URL('./fixtures/rigged-simple.glb', import.meta.url)) }]);
  const rigged = clip => `input model: Mesh = meshFile("rigged.glb")
video Bend {
    sequence [
        sceneShot(scene3d([object3d("m", model, point3(0m, 0m, 0m)).playing("${clip}")], perspective(point3(8m, 6m, 14m), point3(0m, 0m, 0m), 40deg), background = "#9fc4ff"), 2s)
    ]
}
export Bend to "bend.mp4" at 30fps`;
  await page.fill('#source', rigged('clip-1'));
  await settled();
  if (await page.textContent('#play') === 'Pause') await page.click('#play');
  const poses = [];
  for (const [share, clock] of [['0', '0.00'], ['0.5', '1.00']]) {
    await page.fill('#time', share);
    await page.waitForFunction(clock => document.querySelector('#clock').textContent.startsWith(clock), clock);
    poses.push(await picture());
  }
  assert.ok(poses[0].drawn > 0.01 && poses[0].sum !== poses[1].sum, `The rigged model did not move: ${JSON.stringify(poses)}`);
  // A wrong clip name is answered with the names the file has.
  await page.fill('#source', rigged('Bend'));
  await page.waitForFunction(() => /RG430/.test(document.querySelector('#problem').textContent));
  assert.match(await page.textContent('#problem'), /RG430 line 4: This mesh has no clip named Bend\. It has clip-1\./);
  await page.click('#files li:last-child button');

  // An added source file opens in the editor. A mistake made there is reported with the file's name, and the problem line leads back to it.
  await page.fill('#source', 'use "shapes.rg"\nconst Block = slab().paint("#ff0000")\nexport Block to "block.glb"');
  await settled();
  const whole = (await picture()).drawn;
  await page.click('#files .open:text-is("shapes.rg")');
  assert.equal(await page.inputValue('#source'), 'pub fn slab() -> Mesh {\n    return box(2m, 2m, 2m)\n}\n');
  await page.fill('#source', 'pub fn slab() -> Mesh {\n    return box(2m, 2m)\n}\n');
  await page.waitForFunction(() => document.querySelector('#problem').className === 'bad');
  assert.match(await page.textContent('#problem'), /^RG\d{3} shapes\.rg line 2: /);
  await page.click('#files .open:text-is("main.rg")');
  assert.match(await page.inputValue('#source'), /^use "shapes\.rg"/);
  await page.click('#problem');
  assert.match(await page.inputValue('#source'), /^pub fn slab/);
  await page.fill('#source', 'pub fn slab() -> Mesh {\n    return box(2m, 0.5m, 2m)\n}\n');
  await settled();
  const flat = (await picture()).drawn;
  assert.ok(flat > 0.01 && flat < whole * 0.8, `The edited slab covers ${flat}, the first ${whole}.`);
  // A new source file is made in the page, named by the person, and opens empty in the editor.
  page.once('dialog', dialog => dialog.accept('extra'));
  await page.click('#new');
  assert.equal(await page.inputValue('#source'), '');
  assert.deepEqual(await page.locator('#files li').allTextContents(), ['main.rg', 'shapes.rg×', 'extra.rg×']);
  await page.fill('#source', 'pub fn post() -> Mesh {\n    return box(0.2m, 3m, 0.2m)\n}\n');
  await page.click('#files .open:text-is("main.rg")');
  await page.fill('#source', 'use "extra.rg"\nconst Post = post().paint("#ff0000")\nexport Post to "post.glb"');
  await settled();
  assert.ok((await picture()).drawn > 0.005);
  await page.click('[aria-label="Remove extra.rg"]');
  await page.fill('#source', 'use "shapes.rg"\nconst Block = slab().paint("#ff0000")\nexport Block to "block.glb"');
  await settled();
  // Wait for the database independently of the preview worker.
  const waitForSave = async () => {
    await page.waitForFunction(() => document.querySelector('#storage').dataset.state !== 'saving');
    assert.equal(await page.textContent('#storage'), 'Saved here');
  };
  const expected = await page.inputValue('#source');
  assert.match(expected, /^use "shapes\.rg"/);
  await waitForSave();
  await page.reload();
  await page.waitForFunction(() => window.riffglassPlayground?.ready);
  assert.equal(await page.inputValue('#source'), expected);
  assert.deepEqual(await page.locator('#files li').allTextContents(), ['main.rg', 'shapes.rg×']);
  await page.waitForFunction(() => !document.body.dataset.compiling);
  assert.match(await page.textContent('#problem'), /^No problems/);
  assert.ok((await picture()).drawn > 0.01);
  await page.click('[aria-label="Remove shapes.rg"]');

  // A copied link opens with the same source.
  const mine = 'const Mine = cone(0.5m, 1m).paint("#33cc88")\nexport Mine to "mine.glb"';
  await page.fill('#source', mine);
  await settled();
  await page.click('#share');
  await page.waitForFunction(() => location.hash.startsWith('#code='));
  const other = await context.newPage();
  other.on('pageerror', error => errors.push(error.message));
  await other.goto(page.url());
  await other.waitForFunction(() => /^No problems/.test(document.querySelector('#problem').textContent));
  assert.equal(await other.inputValue('#source'), mine);

  // With source files beside the code, the link carries them too; an image stays behind and the button says so.
  const pair = 'use "parts.rg"\nconst Pair = part().paint("#3388cc")\nexport Pair to "pair.glb"';
  await page.setInputFiles('#picked', [
    { name: 'parts.rg', mimeType: 'text/plain', buffer: Buffer.from('pub fn part() -> Mesh {\n    return box(1m, 2m, 1m)\n}\n') },
    { name: 'red.png', mimeType: 'image/png', buffer: png(tile) },
  ]);
  await page.fill('#source', pair);
  await settled();
  await page.click('#share');
  await page.waitForFunction(() => location.hash.startsWith('#work='));
  assert.match(await page.textContent('#share'), /without 1 image or model file$/);
  const shared = page.url();
  // Someone else's browser shows the code and the source file, and draws.
  const theirs = await (await browser.newContext({ viewport: { width: 1280, height: 760 } })).newPage();
  theirs.on('pageerror', error => errors.push(error.message));
  await theirs.goto(shared);
  await theirs.waitForFunction(() => /^No problems/.test(document.querySelector('#problem').textContent));
  assert.equal(await theirs.inputValue('#source'), pair);
  assert.deepEqual(await theirs.locator('#files li').allTextContents(), ['main.rg', 'parts.rg×']);
  // The linked project in this browser retains its image.
  await waitForSave();
  await page.reload();
  await page.waitForFunction(() => window.riffglassPlayground?.ready);
  await settled();
  assert.deepEqual(await page.locator('#files li').allTextContents(), ['main.rg', 'parts.rg×', 'red.png (4×4)×']);
  // Opening a different link does not replace the work kept in this browser.
  await page.fill('#source', pair + '\n// mine');
  await settled();
  await waitForSave();
  await other.goto(shared);
  await other.reload();
  await other.waitForFunction(() => window.riffglassPlayground?.ready && /^No problems/.test(document.querySelector('#problem').textContent));
  assert.equal(await other.inputValue('#source'), pair);
  assert.deepEqual(await other.locator('#files li').allTextContents(), ['main.rg', 'parts.rg×']);
  await page.goto(home);
  await page.waitForFunction(() => window.riffglassPlayground?.ready);
  await settled();
  assert.equal(await page.inputValue('#source'), pair + '\n// mine');
  assert.deepEqual(await page.locator('#files li').allTextContents(), ['main.rg', 'parts.rg×', 'red.png (4×4)×']);
  // A page whose first code has a problem has no picture: the film controls and Download stay away and a note says why.
  const { deflateRawSync } = await import('node:zlib');
  await theirs.goto(`${home}#code=${deflateRawSync('const A = box(1m)\nexport A to "a.glb"').toString('base64url')}`);
  await theirs.reload();
  await theirs.waitForFunction(() => document.querySelector('#problem').className === 'bad');
  assert.deepEqual([await theirs.isHidden('.transport'), await theirs.isHidden('#download')], [true, true]);
  assert.match(await theirs.textContent('#note'), /^Nothing is drawn yet/);
  assert.deepEqual(errors, []);
});

test('an edit saves while compilation is paused and an aborted link replacement can recover', {
  skip: !process.env.RIFFGLASS_CHROME, timeout: 120_000,
}, async t => {
  const { browser, home } = await launchPlayground(t, ['--disable-webgl']);
  const page = await browser.newPage({ viewport: { width: 320, height: 720 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const schedule = window.setTimeout;
    window.setTimeout = (fn, ms, ...args) => ms === 250 ? 0 : schedule(fn, ms, ...args);
    const transaction = IDBDatabase.prototype.transaction;
    window.writes = 0;
    IDBDatabase.prototype.transaction = function (...args) {
      const tx = transaction.apply(this, args);
      if (this.name === 'riffglass-playground' && args[1] === 'readwrite') {
        window.writes++;
        if (window.abortSave) queueMicrotask(() => tx.abort());
      }
      return tx;
    };
  });
  const ready = async () => {
    // Storage can be ready before the worker's module graph. Navigating
    // during that load aborts imports in WebKit. Wait for the first
    // response, then keep the 250 ms edit compilation paused as before.
    await page.waitForFunction(() => window.riffglassPlayground?.ready && !document.body.dataset.compiling);
    assert.match(await page.textContent('#problem'), /^No problems/);
    assert.equal(await page.evaluate(() => window.writes), 0);
  };
  // Browser paste can dispatch several input events. Control the exact
  // number of mutations when testing a failed write and a single retry.
  const edit = text => page.evaluate(text => {
    const source = document.querySelector('#source');
    source.value = text;
    source.dispatchEvent(new Event('input', { bubbles: true }));
  }, text);
  const status = async state => {
    await page.waitForFunction(() => document.querySelector('#storage').dataset.state !== 'saving');
    assert.equal(await page.getAttribute('#storage', 'data-state'), state);
  };
  const local = 'const Local = sphere(0.3m)\nexport Local to "local.glb"';
  const shared = 'const Shared = sphere(0.4m)\nexport Shared to "shared.glb"';
  await page.goto(home);
  await ready();
  await status('local');
  await page.setInputFiles('#picked', { name: 'keep.rg', mimeType: 'text/plain', buffer: Buffer.from('// keep') });
  await page.waitForSelector('[aria-label="Remove keep.rg"]');
  await page.fill('#source', local);
  await status('saved');
  await page.reload();
  await ready();
  assert.equal(await page.inputValue('#source'), local);

  const { deflateRawSync } = await import('node:zlib');
  const project = { text: shared, files: [['part.rg', '// new']] };
  const openLink = async () => {
    await page.goto(home + '?from=link#work=' + deflateRawSync(JSON.stringify(project)).toString('base64url'));
    await ready();
    await status('linked');
    assert.equal(await page.inputValue('#source'), shared);
    await page.evaluate(() => { window.abortSave = true; });
    await edit(shared + '\n// failed');
    await status('failed');
    assert.equal(await page.evaluate(() => window.writes), 1);
    assert.equal(await page.evaluate(() => location.hash), '');
  };
  await openLink();
  await page.reload();
  await ready();
  assert.equal(await page.inputValue('#source'), local);
  assert.deepEqual(await page.locator('#files li').allTextContents(), ['main.rg', 'keep.rg×']);

  await openLink();
  await page.evaluate(() => { window.abortSave = false; });
  await edit(shared + '\n// retry');
  await status('saved');
  assert.equal(await page.evaluate(() => window.writes), 2);
  await page.reload();
  await ready();
  assert.equal(await page.inputValue('#source'), shared + '\n// retry');
  assert.deepEqual(await page.locator('#files li').allTextContents(), ['main.rg', 'part.rg×']);
  assert.deepEqual(errors, []);
});
