import assert from 'node:assert/strict';
import { performanceSource } from './fixtures/expressions.mjs';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import { deflateSync, inflateSync } from 'node:zlib';
import { framePng, graphics, mixWav } from '../src/artifacts.mjs';
import { core, loadProject, validateTake } from '../src/project.mjs';
import { recordAuthoredGame, verifyAuthoredReplay } from '../src/game-recording.mjs';
import { build, capture, render, replay } from '../src/jobs.mjs';
import { initializeProject } from '../src/templates.mjs';
import { packImage, openImages } from '../src/web-package.mjs';
import { openOfflineWebGL } from '../src/offline-webgl.mjs';

function workspace(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-stage-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  return root;
}

function timeline(root, target = 'KineticSignal') {
  const project = loadProject(root);
  return core.timeline(project.plan(project.target(target)).value);
}

const at = (edit, seconds) => edit.sample(core.decimal(seconds));

test('samples parented stage motion through a cut in either order', t => {
  const root = workspace(t);
  const edit = timeline(root);
  const after = at(edit, 3);
  const start = at(edit, 0);
  const before = at(edit, 2.999);
  assert.equal(core.show(edit.duration), '5');
  assert.equal(start.view.mode, 'perspective');
  assert.equal(before.view.mode, 'perspective');
  assert.equal(after.view.mode, 'orthographic');
  assert.equal(after.caption, 'KINETIC SIGNAL');
  const rotor = scene => scene.objects.find(object => object.id === 'rotor');
  assert.equal(rotor(start).yaw, 330);
  assert.equal(rotor(at(edit, 0.5)).yaw, 17.5);
  assert.equal(rotor(at(edit, 1)).yaw, 65);
  assert.equal(rotor(after).position[1], 2.6090625);
  assert.equal(after.objects.find(object => object.id === 'counter').scale, rotor(after).scale * 0.76);
  assert.deepEqual(at(edit, 3), after);
  assert.deepEqual(framePng(at(edit, 0), 160, 90), framePng(start, 160, 90));
  assert.notDeepEqual(framePng(start, 160, 90), framePng(after, 160, 90));
});

test('depth-tests independent of object order and supports both camera projections', t => {
  const root = workspace(t);
  writeFileSync(join(root, 'main.rg'), `
const lime = box(1m, 1m, 1m).paint("#00ff00")
const red = box(2m, 2m, 2m).paint("#ff0000")
const near = object3d("front", lime, point3(0m, 0m, 2m))
const far = object3d("back", red, point3(0m, 0m, -1m))
const eye = point3(0m, 0m, 8m)
const target = point3(0m, 0m, 0m)
video Depth {
  sequence [
    sceneShot(scene3d([near, far], perspective(eye, target)), 1s),
    sceneShot(scene3d([far, near], perspective(eye, target)), 1s),
    sceneShot(scene3d([near, far], orthographic(eye, target, 4m)), 1s)
  ]
}
export Depth to "depth.mp4" at 30fps
`);
  const edit = timeline(root, 'Depth');
  function render(time) {
    const surface = graphics.raster(128, 72);
    graphics.draw(surface, at(edit, time));
    return surface.pixels;
  }
  const first = render(0);
  assert.deepEqual(first, render(1));
  for (const raster of [first, render(2)]) {
    const center = (36 * 128 + 64) * 4;
    assert.ok(raster[center + 1] > 160);
    assert.equal(raster[center], 0);
  }
  assert.notDeepEqual(first, render(2));
});

test('rejects parent cycles with a source location', t => {
  const root = workspace(t);
  writeFileSync(join(root, 'main.rg'), `
video Broken {
  let origin = point3(0m, 0m, 0m)
  let view = perspective(point3(0m, 0m, 2m), origin)
  let stage = scene3d([group3d("one", origin, "two"), group3d("two", origin, "one")], view)
  sequence [sceneShot(stage, 1s)]
}
export Broken to "broken.mp4"
`);
  assert.throws(() => timeline(root, 'Broken'), error =>
    error.code === 'RG308' && error.location.file === 'main.rg' && /parent cycle/.test(error.message));
});

test('packages a scripted 3D game, records the solved stage, and reframes its immutable take', t => {
  const root = workspace(t);
  const project = loadProject(root);
  const built = build(project, project.target('DockingBay'));
  assert.match(readFileSync(join(root, built.output), 'utf8'), /startAuthoredPlayer/);
  const recorded = capture(project, 'DockingBay', 'takes/final.take', undefined, 'solve.json');
  const second = capture(project, 'DockingBay', 'takes/repeat.take', undefined, 'solve.json');
  assert.equal(recorded.content, second.content);
  assert.equal(recorded.audioCues, 2);
  assert.equal(replay(project, 'DockingBay', recorded.replay).ticks, 23);
  const take = JSON.parse(readFileSync(join(root, recorded.output)));
  assert.equal(take.format, 'riffglass.stage-take/1');
  assert.deepEqual(take.events.map(({ id, tick }) => [id.split('#').at(-1), tick]), [['DockUnlocked', 3], ['ModuleDocked', 11]]);
  assert.ok(take.scene.assets.length < take.samples.length);
  assert.deepEqual(take.audio.cues.map(({ id, tick }) => [id, tick]), [['main.rg#DockPower', 3], ['main.rg#DockLock', 11]]);
  assert.ok(take.audio.cues[0].pan < 0);
  assert.ok(take.audio.cues[1].pan > 0);
  assert.ok(take.audio.cues.every(({ gain }) => gain > 0 && gain < 1));
  const edit = timeline(root, 'DockReview');
  assert.equal(core.show(edit.duration), '5/4');
  assert.equal(at(edit, 0).view.mode, 'perspective');
  assert.deepEqual(edit.audio.map(clip => [clip.media.id, core.show(clip.start)]), [['main.rg#DockPower', '0'], ['main.rg#DockLock', '1/2']]);
  assert.equal(core.show(edit.audio[0].sourceStart), '1/6'); // An earlier sound rings into the film's opening.
  const split = core.fraction(1n, 2n);
  const pcm = mixWav(edit).subarray(44);
  assert.deepEqual(Buffer.concat([
    mixWav(edit, 48_000, core.zero, split).subarray(44),
    mixWav(edit, 48_000, split, edit.duration).subarray(44),
  ]), pcm);
  const cargo = scene => scene.objects.find(object => object.id === 'cargo');
  assert.equal(cargo(at(edit, 11 / 24)).position[2], -1);
  assert.equal(cargo(at(edit, 0.5)).position[2], -2);
  const frame = render(project, project.target('DockReview'), { frame: '12', size: '160x90' });
  assert.equal(frame.time, '1/2');

  const filename = join(root, 'main.rg');
  writeFileSync(filename, readFileSync(filename, 'utf8').replace('if id == "dock" { docked = true }', 'if id == "dock" { docked = false }'));
  const revised = loadProject(root);
  assert.throws(() => replay(revised, 'DockingBay', recorded.replay), { code: 'RG405' });
  assert.deepEqual(framePng(at(timeline(root, 'DockReview'), 0.5), 160, 90),
    readFileSync(join(root, frame.output)));
});

test('captures a new contact position when the gate mesh changes and preserves the original take', t => {
  const root = workspace(t);
  writeFileSync(join(root, 'contact.json'), JSON.stringify({ commands: [
    { ticks: 1, keys: ['right'] }, { ticks: 1, keys: ['up'] }, { ticks: 2, keys: ['right'] },
    { ticks: 1, keys: ['left'] }, { ticks: 1, keys: ['action'] }, { ticks: 5, keys: ['right'] },
    { ticks: 3, keys: ['up'] }, { ticks: 12, keys: [] },
  ] }));
  const project = loadProject(root);
  const first = capture(project, 'DockingBay', 'takes/final.take', undefined, 'contact.json');
  const read = path => readFileSync(join(root, path));
  const baked = read(first.object);
  const contact = take => JSON.parse(take).samples[4][2].find(row => row[0] === 'cargo')[2];
  assert.equal(contact(baked), -0.615);
  const oldShot = framePng(at(timeline(root, 'DockReview'), 0.5), 160, 90);
  const source = join(root, 'main.rg');
  const text = readFileSync(source, 'utf8');
  writeFileSync(source, text.replace('const barrierGate = box(0.49m', 'const barrierGate = box(0.71m'));
  const changed = loadProject(root);
  const second = capture(changed, 'DockingBay', 'takes/thicker-gate.take', undefined, 'contact.json');
  assert.notEqual(second.content, first.content);
  assert.equal(contact(read(second.object)), -0.725);
  assert.deepEqual(read(first.object), baked);
  assert.deepEqual(framePng(at(timeline(root, 'DockReview'), 0.5), 160, 90), oldShot);
  assert.equal(replay(changed, 'DockingBay', second.replay).ticks, 26);
  assert.throws(() => replay(changed, 'DockingBay', first.replay), { code: 'RG405' });

  writeFileSync(source, text.replace('const openBay = collisionWorld(bayBoxes)', 'const openBay = collisionWorld(bayBoxes.concat(bayBoxes))'));
  assert.throws(() => loadProject(root).game('DockingBay'), { code: 'RG428', message: /Duplicate collider ID/ });
});

test('repaints one captured stage object while preserving world poses and the recorded audio mix', t => {
  const root = workspace(t);
  const captureProject = loadProject(root);
  const recording = capture(captureProject, 'DockingBay', 'takes/final.take', undefined, 'solve.json');
  const archived = readFileSync(join(root, recording.object));
  const original = timeline(root, 'DockReview');
  const main = join(root, 'main.rg');
  writeFileSync(main, readFileSync(main, 'utf8') + `
video RepaintedDock {
    let arrival = docking.events<ModuleDocked>().exactlyOne()
    let repaint = docking.rebind(docking.object("cargo"), moduleMesh.paint("#13a9fa"), ModuleRig)
    let shot = repaint.window(arrival.time - 500ms, arrival.time + 750ms).withView(reviewView)
    sequence [shot.withCaption("MODULE DOCKED")]
}
export RepaintedDock to "film/repainted.mp4" at 24fps
`);
  const updated = timeline(root, 'RepaintedDock');
  const after = at(updated, 0.5);
  const before = at(original, 0.5);
  const cargo = scene => scene.objects.find(object => object.id === 'cargo');
  assert.deepEqual(after.view, before.view);
  assert.deepEqual(after.objects.filter(object => object.id !== 'cargo'), before.objects.filter(object => object.id !== 'cargo'));
  assert.deepEqual(cargo(after), { ...cargo(before), mesh: cargo(before).mesh.map(part => ({ ...part, color: '#13a9fa' })) });
  assert.notDeepEqual(framePng(after, 160, 90), framePng(before, 160, 90));
  assert.deepEqual(mixWav(updated), mixWav(original));
  assert.deepEqual(readFileSync(join(root, recording.object)), archived);
});

test('plays sound, mutes, saves, and restores the packaged 3D game in Chromium', {
  skip: !process.env.RIFFGLASS_CHROME,
  timeout: 90_000,
}, async t => {
  const root = workspace(t);
  const project = loadProject(root);
  const game = build(project, project.target('DockingBay'));
  // Intermittent CI timeouts here are unexplained; these marks show which step was slow.
  const began = Date.now();
  const marks = [];
  const mark = name => marks.push(`${name} ${Date.now() - began}`);
  t.after(() => { if (Date.now() - began > 12_000) t.diagnostic(`Slow 3D game run (ms since build): ${marks.join(', ')}`); });
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(30_000);
    mark('browser');
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      // Frame gaps and long tasks, read back only when the run is slow.
      window.frameGaps = [];
      window.longTasks = [];
      let before = performance.now();
      const watch = now => { if (now - before > 100) window.frameGaps.push(`${Math.round(before)}+${Math.round(now - before)}`); before = now; requestAnimationFrame(watch); };
      requestAnimationFrame(watch);
      try {
        new PerformanceObserver(list => { for (const entry of list.getEntries()) window.longTasks.push(`${Math.round(entry.startTime)}+${Math.round(entry.duration)}`); }).observe({ entryTypes: ['longtask'] });
      } catch {}
    });
    await page.addInitScript(() => {
      const start = AudioBufferSourceNode.prototype.start;
      window.startedSounds = [];
      AudioBufferSourceNode.prototype.start = function (...args) {
        const buffer = this.buffer;
        const samples = buffer.getChannelData(0);
        window.startedSounds.push({ samples: buffer.length, rate: buffer.sampleRate, peak: Math.max(...samples) });
        return start.apply(this, args);
      };
    });
    await page.goto(pathToFileURL(join(root, game.output)).href);
    mark('loaded');
    await page.waitForSelector('canvas[data-renderer="webgl2"]');
    mark('webgl');
    await page.getByRole('button', { name: 'Start' }).click();
    async function move(control, count = 1) {
      for (let i = 0; i < count; i++) {
        await page.getByRole('button', { name: control, exact: true }).click();
        const tick = await page.locator('#ticks').textContent();
        await page.waitForFunction(old => document.querySelector('#ticks').textContent !== old, tick);
        mark(control);
      }
    }
    await move('Right');
    await move('Up');
    await move('Right', 2); // The second move stops the cargo at the closed gate.
    await move('Left');
    await move('Action');
    await page.waitForFunction(() => document.querySelector('#status').textContent === 'Dock Unlocked');
    await page.waitForFunction(() => window.startedSounds.length === 1);
    assert.deepEqual(await page.evaluate(() => window.startedSounds.map(({ samples, rate }) => [samples, rate])), [[11_040, 48_000]]);
    assert.ok(await page.evaluate(() => window.startedSounds[0].peak > 0.35));
    await page.keyboard.press('Escape');
    await page.getByText('Save progress', { exact: true }).click();
    await page.getByRole('button', { name: 'Save to browser' }).click();
    const firstTick = await page.locator('#ticks').textContent();
    const firstImage = await page.locator('canvas').screenshot();
    await page.getByRole('button', { name: 'Resume' }).click();
    await move('Right', 5);
    await move('Up', 3);
    await page.waitForFunction(() => document.querySelector('#status').textContent === 'Module Docked');
    await page.waitForFunction(() => window.startedSounds.length === 2);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Resume' }).waitFor();
    await page.getByRole('button', { name: 'Save to browser' }).click();
    const finalTick = await page.locator('#ticks').textContent();
    const finalImage = await page.locator('canvas').screenshot();
    const downloading = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download save' }).click();
    const savedFile = await downloading;
    assert.equal(savedFile.suggestedFilename(), 'DockingBay.rgsave');
    const savePath = join(root, 'docked.rgsave');
    await savedFile.saveAs(savePath);

    // Where two captures differ, so that a mismatch on a host nobody can watch says what changed on screen.
    const sameImage = async (actual, expected, label) => {
      if (actual.equals(expected)) return;
      const report = await page.evaluate(async ([a, b]) => {
        const pixels = async data => {
          const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(data), letter => letter.charCodeAt(0))], { type: 'image/png' }));
          const surface = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
          surface.drawImage(bitmap, 0, 0);
          return surface.getImageData(0, 0, bitmap.width, bitmap.height);
        };
        const [first, second] = [await pixels(a), await pixels(b)];
        if (first.width !== second.width || first.height !== second.height) return `sizes ${first.width}x${first.height} and ${second.width}x${second.height}`;
        let count = 0, largest = 0, left = Infinity, top = Infinity, right = -1, bottom = -1;
        for (let index = 0; index < first.data.length; index += 4) {
          const change = Math.max(...[0, 1, 2].map(channel => Math.abs(first.data[index + channel] - second.data[index + channel])));
          if (!change) continue;
          const x = index / 4 % first.width, y = Math.floor(index / 4 / first.width);
          count++; largest = Math.max(largest, change);
          left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
        }
        // A software GPU on Windows has drawn the same restored view with 19 of 303,142 pixels one code value apart.
        // That much rounding is accepted; a wrong restore moves whole objects and changes far more.
        if (largest <= 1 && count <= first.width * first.height / 1000) return undefined;
        return `${count} of ${first.width}x${first.height} pixels differ by up to ${largest}, within x ${left}-${right}, y ${top}-${bottom}`;
      }, [actual.toString('base64'), expected.toString('base64')]);
      if (report) assert.fail(`${label}: ${report}`);
    };
    await page.reload();
    await page.getByText('Save progress', { exact: true }).click();
    await page.getByRole('button', { name: 'Restore from browser' }).click();
    assert.equal(await page.locator('#ticks').textContent(), finalTick);
    await sameImage(await page.locator('canvas').screenshot(), finalImage, 'the restored view');
    await page.evaluate(() => {
      const active = Object.keys(localStorage).find(key => key.startsWith('riffglass.save:') && !key.endsWith('.previous'));
      localStorage.setItem(active, '{');
    });
    await page.getByRole('button', { name: 'Restore from browser' }).click();
    assert.match(await page.locator('#save-status').textContent(), /Recovered previous save/);
    assert.equal(await page.locator('#ticks').textContent(), firstTick);
    await sameImage(await page.locator('canvas').screenshot(), firstImage, 'the view of the previous save');
    const file = page.getByLabel('Open save file');
    await file.setInputFiles({ name: 'invalid.rgsave', mimeType: 'application/json', buffer: Buffer.from('[]') });
    await page.waitForFunction(() => document.querySelector('#save-status').textContent.includes('supported Riffglass save'));
    assert.equal(await page.locator('#ticks').textContent(), firstTick);
    await file.setInputFiles(savePath);
    await page.waitForFunction(expected => document.querySelector('#ticks').textContent === expected, finalTick);
    await sameImage(await page.locator('canvas').screenshot(), finalImage, 'the restored view');
    await file.setInputFiles(fileURLToPath(new URL('./fixtures/docking-bay-v1.rgsave', import.meta.url)));
    await page.locator('#save-status').getByText(/Restored progress at tick 3\. Upgraded save v1 to v2/).waitFor();
    assert.equal(await page.locator('#ticks').textContent(), 'Tick 3');
    await page.evaluate(() => document.querySelector('canvas').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext());
    await page.waitForSelector('canvas[data-renderer="software"]');
    await page.getByRole('button', { name: 'Reset' }).click();
    assert.equal(await page.locator('#ticks').textContent(), 'Tick 0');
    await page.setViewportSize({ width: 390, height: 840 });
    const mute = page.getByRole('button', { name: 'Mute' });
    assert.ok(await mute.isVisible());
    await mute.focus();
    await page.keyboard.press('Space');
    assert.equal(await mute.getAttribute('aria-pressed'), 'true');
    await page.getByRole('button', { name: 'Start' }).click();
    await move('Right');
    await move('Up');
    await move('Action');
    await page.waitForFunction(() => document.querySelector('#status').textContent === 'Dock Unlocked');
    assert.equal(await page.evaluate(() => window.startedSounds.length), 0);
    assert.deepEqual(errors, []);
  } finally {
    if (Date.now() - began > 12_000) {
      const [page] = browser.contexts().flatMap(context => context.pages());
      const seen = !page ? 'no page' : await Promise.race([
        page.evaluate(() => ({ now: Math.round(performance.now()), gaps: window.frameGaps.slice(-40), tasks: window.longTasks.slice(-40), hidden: document.hidden })),
        new Promise(resolve => setTimeout(() => resolve('the page did not answer within 5 s'), 5000)),
      ]).catch(error => error.message);
      t.diagnostic(`Slow 3D game page (start+length ms): ${JSON.stringify(seen)}`);
    }
    await browser.close();
  }

  const edit = timeline(root);
  const offline = await openOfflineWebGL(320, 180, process.env.RIFFGLASS_CHROME);
  try {
    const first = at(edit, 0.5);
    const cut = at(edit, 3);
    const [second, start, again] = await offline.render([cut, first, cut]);
    assert.deepEqual(second, again);
    assert.notDeepEqual(second, start);
  } finally {
    await offline.close();
  }
});

test('plays a skinned clip in a film: each frame shows the mesh bent at that time', t => {
  const root = workspace(t);
  const arm = readFileSync(new URL('../docs/examples/arm.rg', import.meta.url), 'utf8').replace(/^export .*$/gm, '');
  writeFileSync(join(root, 'main.rg'), `${arm}
const side = orthographic(point3(0m, 1m, 8m), point3(0m, 1m, 0m), 4m)
video Wave {
  sequence [
    sceneShot(scene3d([object3d("arm", Arm, point3(0m, 0m, 0m)).playing("wave")], side, background = "#000000"), 3s),
    sceneShot(scene3d([object3d("arm", Arm, point3(0m, 0m, 0m)).playing("wave", from = 500ms)], side, background = "#000000"), 1s),
    sceneShot(scene3d([object3d("arm", Arm, point3(0m, 0m, 0m))], side, background = "#000000"), 1s)
  ]
}
const Bent = sleeve.posed(armBones, wave, 1s)
const Half = sleeve.posed(armBones, wave, 500ms)
export Wave to "wave.mp4" at 30fps
export Bent to "bent.glb"
export Half to "half.glb"
`);
  const project = loadProject(root);
  const value = name => project.plan(project.target(name)).value;
  const edit = core.timeline(value('Wave'));
  const mesh = time => at(edit, time).objects[0].mesh;
  const points = parts => parts.flatMap(part => part.polygons.map(polygon => polygon.map(point => point.map((coordinate, axis) => (coordinate + part.center[axis]).toFixed(6)).join(' ')).join(' / '))).sort();
  assert.deepEqual(points(mesh(1)), points(value('Bent')));
  assert.deepEqual(points(mesh(0.5)), points(value('Half')));
  // The clip loops: 2.5 s shows the same pose as 0.5 s, from the same cached mesh.
  assert.equal(mesh(2.5), mesh(0.5));
  // The second shot starts the clip half a second late, so it holds the first pose and then trails.
  assert.deepEqual(points(mesh(3.25)), points(mesh(0)));
  assert.equal(mesh(3.75), mesh(0.25));
  // Without playing(), the object stays at rest and still carries its skin.
  assert.ok(mesh(4.5)[0].skin);
  assert.equal(mesh(1)[0].skin, undefined);
  function lit(time) {
    const surface = graphics.raster(160, 160);
    graphics.draw(surface, at(edit, time));
    // Columns holding any non-background pixel.
    const columns = new Set();
    for (let index = 0; index < surface.pixels.length; index += 4) {
      if (surface.pixels[index] + surface.pixels[index + 1] + surface.pixels[index + 2] > 0) columns.add(index / 4 % 160);
    }
    return [Math.min(...columns), Math.max(...columns)];
  }
  // At rest the sleeve is 0.4 m wide about the centre; bent 90° the forearm reaches 1 m to the left. 40 pixels per metre.
  const [restLeft, restRight] = lit(0);
  const [bentLeft, bentRight] = lit(1);
  assert.ok(Math.abs(restLeft - 72) <= 1 && Math.abs(restRight - 87) <= 1, `${restLeft} ${restRight}`);
  assert.ok(Math.abs(bentLeft - 40) <= 1 && Math.abs(bentRight - 87) <= 1, `${bentLeft} ${bentRight}`);
});

test('reports playing() on an unskinned mesh or an unknown clip', t => {
  const root = workspace(t);
  const arm = readFileSync(new URL('../docs/examples/arm.rg', import.meta.url), 'utf8').replace(/^export .*$/gm, '');
  const failing = (node, code, message) => {
    writeFileSync(join(root, 'main.rg'), `${arm}
video Wave { sequence [sceneShot(scene3d([${node}], orthographic(point3(0m, 1m, 8m), point3(0m, 1m, 0m), 4m)), 1s)] }
export Wave to "wave.mp4" at 30fps
`);
    assert.throws(() => { const project = loadProject(root); project.plan(project.target('Wave')); }, error => {
      assert.equal(error.code, code);
      assert.match(error.message, message);
      return true;
    });
  };
  failing('object3d("arm", sleeve, point3(0m, 0m, 0m)).playing("wave")', 'RG308', /made by skinned\(\)/);
  failing('object3d("arm", Arm, point3(0m, 0m, 0m)).playing("kick")', 'RG430', /no clip named kick/);
});

test('records a skinned clip once and can still verify baked pose checkpoints for the same game build', t => {
  const root = workspace(t);
  const arm = readFileSync(new URL('../docs/examples/arm.rg', import.meta.url), 'utf8').replace(/^export .*$/gm, '');
  const source = readFileSync(join(root, 'main.rg'), 'utf8');
  const cargo = 'object3d("cargo", moduleMesh, point3(state.x, 0.02m, state.z)).withRig(ModuleRig)';
  assert.ok(source.includes(cargo));
  writeFileSync(join(root, 'main.rg'), `${source.replace(cargo, `${cargo},\n        object3d("crane", Arm, point3(-3m, 0m, -3m)).playing("wave")`)}\n${arm}`);
  const project = loadProject(root);
  const built = build(project, project.target('DockingBay'));
  assert.match(readFileSync(join(root, built.output), 'utf8'), /startAuthoredPlayer/);
  const recorded = capture(project, 'DockingBay', 'takes/crane.take', undefined, 'solve.json');
  assert.equal(capture(project, 'DockingBay', 'takes/again.take', undefined, 'solve.json').content, recorded.content);
  const take = JSON.parse(readFileSync(join(root, recorded.output)));
  const crane = take.samples.map(([, , objects]) => objects.find(([id]) => id === 'crane'));
  assert.equal(new Set(crane.map(row => row[1])).size, 1);
  assert.ok(take.scene.assets[crane[0][1]][0].skin);
  for (const row of crane) assert.deepEqual(row[7], { clip: 'wave', from: '0' });
  const compact = JSON.parse(readFileSync(join(root, recorded.replay)));
  assert.equal(compact.checkpointHash, 'trajectory/2');
  assert.equal(replay(project, 'DockingBay', recorded.replay).ticks, 23);
  const { value: game, evaluator, sounds } = project.game('DockingBay');
  const old = recordAuthoredGame(game, evaluator, compact.commands, sounds, false, true);
  assert.equal(old.replay.checkpointHash, 'trajectory/1');
  assert.equal(verifyAuthoredReplay(game, evaluator, old.replay).ticks, 23);
  assert.throws(() => verifyAuthoredReplay(game, evaluator, { ...compact, checkpoints: old.replay.checkpoints }), { code: 'RG406' });
  assert.ok(JSON.stringify(old.take).length > JSON.stringify(take).length * 4);
  const path = join(root, 'takes/final.take');
  const read = data => {
    writeFileSync(path, JSON.stringify(data));
    return timeline(root, 'DockReview');
  };
  const before = read(old.take), after = read(take);
  for (const time of [0, 1.2, 0.76, 0.1, 0.25, 0.041]) {
    const pose = film => at(film, time).objects.find(object => object.id === 'crane').mesh;
    // The newer playback also deforms the rest-pose normals.
    assert.deepEqual(pose(after).map(({ normals, ...part }) => part), pose(before));
  }
  for (const bad of [{ clip: 'other', from: '0' }, { clip: 'wave', from: '1/0' },
    { clip: 'wave', from: '0', bad: true }, { clip: 'wave', from: 0 }, {}]) {
    crane[0][7] = bad;
    assert.throws(() => validateTake(take, recorded.output), { code: 'RG305' });
  }
  crane[0][7] = { clip: 'wave', from: '0' };
  crane[0][1] = take.scene.assets.findIndex(mesh => !mesh[0].skin);
  assert.throws(() => validateTake(take, recorded.output), { code: 'RG305' });
});

test('records the authored light of a 3D game in its take and rejects a damaged one', t => {
  const root = workspace(t);
  const source = readFileSync(join(root, 'main.rg'), 'utf8');
  const plain = 'return scene3d(nodes, bayView, background = "#171121")';
  assert.ok(source.includes(plain));
  writeFileSync(join(root, 'main.rg'), source.replace(plain, `${plain}.lit(point3(0m, 3m, 4m), sun = "#ffe0b0", skyStrength = 0.2)
      .withSpot(point3(0m, 4m, 0m), point3(0m, 0m, 0m), shadows = 0.8).withLamp(point3(1m, 2m, 0m), shadows = 0.5)`));
  const project = loadProject(root);
  const recorded = capture(project, 'DockingBay', 'takes/lit.take', undefined, 'solve.json');
  const take = JSON.parse(readFileSync(join(root, recorded.output)));
  const spot = { at: [0, 4, 0], color: '#ffffff', strength: 1, reach: 10, toward: [0, -1, 0], angle: 30, soft: 0.2, shadows: 0.8 };
  const lamp = { at: [1, 2, 0], color: '#ffffff', strength: 1, reach: 10, shadows: 0.5 };
  const light = { toSun: [0, 0.6, 0.8], sun: '#ffe0b0', sunStrength: 1, sky: '#ffffff', skyStrength: 0.2, lamps: [spot, lamp] };
  for (const sample of take.samples) assert.deepEqual(sample[3], light);
  for (const damage of [{ sunStrength: 17 }, { toSun: [0, 0, 0] }, { sky: 'red' }, { extra: 1 }, { lamps: [{ ...spot, shadows: 2 }] },
    { lamps: [{ ...spot, shadows: 0 }] }, { lamps: [{ ...spot, angle: 80 }] }, { lamps: [spot, spot, spot, spot, spot] },
    // A lamp that shines all round: a shadow share out of range, three of them casting, or a spot's angle without its aim.
    { lamps: [{ ...lamp, shadows: 2 }] }, { lamps: [{ ...lamp, shadows: 0 }] }, { lamps: [lamp, lamp, lamp] }, { lamps: [{ ...lamp, angle: 30 }] }]) {
    const damaged = structuredClone(take);
    Object.assign(damaged.samples[0][3], damage);
    validateTake(take, 'takes/lit.take');
    assert.throws(() => validateTake(damaged, 'takes/damaged.take'), { code: 'RG305', message: /invalid stage light/ });
  }
  // Four casting spots and two casting lamps together are a valid light.
  const most = structuredClone(take);
  most.samples[0][3].lamps = [spot, spot, spot, spot, lamp, lamp];
  validateTake(most, 'takes/most.take');
});

test('a 3D game keeps see-through parts and a ground color in its package, its take and the film cut from it', t => {
  const root = workspace(t);
  const source = readFileSync(join(root, 'main.rg'), 'utf8');
  const plain = 'return scene3d(nodes, bayView, background = "#171121")';
  const lid = 'box(0.92m, 0.05m, 0.92m).paint("#70efe2"),';
  assert.ok(source.includes(plain) && source.includes(lid));
  const edited = source.replace(plain, `${plain}.lit(point3(0m, 3m, 4m), skyStrength = 0.4).withGround("#402010")`).replace(lid, `${lid.slice(0, -1)}.opacity(0.5),`);
  const film = () => framePng(at(timeline(root, 'DockReview'), 0.5), 160, 90);
  capture(loadProject(root), 'DockingBay', 'takes/final.take', undefined, 'solve.json');
  const solid = film();
  writeFileSync(join(root, 'main.rg'), edited);
  const project = loadProject(root);
  assert.match(readFileSync(join(root, build(project, project.target('DockingBay')).output), 'utf8'), /withGround/);
  const recorded = capture(project, 'DockingBay', 'takes/final.take', undefined, 'solve.json');
  const take = JSON.parse(readFileSync(join(root, recorded.output)));
  for (const sample of take.samples) assert.equal(sample[3].ground, '#402010');
  const parts = JSON.stringify(take.scene.assets).match(/"opacity":0\.5/g);
  assert.equal(parts?.length, 1, 'The dock pad has one see-through part in the take.');
  validateTake(take, 'takes/final.take');
  const badGround = structuredClone(take);
  badGround.samples[0][3].ground = 'brown';
  assert.throws(() => validateTake(badGround, 'takes/damaged.take'), { code: 'RG305', message: /invalid stage light/ });
  const badPart = JSON.parse(JSON.stringify(take).replace('"opacity":0.5', '"opacity":2'));
  assert.throws(() => validateTake(badPart, 'takes/damaged.take'), { code: 'RG305' });
  const scene = at(timeline(root, 'DockReview'), 0.5);
  assert.equal(scene.light.ground, '#402010');
  assert.ok(scene.objects.some(object => object.mesh.some(part => part.opacity === 0.5)));
  assert.notDeepEqual(film(), solid);
});

test('a 3D game keeps a sky image in its package, once in its take, and in the film cut from it', async t => {
  const root = workspace(t);
  const source = readFileSync(join(root, 'main.rg'), 'utf8');
  const plain = 'return scene3d(nodes, bayView, background = "#171121")';
  assert.ok(source.includes(plain));
  const film = () => framePng(at(timeline(root, 'DockReview'), 0.5), 160, 90);
  writeFileSync(join(root, 'main.rg'), source.replace(plain, `${plain}.lit(point3(0m, 3m, 4m), skyStrength = 0.4)`));
  capture(loadProject(root), 'DockingBay', 'takes/final.take', undefined, 'solve.json');
  const even = film();
  writeFileSync(join(root, 'main.rg'), `input clouds: Texture = noise(64, 4, 3, "#203060", "#fff0c0")\n${source.replace(plain, `${plain}.lit(point3(0m, 3m, 4m), skyStrength = 0.4).withSkyImage(clouds, 1.5, true)`)}`);
  const project = loadProject(root);
  assert.match(readFileSync(join(root, build(project, project.target('DockingBay')).output), 'utf8'), /withSkyImage/);
  const recorded = capture(project, 'DockingBay', 'takes/final.take', undefined, 'solve.json');
  const text = readFileSync(join(root, recorded.output), 'utf8');
  const take = JSON.parse(text);
  const [sky] = take.textures.filter(texture => texture.width === 64);
  for (const sample of take.samples) assert.deepEqual(sample[3].image, { texture: sky.id, strength: 1.5, shown: true });
  assert.equal(text.split(sky.rgba).length, 2, 'The image is stored once.');
  validateTake(take, 'takes/final.take');
  for (const image of [{ texture: 'missing', strength: 1 }, { texture: sky.id, strength: 0 }, { texture: sky.id }, { texture: sky.id, strength: 1, shown: false }]) {
    const damaged = structuredClone(take);
    damaged.samples[0][3].image = image;
    assert.throws(() => validateTake(damaged, 'takes/damaged.take'), { code: 'RG305', message: /invalid stage light/ });
  }
  const scene = at(timeline(root, 'DockReview'), 0.5);
  assert.equal(scene.light.image.texture.rgba, sky.rgba);
  assert.notDeepEqual(film(), even);
});

const litSource = `
const floor = box(6m, 0.2m, 6m).paint("#808080")
const block = box(1m, 1m, 1m).paint("#ff8040")
const view = orthographic(point3(0m, 6m, 6m), point3(0m, 0m, 0m), 4m)
const nodes = [object3d("floor", floor, point3(0m, -0.1m, 0m)), object3d("block", block, point3(0m, 0.5m, 0m))]
video Lit {
  sequence [
    sceneShot(scene3d(nodes, view, background = "#000000").lit(point3(0m, 1m, 0m), sunStrength = 0.5, sky = "#8080ff", skyStrength = 0.25), 1s),
    sceneShot(scene3d(nodes, view, background = "#000000").lit(point3(0m, 0m, 1m), sun = "#ff0000", skyStrength = 0), 1s),
    sceneShot(scene3d(nodes, view, background = "#000000"), 1s)
  ]
}
export Lit to "lit.mp4" at 30fps
`;

function pngPixels(bytes) {
  const [width, height] = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  assert.equal(bytes[24], 8);
  const size = { 2: 3, 6: 4 }[bytes[25]];
  const data = [];
  for (let at = 8; at < bytes.length;) {
    const length = bytes.readUInt32BE(at);
    if (bytes.toString('ascii', at + 4, at + 8) === 'IDAT') data.push(bytes.subarray(at + 8, at + 8 + length));
    at += length + 12;
  }
  const rows = inflateSync(Buffer.concat(data));
  const stride = width * size;
  const raw = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = rows[(stride + 1) * y];
    for (let x = 0; x < stride; x++) {
      const left = x >= size ? raw[y * stride + x - size] : 0;
      const above = y ? raw[(y - 1) * stride + x] : 0;
      const corner = x >= size && y ? raw[(y - 1) * stride + x - size] : 0;
      const guess = left + above - corner;
      const [dl, da, dc] = [Math.abs(guess - left), Math.abs(guess - above), Math.abs(guess - corner)];
      const predicted = [0, left, above, (left + above) >> 1, dl <= da && dl <= dc ? left : da <= dc ? above : corner][filter];
      raw[y * stride + x] = rows[(stride + 1) * y + 1 + x] + predicted;
    }
  }
  // Returns the three color channels of a pixel.
  return (x, y) => [...raw.subarray((y * width + x) * size, (y * width + x) * size + 3)];
}

test('lights a scene from an authored sun and sky in linear light', t => {
  const root = workspace(t);
  writeFileSync(join(root, 'main.rg'), litSource);
  const edit = timeline(root, 'Lit');
  const frame = time => {
    const surface = graphics.raster(160, 160);
    graphics.draw(surface, at(edit, time));
    return (x, y) => [...surface.pixels.subarray((y * 160 + x) * 4, (y * 160 + x) * 4 + 3)];
  };
  const toLinear = code => (code / 255 <= 0.04045 ? code / 255 / 12.92 : ((code / 255 + 0.055) / 1.055) ** 2.4);
  const toCode = value => Math.round(255 * (value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055));
  const expected = (paint, light) => paint.map((code, channel) => Math.min(255, toCode(toLinear(code) * light[channel])));
  // Overhead sun at half strength plus a blue-tinted sky: the top faces receive sky + sun, in linear light.
  const sky = [128, 128, 255].map(code => toLinear(code) * 0.25);
  const noon = frame(0);
  assert.deepEqual(noon(80, 52), expected([255, 128, 64], sky.map(value => value + 0.5)));
  assert.deepEqual(noon(20, 80), expected([128, 128, 128], sky.map(value => value + 0.5)));
  // The block's front face turns away from an overhead sun and gets the sky alone.
  assert.deepEqual(noon(80, 80), expected([255, 128, 64], sky));
  // A red sun on the horizon with no sky: tops are black, the front face keeps only its red.
  const dusk = frame(1);
  assert.deepEqual(dusk(80, 52), [0, 0, 0]);
  assert.deepEqual(dusk(80, 80), [255, 0, 0]);
  // A scene without lit() keeps the earlier fixed shading.
  assert.deepEqual(frame(2)(80, 52), [255, 128, 64].map(code => Math.round(code * (0.48 + 0.48 * 0.78))));
  assert.throws(() => { writeFileSync(join(root, 'main.rg'), litSource.replace('point3(0m, 1m, 0m)', 'point3(0m, 0m, 0m)')); timeline(root, 'Lit'); },
    { code: 'RG308', message: /sun needs a direction/ });
});

test('draws a lit scene in WebGL within one code value of the software frame', { skip: !process.env.RIFFGLASS_CHROME }, async t => {
  const root = workspace(t);
  writeFileSync(join(root, 'main.rg'), litSource);
  const edit = timeline(root, 'Lit');
  const offline = await openOfflineWebGL(160, 160, process.env.RIFFGLASS_CHROME);
  t.after(() => offline.close());
  const frames = await offline.render([at(edit, 0), at(edit, 1)]);
  for (const [index, bytes] of frames.entries()) {
    const gpu = pngPixels(Buffer.from(bytes));
    const surface = graphics.raster(160, 160);
    graphics.draw(surface, at(edit, index));
    // Compare face interiors; edges differ by antialiasing.
    for (const [x, y] of [[80, 52], [20, 80], [80, 80], [140, 30]]) {
      for (let channel = 0; channel < 3; channel++) {
        const [hard, soft] = [gpu(x, y)[channel], surface.pixels[(y * 160 + x) * 4 + channel]];
        assert.ok(Math.abs(hard - soft) <= 1, `Frame ${index} at ${x},${y} channel ${channel}: WebGL ${hard}, software ${soft}`);
      }
    }
  }
});

const lookSource = `
const floor = box(6m, 0.2m, 6m).paint("#808080")
const block = box(1m, 1m, 1m).paint("#ff8040")
const ball = wheel(0.5m, 1m, sides = 48).paint("#c0c0c0").material(METAL, ROUGH, "EMIT").smooth(80deg)
const view = VIEW
const nodes = [
  object3d("floor", floor, point3(0m, -0.1m, 0m)),
  object3d("block", block, point3(0m, 0.5m, 0m)),
  object3d("ball", ball, point3(1.8m, 0.5m, 0.5m), yaw = 30deg)
]
video Look { sequence [sceneShot(scene3d(nodes, view, background = "#000000").lit(point3(1m, 2m, 0m), skyStrength = 0.25)LOOK, 1s)] }
export Look to "look.mp4" at 30fps
`;
const lookScene = (t, { look = '', view = 'orthographic(point3(0m, 6m, 6m), point3(0m, 0m, 0m), 4m)', metal = 1, rough = 0.4, emit = '#000000', sky = '#ffffff', sun = 1, prepare } = {}) => {
  const inputs = [...look.matchAll(/withSkyImage\((\w+)\(([^)]*)\)/g)].map(([, kind, values], index) => `input sky${index}: Texture = ${kind}(${values})\n`).join('');
  let index = 0;
  look = look.replace(/withSkyImage\(\w+\([^)]*\)/g, () => `withSkyImage(sky${index++}`);
  const root = workspace(t);
  prepare?.(root);
  writeFileSync(join(root, 'main.rg'), inputs + lookSource.replace('LOOK', look).replace('VIEW', view)
    .replace('METAL', metal).replace('ROUGH', rough).replace('EMIT', emit)
    .replace('skyStrength = 0.25', `sunStrength = ${sun}, sky = "${sky}", skyStrength = 0.25`));
  return at(timeline(root, 'Look'), 0);
};
const softwarePixels = (scene, size = 160) => {
  const surface = graphics.raster(size, size);
  graphics.draw(surface, scene);
  return (x, y) => [...surface.pixels.subarray((y * size + x) * 4, (y * size + x) * 4 + 3)];
};
const code = value => Math.round(255 * (value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055));
const light = value => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4);

test('casts sun shadows, fades with fog and applies exposure and tone curves', t => {
  const gray = light(128);
  // The sun stands at (1, 2, 0): the block's shadow reaches x = -1 on the floor, and the floor faces it at 2/sqrt(5).
  const sunlit = 0.25 + 2 / Math.sqrt(5);
  const open = softwarePixels(lookScene(t));
  assert.deepEqual(open(50, 80), Array(3).fill(code(Math.min(1, gray * sunlit))));
  const shadowed = softwarePixels(lookScene(t, { look: '.withShadows()' }));
  assert.deepEqual(shadowed(50, 80), Array(3).fill(code(gray * 0.25)));
  assert.deepEqual(shadowed(20, 80), open(20, 80));
  assert.deepEqual(shadowed(80, 52), open(80, 52), 'The top of the block shadows nothing on itself.');
  const half = softwarePixels(lookScene(t, { look: '.withShadows(0.5)' }));
  assert.deepEqual(half(50, 80), Array(3).fill(code(gray * (0.25 + 0.5 * 2 / Math.sqrt(5)))));
  // The shadow edge is soft over a few pixels and lies where geometry puts it: x = -1 m is pixel column 40.
  const row = Array.from({ length: 20 }, (_, index) => shadowed(30 + index, 80)[0]);
  assert.ok(row.every((value, index) => !index || value <= row[index - 1]), `The shadow edge is not monotonic: ${row}`);
  assert.equal(row[4], open(34, 80)[0]);
  assert.equal(row[16], code(gray * 0.25));

  // Fog is linear in view depth: the camera is 8.485 m from the origin plane it looks at.
  const depth = Math.hypot(6, 6);
  const foggy = softwarePixels(lookScene(t, { look: `.withFog("#ff0000", ${depth - 2}m, ${depth + 2}m)` }));
  const mid = gray * sunlit / 2;
  assert.deepEqual(foggy(20, 80), [code(mid + 0.5), code(mid), code(mid)]);

  // Exposure scales linear light; the neutral curve subtracts its toe below the compression point.
  const dim = softwarePixels(lookScene(t, { look: '.graded(0.5, "none")' }));
  assert.deepEqual(dim(20, 80), Array(3).fill(code(gray * sunlit / 2)));
  const neutral = softwarePixels(lookScene(t, { look: '.graded(1, "neutral")' }));
  assert.deepEqual(neutral(50, 80), Array(3).fill(code(gray * sunlit - 0.04)));
  // ACES (Hill's fit): a mid gray of 0.18 maps near 0.18 * 0.8 after the curve; check against the published curve values.
  const aces = value => {
    const fit = v => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.4329510) + 0.238081);
    const inner = fit(value * (0.59719 + 0.35458 + 0.04823) / 0.6);
    return inner * (1.60475 - 0.53108 - 0.07367);
  };
  const filmic = softwarePixels(lookScene(t, { look: '.graded(1, "aces")' }));
  const expected = code(aces(gray * sunlit));
  assert.ok(Math.abs(filmic(50, 80)[0] - expected) <= 1 && filmic(50, 80)[0] === filmic(50, 80)[2]);

  for (const [look, message] of [['.withShadows(2)', /Shadow strength/], ['.withFog("#ff0000", 5m, 5m)', /Fog needs/],
    ['.graded(1, "film")', /Tone must be/], ['.graded(0)', /Exposure must be/]]) {
    assert.throws(() => lookScene(t, { look }), { code: 'RG308', message });
  }
});

test('shades material() surfaces with metallic, roughness and emissive values', t => {
  const peak = pixels => {
    let best = [0, 0, 0];
    for (let y = 40; y < 110; y++) for (let x = 135; x < 160; x++) if (pixels(x, y)[0] > best[0]) best = [pixels(x, y)[0], x, y];
    return best;
  };
  // A view along the mirror direction of the sun over the ball's rim.
  const view = 'orthographic(point3(-3m, 6m, 0.5m), point3(1.8m, 0.5m, 0.5m), 4m)';
  const mirror = softwarePixels(lookScene(t, { view, rough: 0.2 }));
  const satin = softwarePixels(lookScene(t, { view, rough: 0.6 }));
  const plastic = softwarePixels(lookScene(t, { view, metal: 0, rough: 0.6 }));
  const top = (pixels) => pixels(80, 80);
  // The ball's flat top faces up. A rough metal shows less diffuse light than the same paint as plastic.
  assert.ok(top(satin)[0] < top(plastic)[0], `metal ${top(satin)} plastic ${top(plastic)}`);
  // A smoother surface concentrates the highlight: brighter at its peak.
  assert.ok(peak(softwarePixels(lookScene(t, { rough: 0.2 })))[0] >= peak(softwarePixels(lookScene(t, { rough: 0.9 })))[0]);
  assert.notDeepEqual(top(mirror), top(satin));
  // Emissive light adds to the surface regardless of the sun.
  const glowing = softwarePixels(lookScene(t, { view, metal: 0, rough: 0.6, emit: '#400000' }));
  assert.ok(top(glowing)[0] > top(plastic)[0]);
  assert.equal(top(glowing)[1], top(plastic)[1]);
});

test('draws shadows, materials, fog and tone curves in WebGL close to the software frame', { skip: !process.env.RIFFGLASS_CHROME }, async t => {
  const offline = await openOfflineWebGL(160, 160, process.env.RIFFGLASS_CHROME);
  t.after(() => offline.close());
  const scenes = [
    lookScene(t, { look: '.withShadows()' }),
    lookScene(t, { look: '.withShadows(0.6).withFog("#6080a0", 6m, 12m).graded(1.4, "aces")', rough: 0.3 }),
    lookScene(t, { look: '.withShadows().graded(2, "neutral")', metal: 0, rough: 0.5, emit: '#203040',
      view: 'perspective(point3(3m, 4m, 6m), point3(0m, 0m, 0m), 45deg)' }),
  ];
  const frames = await offline.render(scenes);
  for (const [index, bytes] of frames.entries()) {
    const gpu = pngPixels(Buffer.from(bytes));
    const soft = softwarePixels(scenes[index]);
    let worst = 0;
    let far = 0;
    let covered = 0;
    for (let y = 0; y < 160; y++) {
      for (let x = 0; x < 160; x++) {
        const difference = Math.max(...gpu(x, y).map((value, channel) => Math.abs(value - soft(x, y)[channel])));
        covered++;
        if (difference > 3) far++;
        worst = Math.max(worst, difference);
      }
    }
    // Edges differ by antialiasing and shadow-cell rounding; interiors must agree.
    assert.ok(far / covered < 0.04, `Frame ${index}: ${far} of ${covered} pixels differ by more than 3 code values (worst ${worst}).`);
    for (const [x, y] of [[50, 80], [20, 80], [80, 52]]) {
      if (index === 2) continue;
      const difference = Math.max(...gpu(x, y).map((value, channel) => Math.abs(value - soft(x, y)[channel])));
      assert.ok(difference <= 1, `Frame ${index} at ${x},${y}: WebGL ${gpu(x, y)}, software ${soft(x, y)}`);
    }
  }
});

test('a ground color lights surfaces from below and shows in the shine of what mirrors it', t => {
  const plain = softwarePixels(lookScene(t, { look: '.graded(1, "none")' }));
  const grounded = softwarePixels(lookScene(t, { look: '.withGround("#402000").graded(1, "none")' }));
  // Faces that look straight up receive the sky alone: the floor and the block's top are unchanged.
  for (const [x, y] of [[20, 80], [80, 52]]) assert.deepEqual(grounded(x, y), plain(x, y));
  // The block's front looks sideways and away from the sun: half sky, half ground, worked by hand.
  const expected = ['ff', '80', '40'].map((hex, channel) => code(light(parseInt(hex, 16)) * 0.25 * (0.5 + 0.5 * light([0x40, 0x20, 0][channel]))));
  assert.deepEqual(grounded(80, 80), expected);
  assert.deepEqual(plain(80, 80), ['ff', '80', '40'].map(hex => code(light(parseInt(hex, 16)) * 0.25)));
  // The metal drum's side, seen from above, mirrors the ground; its flat top mirrors the sky.
  const side = [152, 96];
  const dark = softwarePixels(lookScene(t, { look: '.withGround("#000000").graded(1, "none")', rough: 0.2 }));
  const even = softwarePixels(lookScene(t, { look: '.graded(1, "none")', rough: 0.2 }));
  assert.ok(light(dark(...side)[0]) < light(even(...side)[0]) * 0.3, `side ${dark(...side)} for ${even(...side)}`);
  // A rough surface turns from ground to sky over a wider band, so the same side keeps more sky.
  const rough = softwarePixels(lookScene(t, { look: '.withGround("#000000").graded(1, "none")', rough: 1 }));
  const roughEven = softwarePixels(lookScene(t, { look: '.graded(1, "none")', rough: 1 }));
  assert.ok(light(rough(...side)[0]) / light(roughEven(...side)[0]) > light(dark(...side)[0]) / light(even(...side)[0]) + 0.05,
    `rough ${rough(...side)} of ${roughEven(...side)}, smooth ${dark(...side)} of ${even(...side)}`);
  const root = workspace(t);
  writeFileSync(join(root, 'main.rg'), lookSource.replace('LOOK', '.withGround("brown")').replace('VIEW', 'orthographic(point3(0m, 6m, 6m), point3(0m, 0m, 0m), 4m)')
    .replace('METAL', 1).replace('ROUGH', 0.4).replace('EMIT', '#000000'));
  assert.throws(() => timeline(root, 'Look'), error => error.code === 'RG308');
});

test('WebGL draws a ground color as the software renderer does', { skip: !process.env.RIFFGLASS_CHROME }, async t => {
  const offline = await openOfflineWebGL(160, 160, process.env.RIFFGLASS_CHROME);
  t.after(() => offline.close());
  const scenes = [
    lookScene(t, { look: '.withGround("#402000").graded(1, "none")', rough: 0.2 }),
    lookScene(t, { look: '.withGround("#206040").withShadows().graded(1.4, "aces")', metal: 0, rough: 0.5,
      view: 'perspective(point3(3m, 4m, 6m), point3(0m, 0m, 0m), 45deg)' }),
    lookScene(t, { look: '.withGround("#804020").graded(1, "none")', rough: 0.8, view: 'perspective(point3(4m, 1m, 3m), point3(1m, 0.4m, 0.3m), 40deg)' }),
  ];
  const frames = await offline.render(scenes);
  for (const [index, bytes] of frames.entries()) {
    const [gpu, soft] = [pngPixels(Buffer.from(bytes)), softwarePixels(scenes[index])];
    let far = 0;
    for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) {
      if (Math.max(...gpu(x, y).map((value, channel) => Math.abs(value - soft(x, y)[channel]))) > 3) far++;
    }
    assert.ok(far / (160 * 160) < 0.04, `Frame ${index}: ${far} pixels differ by more than 3 code values.`);
    if (index === 0) for (const [x, y] of [[80, 80], [152, 96], [80, 52]]) {
      const difference = Math.max(...gpu(x, y).map((value, channel) => Math.abs(value - soft(x, y)[channel])));
      assert.ok(difference <= 1, `at ${x},${y}: WebGL ${gpu(x, y)}, software ${soft(x, y)}`);
    }
  }
});

test('a scene much wider than the view gets a finer shadow map around what the camera looks at, in both renderers', { skip: !process.env.RIFFGLASS_CHROME }, async t => {
  const wide = floor => {
    const root = workspace(t);
    writeFileSync(join(root, 'main.rg'), readFileSync(new URL('../benchmarks/authoring/scene.rg', import.meta.url), 'utf8').replace('60m, 0.2m, 60m', floor));
    return at(timeline(root, 'Look'), 0);
  };
  const [scene, small] = [wide('60m, 0.2m, 60m'), wide('12m, 0.2m, 12m')];
  // The eye is 6.9 m from its target: the focus is 8 m in radius, on whole cells of its own grid.
  const frame = graphics.shadowFrame(scene);
  assert.equal(frame.focus.radius, 8);
  for (const axis of [frame.right, frame.up]) {
    const cells = frame.focus.center.reduce((sum, value, index) => sum + value * axis[index], 0) / (16 / frame.size);
    assert.ok(Math.abs(cells - Math.round(cells)) < 1e-6);
  }
  // A third map of four times the reach lies around it while the scene is at least twice as wide again.
  assert.deepEqual([frame.around.radius, frame.around.deep], [32, frame.focus.deep]);
  const middling = graphics.shadowFrame(wide('40m, 0.2m, 40m'));
  assert.deepEqual([middling.focus.radius, middling.around], [8, undefined]);
  assert.equal(graphics.shadowFrame(small).focus ?? graphics.shadowFrame(small).around, undefined);
  // Beside the crate, where its shadow falls, the wide floor is now as dark as the small floor always was.
  const [soft, reference] = [softwarePixels(scene, 320), softwarePixels(small, 320)];
  let [shaded, same] = [0, 0];
  for (let y = 120; y < 200; y++) for (let x = 100; x < 160; x++) {
    if (reference(x, y)[0] < 150) {
      shaded++;
      if (Math.abs(soft(x, y)[0] - reference(x, y)[0]) <= 12) same++;
    }
  }
  assert.ok(shaded > 40 && same / shaded > 0.9, `${same} of ${shaded} shaded pixels agree`);
  const offline = await openOfflineWebGL(320, 320, process.env.RIFFGLASS_CHROME);
  t.after(() => offline.close());
  const gpu = pngPixels(Buffer.from((await offline.render([scene]))[0]));
  let far = 0;
  for (let y = 0; y < 320; y++) for (let x = 0; x < 320; x++) {
    if (Math.max(...gpu(x, y).map((value, channel) => Math.abs(value - soft(x, y)[channel]))) > 3) far++;
  }
  assert.ok(far / (320 * 320) < 0.04, `${far} pixels differ by more than 3 code values`);

  // A post 10 m behind the target stands outside the finest map and inside the third: its shadow on the floor is
  // nearly as dark as that of the same post at the target, where before it was a faint smear.
  const posts = distance => {
    const root = workspace(t);
    writeFileSync(join(root, 'main.rg'), `const nodes = [object3d("floor", box(60m, 0.2m, 60m).paint("#808080"), point3(0m, -0.1m, 0m)),
    object3d("post", box(0.3m, 1.5m, 0.3m).paint("#c0a040"), point3(0m, 0.75m, ${distance}m))]
video Look { sequence [sceneShot(scene3d(nodes, perspective(point3(0m, 5m, 4.7m), point3(0m, 0m, 0m), 100deg), background = "#203040")
    .lit(point3(1m, 2m, 0.5m), sunStrength = 2, skyStrength = 0.4).withShadows().graded(1, "none"), 1s)] }
export Look to "look.mp4" at 30fps
`);
    return at(timeline(root, 'Look'), 0);
  };
  const darkest = (pixels, size) => {
    let least = 255;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const [red, green, blue] = pixels(x, y);
      if (Math.abs(red - green) < 4 && Math.abs(red - blue) < 4) least = Math.min(least, red);
    }
    return least;
  };
  const [here, there] = [posts(0), posts(-10)];
  assert.deepEqual([graphics.shadowFrame(there).focus.radius, graphics.shadowFrame(there).around.radius], [8, 32]);
  const [nearShade, farShade, open] = [darkest(softwarePixels(here, 640), 640), darkest(softwarePixels(there, 640), 640), softwarePixels(here, 640)(40, 600)[0]];
  assert.ok(open - nearShade > 60 && farShade - nearShade <= 4, `open ${open}, shadow at the target ${nearShade}, 10 m away ${farShade}`);
  const far3 = pngPixels(Buffer.from((await offline.render([there]))[0]));
  const soft3 = softwarePixels(there, 320);
  let apart = 0;
  for (let y = 0; y < 320; y++) for (let x = 0; x < 320; x++) {
    if (Math.max(...far3(x, y).map((value, channel) => Math.abs(value - soft3(x, y)[channel]))) > 3) apart++;
  }
  assert.ok(apart / (320 * 320) < 0.04, `${apart} pixels differ by more than 3 code values`);
});

test('adds lamps, spots and bloom to a lit scene', t => {
  const dark = '.graded(1, "none")';
  const plain = softwarePixels(lookScene(t, { look: dark }));
  // A lamp one metre above the floor adds strength × cos / distance² to the floor below it and less farther away.
  const lamp = softwarePixels(lookScene(t, { look: '.withLamp(point3(-2m, 1m, 2m), "#ffffff", 0.5, 4m)' }));
  const spot = softwarePixels(lookScene(t, { look: '.withSpot(point3(-2m, 1m, 2m), point3(-2m, 0m, 2m), "#ffffff", 0.5, 4m, 20deg, 0)' }));
  let [lampLit, spotLit] = [0, 0];
  for (let y = 0; y < 160; y++) {
    for (let x = 0; x < 160; x++) {
      if (lamp(x, y)[0] > plain(x, y)[0] + 2) lampLit++;
      if (spot(x, y)[0] > plain(x, y)[0] + 2) spotLit++;
      assert.ok(lamp(x, y)[0] >= plain(x, y)[0] && spot(x, y)[0] <= lamp(x, y)[0], `at ${x},${y}`);
    }
  }
  // The spot lights only the floor inside its cone: a smaller area than the lamp reaches.
  assert.ok(spotLit > 20 && lampLit > spotLit * 3, `lamp ${lampLit}, spot ${spotLit}`);

  // Bloom leaves a frame with nothing above its threshold unchanged, and spreads brighter light onto its surroundings.
  const still = softwarePixels(lookScene(t, { look: '.withBloom(1, 60)' }));
  const glow = softwarePixels(lookScene(t, { look: '.withBloom(1, 0.2)' }));
  let [raised, changed] = [0, 0];
  for (let y = 0; y < 160; y++) {
    for (let x = 0; x < 160; x++) {
      if (still(x, y).some((value, channel) => value !== plain(x, y)[channel])) changed++;
      if (glow(x, y)[0] > plain(x, y)[0]) raised++;
      assert.ok(glow(x, y)[0] >= plain(x, y)[0]);
    }
  }
  assert.equal(changed, 0);
  assert.ok(raised > 160 * 160 / 4, `${raised} pixels raised`);

  for (const [look, message] of [['.withBloom(5)', /Bloom strength/], ['.withLamp(point3(0m, 1m, 0m), "#fff")', /six-digit/],
    ['.withSpot(point3(0m, 1m, 0m), point3(0m, 1m, 0m))', /aim at/], ['.withSpot(point3(0m, 1m, 0m), point3(0m, 0m, 0m), angle = 90deg)', /angle/],
    [Array.from({ length: 9 }, () => '.withLamp(point3(0m, 1m, 0m))').join(''), /at most 8/]]) {
    assert.throws(() => lookScene(t, { look }), { code: 'RG308', message });
  }
});

const glassScene = (t, { pane = '.opacity(0.4)', nodes = 'floor, ball, front, back', look = '.lit(point3(1m, 2m, 0.5m), sunStrength = 2, skyStrength = 0.4).withShadows().graded(1, "aces")' } = {}) => {
  const root = workspace(t);
  writeFileSync(join(root, 'main.rg'), `
const floor = object3d("floor", box(12m, 0.2m, 12m).paint("#808080"), point3(0m, -0.1m, 0m))
const ball = object3d("ball", sphere(0.5m, 24).paint("#ff5030").smooth(80deg), point3(0m, 0.5m, -1m))
const sheet = box(2m, 1.6m, 0.1m).paint("#40a0ff").material(0, 0.6)${pane}
const front = object3d("front", sheet, point3(-0.4m, 0.8m, 1.5m))
const back = object3d("back", sheet.paint("#ffd040")${pane && '.opacity(0.7)'}, point3(0.4m, 0.8m, 0.5m))
const view = perspective(point3(0m, 1.2m, 6m), point3(0m, 0.7m, 0m), 40deg)
video Look { sequence [sceneShot(scene3d([${nodes}], view, background = "#203040")${look}, 1s)] }
export Look to "look.mp4" at 30fps
`);
  return at(timeline(root, 'Look'), 0);
};

// Sun, spot and lamp, each casting shadows.
const veilLooks = ['.lit(point3(1m, 2m, 0.5m), sunStrength = 2, skyStrength = 0.4).withShadows().graded(1, "none")',
  '.lit(point3(1m, 2m, 0.5m), sunStrength = 0.1, skyStrength = 0.3).withSpot(point3(2m, 4m, -3m), point3(-0.6m, 0m, 2.5m), "#ffffff", 40, 14m, 30deg, 0.3, shadows = 1).graded(1, "none")',
  '.lit(point3(1m, 2m, 0.5m), sunStrength = 0.1, skyStrength = 0.3).withLamp(point3(1.5m, 3m, -2m), "#ffffff", 20, 14m, shadows = 1).graded(1, "none")'];
test('a see-through part mixes with what is behind it, farthest object first, and shades by its opacity', t => {
  // Without shadows, so that the picture behind a pane is the picture with no pane.
  for (const look of ['.lit(point3(1m, 2m, 0.5m), sunStrength = 2, skyStrength = 0.4).graded(1, "aces")', '', '.lit(point3(1m, 2m, 0.5m)).graded(1, "none").withBloom(0, 1)']) {
    const options = { look };
    const picture = (more = {}) => softwarePixels(glassScene(t, { ...options, ...more }), 320);
    const [glass, swapped, none, onlyFront, onlyBack] = [picture(), picture({ nodes: 'front, back, ball, floor' }), picture({ nodes: 'floor, ball' }),
      picture({ pane: '', nodes: 'floor, ball, front' }), picture({ pane: '', nodes: 'floor, ball, back' })];
    // Each pixel is the solid pane's own color laid over the picture behind it by its opacity: the back pane (0.7)
    // first, then the front one (0.4). Without bloom that is done in display values; with bloom in light, before
    // the tone curve, which this case leaves out.
    const [into, back] = look?.includes('Bloom') ? [light, value => code(value)] : [value => value, value => value];
    const mixed = (x, y, layers) => layers.reduce((under, [solid, share]) => under.map((value, channel) => into(solid(x, y)[channel]) * share + value * (1 - share)), none(x, y).map(into)).map(back);
    for (const [x, y, layers] of [[60, 150, [[onlyFront, 0.4]]], [245, 150, [[onlyBack, 0.7]]], [165, 150, [[onlyBack, 0.7], [onlyFront, 0.4]]], [165, 215, [[onlyBack, 0.7], [onlyFront, 0.4]]]]) {
      const expected = mixed(x, y, layers);
      assert.notDeepEqual(glass(x, y), none(x, y));
      for (const [channel, value] of glass(x, y).entries()) assert.ok(Math.abs(value - expected[channel]) <= 2, `${look} at ${x},${y}: ${glass(x, y)} for ${expected}`);
    }
    // The order the objects are listed in does not matter.
    for (let y = 0; y < 320; y += 3) for (let x = 0; x < 320; x += 3) assert.deepEqual(swapped(x, y), glass(x, y));
  }
  // A solid pane shades the floor beside it; a see-through one takes its opacity's share of the light the solid one
  // takes, under the sun, a spot and a lamp alike.
  for (const look of veilLooks) {
    const nodes = 'floor, ball, front';
    const [glass, none, solid] = [glassScene(t, { look, nodes }), glassScene(t, { look, nodes: 'floor, ball' }), glassScene(t, { look, nodes, pane: '' })].map(scene => softwarePixels(scene, 320));
    let [shaded, right] = [0, 0];
    for (let y = 170; y < 310; y++) for (let x = 10; x < 310; x++) {
      const [open, blocked, veiled] = [none, solid, glass].map(pixels => pixels(x, y));
      // Gray floor that the solid pane darkens and that is not seen through the pane.
      if (blocked[0] < open[0] - 30 && Math.abs(blocked[2] - blocked[0]) <= 2 && Math.abs(veiled[2] - veiled[0]) <= 2) {
        shaded++;
        if (Math.abs(light(veiled[0]) - (light(blocked[0]) + (light(open[0]) - light(blocked[0])) * 0.6)) < 0.012) right++;
      }
    }
    // A pixel on the shadow's outline may differ: the veil stands a cell's width farther off the surface.
    assert.ok(shaded > 30 && right >= shaded * 0.97, `${right} of ${shaded} shaded floor pixels keep 0.6 of the light under glass: ${look}`);
  }
  // 1 makes a part solid again; values outside (0, 1] and unknown keys are refused.
  const solidAgain = softwarePixels(glassScene(t, { pane: '.opacity(0.4).opacity(1)', nodes: 'floor, ball, front' }), 320);
  const plain = softwarePixels(glassScene(t, { pane: '', nodes: 'floor, ball, front' }), 320);
  for (let y = 0; y < 320; y += 5) for (let x = 0; x < 320; x += 5) assert.deepEqual(solidAgain(x, y), plain(x, y));
  for (const [pane, message] of [['.opacity(0)', /Opacity must be above 0 and at most 1/], ['.opacity(1.01)', /Opacity must be above 0/], ['.opacityPart("lid", 0.5)', /missing mesh part lid/]]) {
    assert.throws(() => glassScene(t, { pane }), message);
  }
});

test('WebGL draws see-through parts as the software renderer does, lit, plain and with bloom', { skip: !process.env.RIFFGLASS_CHROME }, async t => {
  const offline = await openOfflineWebGL(320, 320, process.env.RIFFGLASS_CHROME);
  t.after(() => offline.close());
  const scenes = [glassScene(t), glassScene(t, { nodes: 'front, back, ball, floor' }), glassScene(t, { look: '' }),
    glassScene(t, { look: '.lit(point3(1m, 2m, 0.5m), sunStrength = 3).withShadows().graded(1, "aces").withBloom(0.6, 0.8)' }),
    ...veilLooks.map(look => glassScene(t, { look, nodes: 'floor, ball, front' }))];
  const frames = await offline.render(scenes);
  for (const [index, scene] of scenes.entries()) {
    const [gpu, soft] = [pngPixels(Buffer.from(frames[index])), softwarePixels(scene, 320)];
    // Inside each pane and where both overlap, away from edges.
    for (const [x, y] of [[60, 150], [245, 150], [165, 150], [165, 215], [60, 110]]) {
      for (const [channel, value] of gpu(x, y).entries()) assert.ok(Math.abs(value - soft(x, y)[channel]) <= 2, `scene ${index} at ${x},${y}: ${gpu(x, y)} for ${soft(x, y)}`);
    }
    let far = 0;
    for (let y = 0; y < 320; y++) for (let x = 0; x < 320; x++) {
      if (Math.max(...gpu(x, y).map((value, channel) => Math.abs(value - soft(x, y)[channel]))) > 3) far++;
    }
    assert.ok(far / (320 * 320) < 0.04, `scene ${index}: ${far} pixels differ by more than 3 code values`);
  }
  // The floor a see-through pane shades, under the sun, a spot and a lamp: as dark in both renderers.
  for (const [index, look] of veilLooks.entries()) {
    const [gpu, soft, none] = [pngPixels(Buffer.from(frames[index + 4])), softwarePixels(scenes[index + 4], 320), softwarePixels(glassScene(t, { look, nodes: 'floor, ball' }), 320)];
    let [shaded, close] = [0, 0];
    for (let y = 170; y < 310; y++) for (let x = 10; x < 310; x++) {
      if (soft(x, y)[0] < none(x, y)[0] - 12 && Math.abs(soft(x, y)[2] - soft(x, y)[0]) <= 2) {
        shaded++;
        if (Math.abs(gpu(x, y)[0] - soft(x, y)[0]) <= 3) close++;
      }
    }
    assert.ok(shaded > 100 && close >= shaded * 0.95, `${close} of ${shaded} shaded floor pixels agree: ${look}`);
  }
});

const shadowSpot = (shadows, more = '') => `.withSpot(point3(2m, 4m, 0m), point3(-0.5m, 0m, 0m), "#ffffff", 20, 12m, 35deg, 0.3, ${shadows})${more}.graded(1, "none")`;

test('one spot can cast shadows, as strong as asked', t => {
  const [none, open, half, full] = ['.graded(1, "none")', shadowSpot(0), shadowSpot(0.5), shadowSpot(1)].map(look => softwarePixels(lookScene(t, { look, metal: 0, rough: 1 })));
  // Behind the block, seen from the spot, the floor loses the spot's light: all of it, or the asked share.
  const [dark, lit, between, shaded] = [none, open, half, full].map(pixels => light(pixels(50, 80)[0]));
  assert.ok(lit > dark * 1.5, `The spot adds too little to test: ${dark} to ${lit}`);
  assert.ok(Math.abs(shaded - dark) < 0.004, `Full shadow ${shaded}, no spot ${dark}`);
  assert.ok(Math.abs(between - (dark + lit) / 2) < 0.006, `Half shadow ${between}, between ${dark} and ${lit}`);
  // Floor the spot sees, and the block's lit top, are unchanged.
  let [same, darker] = [0, 0];
  for (let y = 0; y < 160; y++) {
    for (let x = 0; x < 160; x++) {
      assert.ok(full(x, y)[0] <= open(x, y)[0] && full(x, y)[0] >= none(x, y)[0], `at ${x},${y}`);
      if (full(x, y)[0] === open(x, y)[0]) same++;
      else darker++;
    }
  }
  assert.ok(darker > 300 && same > 160 * 160 * 0.8, `${darker} pixels darker, ${same} the same`);
  assert.deepEqual(full(80, 52), open(80, 52));
  for (const [look, message] of [[shadowSpot(2), /shadow strength/], [shadowSpot(1, shadowSpot(1) + shadowSpot(1) + shadowSpot(1) + shadowSpot(1)), /Up to four spots/],
    ['.withSpot(point3(0m, 3m, 0m), point3(0m, 0m, 0m), angle = 80deg, shadows = 1)', /75deg/]]) {
    assert.throws(() => lookScene(t, { look }), { code: 'RG308', message });
  }
});

const skyLook = (image, more = '') => `.withSkyImage(${image}${more}).graded(1, "none")`;

test('a sky image lights and is mirrored as the sky it shows', t => {
  const frame = (look, options) => softwarePixels(lookScene(t, { look, ...options }));
  // An image of one color is that color of sky, on matte paint and on metal of any roughness.
  for (const options of [{ metal: 0, rough: 1 }, { metal: 1, rough: 0.1 }, { metal: 1, rough: 0.7 }]) {
    const [image, plain] = [frame(skyLook('checker(64, 8, "#c08040", "#c08040")'), options),
      frame('.graded(1, "none")', options)];
    const tinted = softwarePixels(lookScene(t, { look: '.graded(1, "none")', ...options, sky: '#c08040' }));
    let [worst, moved] = [0, 0];
    for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) {
      worst = Math.max(worst, ...image(x, y).map((value, channel) => Math.abs(value - tinted(x, y)[channel])));
      if (String(image(x, y)) !== String(plain(x, y))) moved++;
    }
    assert.ok(worst <= 1, `One-color image and that sky differ by ${worst}`);
    assert.ok(moved > 2000, `The image changed ${moved} pixels`);
  }
  // Stripes run across the image, so they are bands of height: a mirror ball shows them, and strength scales them.
  const banded = 'stripes(64, 16, "#ffffff", "#202020")';
  const [mirror, strong, rough] = [frame(skyLook(banded), { metal: 1, rough: 0.05, sun: 0 }), frame(skyLook(banded, ', 2'), { metal: 1, rough: 0.05, sun: 0 }),
    frame(skyLook(banded), { metal: 1, rough: 1, sun: 0 })];
  const column = pixels => Array.from({ length: 30 }, (_, step) => light(pixels(150, 56 + step * 2)[0]));
  const spread = values => Math.max(...values) - Math.min(...values);
  assert.ok(spread(column(mirror)) > 0.1, `A mirror ball shows the bands: ${column(mirror)}`);
  assert.ok(spread(column(rough)) < spread(column(mirror)) / 3, `A rough ball blurs them: ${column(rough)}`);
  for (const [index, value] of column(mirror).entries()) {
    assert.ok(Math.abs(column(strong)[index] - Math.min(1, value * 2)) < 0.02, `Twice the strength at ${index}: ${column(strong)[index]} for ${value}`);
  }
  for (const [look, message] of [[skyLook('checker(64)', ', 0'), /strength above 0/], [skyLook('checker(64)', ', 17'), /strength above 0/]]) {
    assert.throws(() => lookScene(t, { look }), { code: 'RG308', message });
  }
});

test('a shown sky image is drawn behind the scene along each line of sight', t => {
  const wide = 'perspective(point3(3m, 1.5m, 6m), point3(0m, 0.5m, 0m), 60deg)';
  const flat = 'checker(64, 8, "#c08040", "#c08040")';
  const corners = pixels => [[1, 1], [158, 1], [1, 158], [158, 158]].map(([x, y]) => pixels(x, y));
  const hidden = lookScene(t, { look: skyLook(flat, ', 0.5'), view: wide });
  const shown = lookScene(t, { look: skyLook(flat, ', 0.5, true'), view: wide });
  assert.equal(shown.light.image.shown, true);
  assert.equal('shown' in hidden.light.image, false);
  // Unshown, the corners keep the background color; shown, they are the image's light: its color times the sky's.
  const code = value => Math.round((value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055) * 255);
  const tint = [1, 3, 5].map(at => light(parseInt(shown.light.sky.slice(at, at + 2), 16)) * shown.light.skyStrength * 0.5);
  const expected = [0xc0, 0x80, 0x40].map((value, channel) => code(Math.min(1, light(value) * tint[channel])));
  const [open, closed] = [softwarePixels(shown), softwarePixels(hidden)];
  for (const corner of corners(open)) assert.deepEqual([...corner], expected);
  for (const corner of corners(closed)) assert.notDeepEqual([...corner], expected);
  // The scene in front is the same picture either way.
  assert.deepEqual(open(80, 100), closed(80, 100));
  // Stripes are bands of height: a perspective view sees different ones up and down the frame, an orthographic view one.
  const banded = 'stripes(64, 16, "#ffffff", "#202020")';
  const tall = softwarePixels(lookScene(t, { look: skyLook(banded, ', 1, true'), view: wide }));
  assert.ok(new Set(Array.from({ length: 40 }, (_, y) => tall(2, y)[0])).size > 1);
  const level = softwarePixels(lookScene(t, { look: skyLook(banded, ', 1, true') }));
  assert.equal(new Set(corners(level).map(String)).size, 1);
  // Blurred, the bands run into each other: the column spans fewer code values, and a flat image is unchanged.
  const span = pixels => { const column = Array.from({ length: 60 }, (_, y) => pixels(2, y)[0]); return Math.max(...column) - Math.min(...column); };
  const soft = lookScene(t, { look: skyLook(banded, ', 1, true, 0.6'), view: wide });
  assert.equal(soft.light.image.blur, 0.6);
  assert.ok(span(softwarePixels(soft)) < span(tall) / 2, `Blur 0.6 spans ${span(softwarePixels(soft))} against ${span(tall)}`);
  assert.deepEqual(corners(softwarePixels(lookScene(t, { look: skyLook(flat, ', 0.5, true, 1'), view: wide }))).map(corner => [...corner]), corners(open).map(corner => [...corner]));
  assert.throws(() => lookScene(t, { look: skyLook(banded, ', 1, true, 1.5') }), { code: 'RG308', message: /blurred by 0 to 1/ });
  assert.throws(() => lookScene(t, { look: skyLook(banded, ', 1, false, 0.5') }), { code: 'RG308', message: /Only a shown/ });
  // Shown at its own strength: the backdrop is that of the image lit at that strength, the scene in front is unchanged.
  const [apart, dim, bright] = [', 2, true, 0, 0.5', ', 0.5, true', ', 2, true'].map(look => softwarePixels(lookScene(t, { look: skyLook(banded, look), view: wide })));
  for (const y of [2, 20, 40]) assert.deepEqual(apart(2, y), dim(2, y));
  assert.notDeepEqual(dim(2, 2), bright(2, 2));
  assert.deepEqual(apart(80, 100), bright(80, 100));
  assert.throws(() => lookScene(t, { look: skyLook(banded, ', 1, false, 0, 0.5') }), { code: 'RG308', message: /Only a shown/ });
  assert.throws(() => lookScene(t, { look: skyLook(banded, ', 1, true, 0, 17') }), { code: 'RG308', message: /shown at/ });
});

test('WebGL draws a sky image as the software renderer does', { skip: !process.env.RIFFGLASS_CHROME }, async t => {
  const offline = await openOfflineWebGL(160, 160, process.env.RIFFGLASS_CHROME);
  t.after(() => offline.close());
  const cloudy = 'noise(128, 4, 3, "#203060", "#fff0c0")';
  const scenes = [
    lookScene(t, { look: skyLook(cloudy), metal: 1, rough: 0.05 }),
    lookScene(t, { look: skyLook(cloudy, ', 1.5'), metal: 0.5, rough: 0.5 }),
    lookScene(t, { look: skyLook(cloudy), metal: 0, rough: 1 }),
    lookScene(t, { look: `.withShadows().withLamp(point3(-2m, 1m, 2m), "#ffb060", 2, 5m).withSkyImage(stripes(64, 4, "#ffffff", "#202020")).graded(1.2, "aces")`, rough: 0.3,
      view: 'perspective(point3(3m, 4m, 6m), point3(0m, 0m, 0m), 45deg)' }),
    // Shown behind the scene: through a perspective view, with bloom and a tone curve, and through an orthographic view.
    lookScene(t, { look: skyLook(cloudy, ', 1.5, true'), metal: 1, rough: 0.05, view: 'perspective(point3(3m, 1.5m, 6m), point3(0m, 0.5m, 0m), 60deg)' }),
    lookScene(t, { look: skyLook(cloudy, ', 1.5, true, 0, 0.6'), metal: 1, rough: 0.05, view: 'perspective(point3(3m, 1.5m, 6m), point3(0m, 0.5m, 0m), 60deg)' }),
    lookScene(t, { look: `${skyLook(cloudy, ', 4, true')}.graded(1.2, "aces").withBloom(0.8, 0.6)`, metal: 1, rough: 0.05, view: 'perspective(point3(-3m, 1m, 5m), point3(0m, 0.5m, 0m), 70deg)' }),
    lookScene(t, { look: skyLook(cloudy, ', 1, true'), metal: 0, rough: 1 }),
    // Shown blurred.
    lookScene(t, { look: skyLook(cloudy, ', 1.5, true, 0.4'), metal: 1, rough: 0.05, view: 'perspective(point3(3m, 1.5m, 6m), point3(0m, 0.5m, 0m), 60deg)' }),
    // Plain sky again after an image.
    lookScene(t, { look: '.graded(1, "none")' }),
  ];
  const frames = await offline.render(scenes);
  for (const [index, bytes] of frames.entries()) {
    const [gpu, soft] = [pngPixels(Buffer.from(bytes)), softwarePixels(scenes[index])];
    let [worst, far] = [0, 0];
    for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) {
      const difference = Math.max(...gpu(x, y).map((value, channel) => Math.abs(value - soft(x, y)[channel])));
      if (difference > 3) far++;
      worst = Math.max(worst, difference);
    }
    assert.ok(far / (160 * 160) < 0.04, `Frame ${index}: ${far} pixels differ by more than 3 code values (worst ${worst}).`);
  }
});

// A Radiance picture: `light(x, y)` gives each pixel's three amounts of light. Rows are run-packed when asked.
const rgbe = (red, green, blue) => {
  const most = Math.max(red, green, blue);
  if (most < 1e-30) return [0, 0, 0, 0];
  let power = Math.ceil(Math.log2(most));
  if (most * 256 / 2 ** power >= 255.5) power++;
  return [...[red, green, blue].map(value => Math.round(value * 256 / 2 ** power)), power + 128];
};
const skyBytes = (width, height, lightAt, packed = false) => {
  const rows = [];
  for (let y = 0; y < height; y++) {
    const row = Array.from({ length: width }, (_, x) => rgbe(...lightAt(x, y)));
    if (!packed) { rows.push(Buffer.from(row.flat())); continue; }
    const out = [2, 2, width >> 8, width & 255];
    for (let channel = 0; channel < 4; channel++) {
      for (let x = 0; x < width;) {
        let run = 1;
        while (x + run < width && run < 127 && row[x + run][channel] === row[x][channel]) run++;
        if (run >= 3) { out.push(128 + run, row[x][channel]); x += run; continue; }
        let plain = 1;
        while (x + plain < width && plain < 128 && !(x + plain + 2 < width && row[x + plain][channel] === row[x + plain + 1][channel] && row[x + plain][channel] === row[x + plain + 2][channel])) plain++;
        out.push(plain, ...row.slice(x, x + plain).map(pixel => pixel[channel]));
        x += plain;
      }
    }
    rows.push(Buffer.from(out));
  }
  return Buffer.concat([Buffer.from(`#?RADIANCE\n# made for a test\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`), ...rows]);
};
// A dim blue sky, lighter upward, with a small sun `sun` times as bright as white.
const sunnySky = sun => (x, y) => (x - 96) ** 2 + (y - 12) ** 2 < 9 ? [sun, sun * 0.9, sun * 0.7] : [0.05 + 0.1 * (1 - y / 64), 0.08 + 0.2 * (1 - y / 64), 0.15 + 0.5 * (1 - y / 64)];
const fileLook = (more = '') => `.withSkyImage(skyFile("sky.hdr")${more})`;
const withSky = (bytes, options) => ({ ...options, prepare: root => writeFileSync(join(root, 'sky.hdr'), bytes) });

test('a sky file holds light brighter than white, read the same from packed and plain rows', t => {
  const frame = (bytes, look, options) => softwarePixels(lookScene(t, withSky(bytes, { look, sun: 0, ...options })));
  const same = (a, b) => {
    let worst = 0;
    for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) worst = Math.max(worst, ...a(x, y).map((value, channel) => Math.abs(value - b(x, y)[channel])));
    return worst;
  };
  // Light of 2 everywhere is a white image at twice the strength, on matte paint and on metal.
  for (const options of [{ metal: 0, rough: 1 }, { metal: 1, rough: 0.1 }, { metal: 1, rough: 0.7 }]) {
    const file = frame(skyBytes(32, 16, () => [2, 2, 2]), `${fileLook(', 0.2')}.graded(1, "none")`, options);
    const white = softwarePixels(lookScene(t, { look: skyLook('checker(64, 8, "#ffffff", "#ffffff")', ', 0.4'), sun: 0, ...options }));
    assert.ok(same(file, white) <= 1, `Light of 2 and white at twice the strength differ by ${same(file, white)}`);
  }
  // Packed rows and plain rows are the same picture.
  const look = `${fileLook(', 1, true')}.graded(1, "aces")`;
  const view = { view: 'perspective(point3(3m, 1.5m, 6m), point3(0m, 0.5m, 0m), 60deg)', metal: 1, rough: 0.05 };
  const [plain, packed] = [false, true].map(pack => frame(skyBytes(128, 64, sunnySky(400), pack), look, view));
  assert.equal(same(plain, packed), 0);
  assert.notDeepEqual(skyBytes(128, 64, sunnySky(400), true), skyBytes(128, 64, sunnySky(400)));
  // The sun in the file lights matte paint far more than the same picture stopped at white.
  const matte = { metal: 0, rough: 1 };
  const [bright, stopped] = [400, 1].map(sun => frame(skyBytes(128, 64, sunnySky(sun)), `${fileLook()}.graded(1, "none")`, matte));
  let [gained, lost] = [0, 0];
  for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) {
    const change = light(bright(x, y)[0]) - light(stopped(x, y)[0]);
    if (change > 0.05) gained++;
    if (change < -0.01) lost++;
  }
  assert.ok(gained > 3000 && !lost, `${gained} pixels gained light from the sun and ${lost} lost some`);
  // What is refused: a file that is not one, one cut short, one too large, a strength above 4, and paint on a mesh.
  const good = skyBytes(32, 16, () => [1, 1, 1], true);
  for (const [bytes, message] of [[Buffer.from('P6\n32 16\n255\n'), /Radiance \.hdr picture/], [good.subarray(0, good.length - 9), /damaged row|ends before/],
    [skyBytes(8, 8, () => [1, 1, 1]).subarray(0, 200), /ends before/], [skyBytes(1025, 4, () => [1, 1, 1]), /4 to 1024 pixels across/],
    [Buffer.from(good.toString('latin1').replace('32-bit_rle_rgbe', '32-bit_rle_xyze'), 'latin1'), /32-bit_rle_rgbe/]]) {
    assert.throws(() => lookScene(t, withSky(bytes, { look: fileLook() })), { code: 'RG435', message });
  }
  assert.throws(() => lookScene(t, withSky(good, { look: fileLook(', 5') })), { code: 'RG308', message: /up to 4/ });
  const root = workspace(t);
  writeFileSync(join(root, 'sky.hdr'), good);
  writeFileSync(join(root, 'main.rg'), `input sky: Texture = skyFile("sky.hdr")\nconst Painted = box(1m, 1m, 1m).withTexture(sky)\nexport Painted to "painted.glb"\n`);
  assert.throws(() => loadProject(root).plan(loadProject(root).target('Painted')), { code: 'RG435', message: /cannot be painted on a mesh/ });
});

test('WebGL draws a sky file as the software renderer does', { skip: !process.env.RIFFGLASS_CHROME }, async t => {
  const offline = await openOfflineWebGL(160, 160, process.env.RIFFGLASS_CHROME);
  t.after(() => offline.close());
  const bytes = skyBytes(128, 64, sunnySky(400), true);
  const scenes = [
    lookScene(t, withSky(bytes, { look: `${fileLook()}.graded(1, "none")`, metal: 1, rough: 0.05, sun: 0 })),
    lookScene(t, withSky(bytes, { look: `${fileLook(', 0.5')}.graded(1, "aces")`, metal: 0.5, rough: 0.5 })),
    lookScene(t, withSky(bytes, { look: `${fileLook()}.graded(0.5, "neutral")`, metal: 0, rough: 1, sun: 0 })),
    lookScene(t, withSky(bytes, { look: `${fileLook(', 1, true')}.graded(1, "aces")`, metal: 1, rough: 0.05, view: 'perspective(point3(3m, 1.5m, 6m), point3(0m, 0.5m, 0m), 60deg)' })),
    lookScene(t, withSky(bytes, { look: `${fileLook(', 2, true')}.graded(1.2, "aces").withBloom(0.8, 0.6)`, metal: 1, rough: 0.2, view: 'perspective(point3(-3m, 1m, 5m), point3(0m, 0.5m, 0m), 70deg)' })),
    // An image of display values again after a file of light.
    lookScene(t, { look: skyLook('noise(128, 4, 3, "#203060", "#fff0c0")'), metal: 1, rough: 0.05 }),
  ];
  const frames = await offline.render(scenes);
  for (const [index, png] of frames.entries()) {
    const [gpu, soft] = [pngPixels(Buffer.from(png)), softwarePixels(scenes[index])];
    let [worst, far] = [0, 0];
    for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) {
      const difference = Math.max(...gpu(x, y).map((value, channel) => Math.abs(value - soft(x, y)[channel])));
      if (difference > 3) far++;
      worst = Math.max(worst, difference);
    }
    if (process.env.RIFFGLASS_KEEP) console.log('SKYFILE', index, far, worst);
    assert.ok(far / (160 * 160) < 0.04, `Frame ${index}: ${far} pixels differ by more than 3 code values (worst ${worst}).`);
  }
});

test('a 3D game keeps a sky file in its package, once in its take, and in the film cut from it', async t => {
  const root = workspace(t);
  const source = readFileSync(join(root, 'main.rg'), 'utf8');
  const plain = 'return scene3d(nodes, bayView, background = "#171121")';
  assert.ok(source.includes(plain));
  writeFileSync(join(root, 'sky.hdr'), skyBytes(128, 64, sunnySky(400), true));
  writeFileSync(join(root, 'main.rg'), `input sunny: Texture = skyFile("sky.hdr")\n${source.replace(plain, `${plain}.lit(point3(0m, 3m, 4m), sunStrength = 0).withSkyImage(sunny, 2, true)`)}`);
  const project = loadProject(root);
  const page = readFileSync(join(root, build(project, project.target('DockingBay')).output), 'utf8');
  const recorded = capture(project, 'DockingBay', 'takes/final.take', undefined, 'solve.json');
  const text = readFileSync(join(root, recorded.output), 'utf8');
  const take = JSON.parse(text);
  const [sky] = take.textures.filter(texture => texture.rgbe !== undefined);
  assert.deepEqual([sky.width, sky.height, sky.rgba], [128, 64, undefined]);
  const packed = packImage(sky, deflateSync);
  assert.ok(packed.packedSky.length < sky.rgbe.length);
  assert.equal(page.split(JSON.stringify(packed)).length, 2, 'The page carries the light exactly once.');
  assert.deepEqual(await openImages([packed]), [sky]);
  for (const sample of take.samples) assert.deepEqual(sample[3].image, { texture: sky.id, strength: 2, shown: true });
  assert.equal(text.split(sky.rgbe).length, 2, 'The file is stored once.');
  validateTake(take, 'takes/final.take');
  // A strength above a sky file's 4, light changed after it was named, and the light as a mesh's paint are refused.
  const strong = structuredClone(take);
  strong.samples[0][3].image.strength = 5;
  assert.throws(() => validateTake(strong, 'takes/damaged.take'), { code: 'RG305', message: /invalid stage light/ });
  const changed = structuredClone(take);
  const swapped = Buffer.from(sky.rgbe, 'base64');
  swapped[0] ^= 1;
  changed.textures.find(texture => texture.id === sky.id).rgbe = swapped.toString('base64');
  assert.throws(() => validateTake(changed, 'takes/damaged.take'), { code: 'RG305', message: /texture bytes/ });
  const painted = structuredClone(take);
  painted.scene.assets[0][0].texture = sky.id;
  assert.throws(() => validateTake(painted, 'takes/damaged.take'), { code: 'RG305' });
  const scene = at(timeline(root, 'DockReview'), 0.5);
  assert.equal(scene.light.image.texture.rgbe, sky.rgbe);
});

const sideSpot = (side, shadows, color = '#ffffff') => `.withSpot(point3(${2 * side}m, 4m, 0m), point3(${-0.5 * side}m, 0m, 0m), "${color}", 20, 12m, 35deg, 0.3, ${shadows})`;

test('up to four spots cast shadows, each its own', t => {
  const frame = look => softwarePixels(lookScene(t, { look: `${look}.graded(1, "none")`, metal: 0, rough: 1 }));
  const [both, right, left, open] = [sideSpot(1, 1) + sideSpot(-1, 1), sideSpot(1, 0), sideSpot(-1, 0), sideSpot(1, 0) + sideSpot(-1, 0)].map(frame);
  // Left of the block the right spot is blocked, so only the left spot's light is there; and the reverse.
  for (const [x, alone] of [[50, left], [110, right]]) {
    assert.ok(Math.abs(light(both(x, 80)[0]) - light(alone(x, 80)[0])) < 0.004, `at ${x}: ${both(x, 80)} for ${alone(x, 80)}`);
    assert.ok(light(open(x, 80)[0]) > light(both(x, 80)[0]) * 1.3, `at ${x}: open ${open(x, 80)}, shadowed ${both(x, 80)}`);
  }
  // The block's top sees both spots.
  assert.deepEqual(both(80, 52), open(80, 52));
});

test('WebGL draws the shadows of two and of four spots as the software renderer does', { skip: !process.env.RIFFGLASS_CHROME }, async t => {
  const offline = await openOfflineWebGL(160, 160, process.env.RIFFGLASS_CHROME);
  t.after(() => offline.close());
  const four = sideSpot(1, 1, '#ff8080') + sideSpot(-1, 0.6, '#8080ff')
    + '.withSpot(point3(0m, 4m, 3m), point3(0m, 0m, 0m), "#80ff80", 20, 12m, 30deg, 0.3, 1).withLamp(point3(0m, 2m, 2m), "#ffffff", 1, 6m)'
    + '.withSpot(point3(1.8m, 4m, -2m), point3(1.8m, 0m, 0.5m), "#ffffff", 20, 12m, 30deg, 0.3, 0.8)';
  const scenes = [
    lookScene(t, { look: `${sideSpot(1, 1)}${sideSpot(-1, 1)}.graded(1, "none")`, metal: 0, rough: 1 }),
    lookScene(t, { look: `${four}.graded(1, "none")`, metal: 0, rough: 1 }),
    lookScene(t, { look: `.withShadows()${four}.graded(1.2, "aces")`, rough: 0.4, view: 'perspective(point3(3m, 4m, 6m), point3(0m, 0m, 0m), 45deg)' }),
    // A floor corner level with the spot, where the distance along its aim is 0.
    lookScene(t, { look: '.withSpot(point3(-2m, 2m, 2m), point3(0m, 0m, 0m), "#ffffff", 20, 12m, 35deg, 0.3, 1).graded(1, "none")', metal: 0, rough: 1 }),
    // One caster again after four: the single map must take over from the shared one.
    lookScene(t, { look: `${sideSpot(-1, 1)}.graded(1, "none")`, metal: 0, rough: 1 }),
  ];
  const frames = await offline.render(scenes);
  for (const [index, bytes] of frames.entries()) {
    const [gpu, soft] = [pngPixels(Buffer.from(bytes)), softwarePixels(scenes[index])];
    let [worst, far] = [0, 0];
    for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) {
      const difference = Math.max(...gpu(x, y).map((value, channel) => Math.abs(value - soft(x, y)[channel])));
      if (difference > 3) far++;
      worst = Math.max(worst, difference);
    }
    assert.ok(far / (160 * 160) < 0.04, `Frame ${index}: ${far} pixels differ by more than 3 code values (worst ${worst}).`);
    if (index !== 2 && index !== 3) for (const [x, y] of [[50, 80], [110, 80], [80, 52]]) {
      const difference = Math.max(...gpu(x, y).map((value, channel) => Math.abs(value - soft(x, y)[channel])));
      assert.ok(difference <= 2, `Frame ${index} at ${x},${y}: WebGL ${gpu(x, y)}, software ${soft(x, y)}`);
    }
  }
});

const sideLamp = (side, shadows, color = '#ffffff', height = 4) => `.withLamp(point3(${2 * side}m, ${height}m, 0m), "${color}", 20, 12m, ${shadows})`;

test('a lamp that shines all round can cast shadows, as strong as asked', t => {
  const frame = look => softwarePixels(lookScene(t, { look: `${look}.graded(1, "none")`, metal: 0, rough: 1 }));
  const [none, open, half, full] = ['', sideLamp(1, 0), sideLamp(1, 0.5), sideLamp(1, 1)].map(frame);
  const [dark, lit, between, shaded] = [none, open, half, full].map(pixels => light(pixels(50, 80)[0]));
  assert.ok(lit > dark * 1.5, `The lamp adds too little to test: ${dark} to ${lit}`);
  assert.ok(Math.abs(shaded - dark) < 0.004, `Full shadow ${shaded}, no lamp ${dark}`);
  assert.ok(Math.abs(between - (dark + lit) / 2) < 0.006, `Half shadow ${between}, between ${dark} and ${lit}`);
  let [same, darker] = [0, 0];
  for (let y = 0; y < 160; y++) {
    for (let x = 0; x < 160; x++) {
      assert.ok(full(x, y)[0] <= open(x, y)[0] && full(x, y)[0] >= none(x, y)[0], `at ${x},${y}`);
      if (full(x, y)[0] === open(x, y)[0]) same++;
      else darker++;
    }
  }
  assert.ok(darker > 300 && same > 160 * 160 * 0.8, `${darker} pixels darker, ${same} the same`);
  assert.deepEqual(full(80, 52), open(80, 52));
  // A low lamp beside the block reaches the floor through its side views, across their joins: nothing it lights
  // gets brighter, and no thin lit or dark line appears where two views meet.
  const [low, lowOpen] = [sideLamp(1, 1, '#ffffff', 0.6), sideLamp(1, 0, '#ffffff', 0.6)].map(frame);
  let [lines, shadowed] = [0, 0];
  for (let y = 1; y < 159; y++) {
    for (let x = 1; x < 159; x++) {
      const here = low(x, y)[0];
      assert.ok(here <= lowOpen(x, y)[0], `at ${x},${y}`);
      if (here < lowOpen(x, y)[0] - 8) shadowed++;
      const around = [[-1, 0], [1, 0], [0, -1], [0, 1]].map(([dx, dy]) => low(x + dx, y + dy)[0]);
      const openAround = [[-1, 0], [1, 0], [0, -1], [0, 1]].map(([dx, dy]) => lowOpen(x + dx, y + dy)[0]);
      // A pixel unlike all four neighbours where the unshadowed frame is smooth.
      if (Math.max(...openAround) - Math.min(...openAround) < 6 && Math.abs(lowOpen(x, y)[0] - openAround[0]) < 6
        && (here > Math.max(...around) + 12 || here < Math.min(...around) - 12)) lines++;
    }
  }
  assert.ok(shadowed > 300, `${shadowed} pixels shadowed by the low lamp`);
  assert.equal(lines, 0);
  for (const [look, message] of [[sideLamp(1, 2), /Lamp shadow strength/], [sideLamp(1, 1) + sideLamp(-1, 1) + sideLamp(1, 1), /Up to two lamps/]]) {
    assert.throws(() => lookScene(t, { look }), { code: 'RG308', message });
  }
  // Four spots and two lamps together are allowed.
  lookScene(t, { look: sideSpot(1, 1) + sideSpot(-1, 1) + sideSpot(1, 1) + sideSpot(-1, 1) + sideLamp(1, 1) + sideLamp(-1, 1) });
});

test('WebGL draws the shadows of lamps that shine all round as the software renderer does', { skip: !process.env.RIFFGLASS_CHROME }, async t => {
  const offline = await openOfflineWebGL(160, 160, process.env.RIFFGLASS_CHROME);
  t.after(() => offline.close());
  const scenes = [
    lookScene(t, { look: `${sideLamp(1, 1)}.graded(1, "none")`, metal: 0, rough: 1 }),
    lookScene(t, { look: `${sideLamp(1, 1, '#ffffff', 0.6)}.graded(1, "none")`, metal: 0, rough: 1 }),
    lookScene(t, { look: `${sideLamp(1, 1, '#ff8080')}${sideLamp(-1, 0.6, '#8080ff', 1)}.graded(1, "none")`, metal: 0, rough: 1 }),
    lookScene(t, { look: `.withShadows()${sideSpot(1, 1, '#ff8080')}${sideLamp(-1, 1, '#8080ff', 1.5)}${sideSpot(-1, 0.7)}${sideLamp(0.4, 0.8, '#80ff80', 2)}.graded(1.2, "aces")`, rough: 0.4,
      view: 'perspective(point3(3m, 4m, 6m), point3(0m, 0m, 0m), 45deg)' }),
    // One spot again after lamps: the single map must take over from the shared one.
    lookScene(t, { look: `${sideSpot(-1, 1)}.graded(1, "none")`, metal: 0, rough: 1 }),
  ];
  const frames = await offline.render(scenes);
  for (const [index, bytes] of frames.entries()) {
    const [gpu, soft] = [pngPixels(Buffer.from(bytes)), softwarePixels(scenes[index])];
    let [worst, far] = [0, 0];
    for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) {
      const difference = Math.max(...gpu(x, y).map((value, channel) => Math.abs(value - soft(x, y)[channel])));
      if (difference > 3) far++;
      worst = Math.max(worst, difference);
    }
    assert.ok(far / (160 * 160) < 0.04, `Frame ${index}: ${far} pixels differ by more than 3 code values (worst ${worst}).`);
  }
});

// A floor and two walls seen from inside. An optional sheet 2 cm thick hangs over the floor at a height and place.
// The walls and floor are long boxes that pass through each other, or, fitted, end where they meet.
const cornerScene = (t, light, sheet = '', fitted = false, sun = 'point3(-1m, 3m, 2m), sunStrength = 0') => {
  const root = workspace(t);
  const [long, place] = fitted ? ['9.9m', '1.05m'] : ['12m', '0m'];
  writeFileSync(join(root, 'main.rg'), `
const floor = box(${long}, 0.2m, ${long}).paint("#b0b0a8")
const wall = box(${long}, 4m, 0.2m).paint("#a8b0c0")
const side = box(0.2m, 4m, ${long}).paint("#a8b0c0")
const sheet = box(1m, 0.02m, 1m).paint("#c06030")
const view = perspective(point3(5m, 4.5m, 7m), point3(0m, 0.6m, 0m), 40deg)
video Corner { sequence [sceneShot(scene3d([object3d("floor", floor, point3(${place}, -0.1m, ${place})), object3d("wall", wall, point3(${place}, 2m, -4m)),
  object3d("side", side, point3(-4m, 2m, ${place}))${sheet && `, object3d("sheet", sheet, ${sheet})`}], view, background = "#05060a")
  .lit(${sun}, skyStrength = 0.08)${light}.graded(1, "none"), 1s)] }
export Corner to "corner.mp4" at 30fps
`);
  return at(timeline(root, 'Corner'), 0);
};
// Lights at four places, two of them low over the floor, where it runs steeply away from the light.
const cornerLights = [[0, 1.3, 0], [1.5, 0.4, 2], [-2, 3.5, -1], [-3.2, 0.6, 3]].flatMap(([x, y, z]) => [
  [`a spot at ${x}, ${y}, ${z}`, shadows => `.withSpot(point3(${x}m, ${y}m, ${z}m), point3(-3.5m, 0.8m, -3.5m), "#ffd8a0", 12, 16m, 40deg, 0.3, ${shadows})`],
  [`a lamp at ${x}, ${y}, ${z}`, shadows => `.withLamp(point3(${x}m, ${y}m, ${z}m), "#ffd8a0", 12, 16m, ${shadows})`]]);
// Where a light's shadows darken a frame by more than 6 code values, as a set of pixel numbers.
const darkened = (open, shut, size) => {
  const found = new Set();
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (shut(x, y)[0] < open(x, y)[0] - 6) found.add(y * size + x);
  return found;
};
const somePlaces = marks => [...marks].slice(0, 8).map(index => `${index % 320},${Math.floor(index / 320)}`).join(' ');
// Two sheets: one well above the floor, one 3 cm above it near the far wall. Little of the low one's shadow shows
// past the sheet itself.
const cornerSheets = [['high', 'point3(-2m, 0.3m, -2m)', 150], ['low', 'point3(-2.6m, 0.04m, -3m)', 25]];

test('where two walls or a wall and the floor meet, a spot or lamp that casts shadows leaves no dark marks', t => {
  for (const [name, light] of cornerLights) {
    // With no sheet, nothing in view is behind anything else as the light sees it.
    const [open, shut] = [0, 1].map(shadows => softwarePixels(cornerScene(t, light(shadows)), 320));
    const marks = darkened(open, shut, 320);
    assert.equal(marks.size, 0, `${name}: ${marks.size} pixels darkened with nothing to shadow them, at ${somePlaces(marks)}`);
  }
  for (const [name, light] of cornerLights.slice(0, 2)) {
    for (const [which, place, least] of cornerSheets) {
      const [bare, shaded] = [0, 1].map(shadows => softwarePixels(cornerScene(t, light(shadows), place), 320));
      const under = darkened(bare, shaded, 320).size;
      assert.ok(under > least, `${name}: the ${which} sheet darkens ${under} pixels`);
    }
  }
});

test('the sun leaves no dark marks where walls and floor meet, and a thin sheet still casts its shadow', t => {
  // Suns high, low along each wall, and nearly level with the floor.
  for (const sun of ['2m, 3m, 1m', '1m, 0.3m, 1m', '2m, 1m, 0.3m', '0.2m, 3m, 1m', '1m, 0.1m, 0.4m']) {
    const frame = (shadows, sheet) => softwarePixels(cornerScene(t, shadows ? '.withShadows()' : '', sheet, false, `point3(${sun}), sunStrength = 1`), 320);
    const marks = darkened(frame(false), frame(true), 320);
    assert.equal(marks.size, 0, `a sun at ${sun}: ${marks.size} pixels darkened with nothing to shadow them, at ${somePlaces(marks)}`);
  }
  for (const [which, place, least] of cornerSheets) {
    const frame = shadows => softwarePixels(cornerScene(t, shadows ? '.withShadows()' : '', place, false, 'point3(2m, 3m, 1m), sunStrength = 1'), 320);
    const under = darkened(frame(false), frame(true), 320).size;
    assert.ok(under > least, `the ${which} sheet darkens ${under} pixels`);
  }
});

// A smooth ball alone, which nothing shades: whatever shadows darken on it is a fault. Near where its lit side ends
// the sun grazes its faces, and each could shade itself in stripes.
const rollingScene = (t, shadows, sun) => {
  const root = workspace(t);
  writeFileSync(join(root, 'main.rg'), `
const ball = sphere(40m, 24).smooth().paint("#b0b0b0")
video Rolling { sequence [sceneShot(scene3d([object3d("ball", ball, point3(0m, 0m, 0m))], perspective(point3(40m, 30m, 60m), point3(0m, 4m, 0m), 50deg), background = "#05060a")
  .lit(point3(${sun}), sunStrength = 3, skyStrength = 0.2)${shadows ? '.withShadows()' : ''}.graded(1, "none"), 1s)] }
export Rolling to "rolling.mp4" at 30fps
`);
  return at(timeline(root, 'Rolling'), 0);
};
const rollingSuns = ['-1m, 0.7m, 0.6m', '1m, 0.5m, 0.2m', '0.3m, 0.45m, -1m'];

test('the sun leaves no stripes where it grazes a smooth ball', t => {
  for (const sun of rollingSuns) {
    const marks = darkened(softwarePixels(rollingScene(t, false, sun), 320), softwarePixels(rollingScene(t, true, sun), 320), 320);
    assert.equal(marks.size, 0, `a sun at ${sun}: ${marks.size} pixels darkened with nothing to shadow them, at ${somePlaces(marks)}`);
  }
});

test('WebGL leaves no stripes where the sun grazes a smooth ball either', { skip: !process.env.RIFFGLASS_CHROME }, async t => {
  const offline = await openOfflineWebGL(320, 320, process.env.RIFFGLASS_CHROME);
  t.after(() => offline.close());
  const frames = (await offline.render(rollingSuns.flatMap(sun => [rollingScene(t, false, sun), rollingScene(t, true, sun)]))).map(bytes => pngPixels(Buffer.from(bytes)));
  for (const [index, sun] of rollingSuns.entries()) {
    const marks = darkened(frames[index * 2], frames[index * 2 + 1], 320);
    assert.equal(marks.size, 0, `a sun at ${sun}: ${marks.size} pixels darkened with nothing to shadow them, at ${somePlaces(marks)}`);
  }
});

test('WebGL leaves no dark marks where walls and floor meet either, unless they pass through each other', { skip: !process.env.RIFFGLASS_CHROME }, async t => {
  const offline = await openOfflineWebGL(320, 320, process.env.RIFFGLASS_CHROME);
  t.after(() => offline.close());
  for (const [index, [name, light]] of cornerLights.slice(0, 4).entries()) {
    // The sheets are tried under the first spot and lamp only, as in the software test.
    const scenes = [cornerScene(t, light(0), '', true), cornerScene(t, light(1), '', true), cornerScene(t, light(0)), cornerScene(t, light(1)),
      ...(index < 2 ? cornerSheets : []).flatMap(([, place]) => [cornerScene(t, light(0), place, true), cornerScene(t, light(1), place, true)])];
    const [open, shut, crossOpen, crossShut, ...sheets] = (await offline.render(scenes)).map(bytes => pngPixels(Buffer.from(bytes)));
    const marks = darkened(open, shut, 320);
    const crossing = darkened(crossOpen, crossShut, 320);
    assert.equal(marks.size, 0, `${name}: ${marks.size} pixels darkened with nothing to shadow them, at ${somePlaces(marks)}`);
    // Where boxes pass through each other, a pixel on the join is shaded once for each box, at a point that can
    // lie inside the other box, in its shadow. That is a known fault; this only keeps it from growing.
    assert.ok(crossing.size < 320 * 320 * 0.003, `${name}: ${crossing.size} pixels darkened where boxes pass through each other`);
    for (const [sheet, [which, , least]] of (index < 2 ? cornerSheets : []).entries()) {
      const under = [...darkened(sheets[sheet * 2], sheets[sheet * 2 + 1], 320)].filter(pixel => !marks.has(pixel)).length;
      assert.ok(under > least, `${name}: the ${which} sheet darkens ${under} pixels`);
    }
  }
});

test('WebGL keeps the sun\'s dark marks where walls and floor meet few, and a thin sheet still casts its shadow', { skip: !process.env.RIFFGLASS_CHROME }, async t => {
  const offline = await openOfflineWebGL(320, 320, process.env.RIFFGLASS_CHROME);
  t.after(() => offline.close());
  for (const [index, sun] of ['2m, 3m, 1m', '1m, 0.3m, 1m', '2m, 1m, 0.3m', '0.2m, 3m, 1m', '1m, 0.1m, 0.4m'].entries()) {
    const scene = (shadows, sheet, fitted) => cornerScene(t, shadows ? '.withShadows()' : '', sheet, fitted, `point3(${sun}), sunStrength = 1`);
    const scenes = [scene(false, '', true), scene(true, '', true), scene(false, ''), scene(true, ''),
      ...(index ? [] : cornerSheets).flatMap(([, place]) => [scene(false, place, true), scene(true, place, true)])];
    const [open, shut, crossOpen, crossShut, ...sheets] = (await offline.render(scenes)).map(bytes => pngPixels(Buffer.from(bytes)));
    const marks = darkened(open, shut, 320);
    const crossing = darkened(crossOpen, crossShut, 320);
    // WebGL does not yet allow for the join between two faces in the sun's shadows, as the film renderer does and
    // as it does itself for spots and lamps: that cost more frame time than it was worth. These are known faults,
    // measured at up to 162 and 273 pixels here and 215 on a macOS host (333 before the covered point was used). The
    // count differs between graphics cards, so the limits are loose and only keep the faults from growing back.
    assert.ok(marks.size < 320 * 320 * 0.003, `a sun at ${sun}: ${marks.size} pixels darkened with nothing to shadow them, at ${somePlaces(marks)}`);
    assert.ok(crossing.size < 320 * 320 * 0.004, `a sun at ${sun}: ${crossing.size} pixels darkened where boxes pass through each other`);
    for (const [sheet, [which, , least]] of (index ? [] : cornerSheets).entries()) {
      const under = darkened(sheets[sheet * 2], sheets[sheet * 2 + 1], 320).size;
      assert.ok(under > least, `a sun at ${sun}: the ${which} sheet darkens ${under} pixels`);
    }
  }
});

test('WebGPU sunlight keeps a close shadow without striping a sphere at grazing incidence',
  { skip: !process.env.RIFFGLASS_CHROME || !process.env.RIFFGLASS_WEBGPU_TEST }, async t => {
    const offline = await openOfflineWebGL(320, 320, process.env.RIFFGLASS_CHROME, { renderer: 'webgpu' });
    t.after(() => offline.close());
    const fixtures = rollingSuns.flatMap(sun => [rollingScene(t, false, sun), rollingScene(t, true, sun)]);
    const sun = 'point3(2m, 3m, 1m), sunStrength = 1';
    for (const [, place] of cornerSheets) {
      for (const effect of ['', '.withShadows()']) fixtures.push(cornerScene(t, effect, place, true, sun));
    }
    const frames = (await offline.render(fixtures)).map(bytes => pngPixels(Buffer.from(bytes)));
    const count = i => darkened(frames[i * 2], frames[i * 2 + 1], 320).size;
    for (const [i, direction] of rollingSuns.entries()) assert.equal(count(i), 0, direction);
    for (const [i, [label, , least]] of cornerSheets.entries()) assert.ok(count(rollingSuns.length + i) > least, label);
  });

test('a faceted metal drum under a lamp has no bright lines along its facet edges', t => {
  const root = workspace(t);
  writeFileSync(join(root, 'main.rg'), `
const drum = cylinder(0.5m, 1.4m).paint("#3c7ab0").material(1, 0.4)
const view = perspective(point3(2.5m, 1.6m, 3m), point3(0m, 0.6m, 0m), 30deg)
video Drum { sequence [sceneShot(scene3d([object3d("drum", drum, point3(0m, 0.7m, 0m))], view, background = "#000000")
  .lit(point3(-1m, 3m, 2m), sunStrength = 0.1, skyStrength = 0.2)
  .withSpot(point3(-3m, 4m, 3m), point3(0m, 0.5m, 0m), "#ffffff", 50, 14m, 26deg, 0.3).graded(1, "none"), 1s)] }
export Drum to "drum.mp4" at 30fps
`);
  const pixels = softwarePixels(at(timeline(root, 'Drum'), 0), 240);
  // A facet's shade changes in steps across the drum; a line one pixel wide and brighter than both sides is a fault.
  let [drawn, lines] = [0, 0];
  for (let y = 60; y < 180; y++) {
    for (let x = 1; x < 239; x++) {
      const [before, here, after] = [x - 1, x, x + 1].map(column => pixels(column, y)[2]);
      if (here > 0) drawn++;
      if (before > 0 && after > 0 && here > Math.max(before, after) + 10) lines++;
    }
  }
  assert.ok(drawn > 2000, `${drawn} drum pixels`);
  assert.equal(lines, 0);
});

test('draws lamps, spots and bloom in WebGL close to the software frame', { skip: !process.env.RIFFGLASS_CHROME }, async t => {
  const offline = await openOfflineWebGL(160, 160, process.env.RIFFGLASS_CHROME);
  t.after(() => offline.close());
  const scenes = [
    lookScene(t, { look: '.withLamp(point3(-2m, 1m, 2m), "#ffb060", 2, 5m).withSpot(point3(2m, 3m, 2m), point3(1.8m, 0m, 0.5m), "#80a0ff", 8, 9m, 25deg, 0.5)', rough: 0.4 }),
    lookScene(t, { look: '.withBloom(1, 0.2)' }),
    lookScene(t, { look: '.withLamp(point3(-2m, 1m, 2m), "#ffffff", 3, 5m).withShadows().withBloom(0.8, 0.5).graded(1.2, "aces")', emit: '#ff8020', metal: 0, rough: 0.5 }),    lookScene(t, { look: shadowSpot(1), metal: 0, rough: 1 }),
    lookScene(t, { look: `.withShadows()${shadowSpot(0.7)}`, rough: 0.4, view: 'perspective(point3(3m, 4m, 6m), point3(0m, 0m, 0m), 45deg)' }),
  ];
  const frames = await offline.render(scenes);
  for (const [index, bytes] of frames.entries()) {
    const gpu = pngPixels(Buffer.from(bytes));
    const soft = softwarePixels(scenes[index]);
    let [worst, far] = [0, 0];
    for (let y = 0; y < 160; y++) {
      for (let x = 0; x < 160; x++) {
        const difference = Math.max(...gpu(x, y).map((value, channel) => Math.abs(value - soft(x, y)[channel])));
        if (difference > 3) far++;
        worst = Math.max(worst, difference);
      }
    }
    assert.ok(far / (160 * 160) < 0.04, `Frame ${index}: ${far} pixels differ by more than 3 code values (worst ${worst}).`);
  }
});

test('a running 3D game redraws only when something in view changes', { skip: !process.env.RIFFGLASS_CHROME, timeout: 60_000 }, async t => {
  const root = workspace(t);
  const project = loadProject(root);
  const game = build(project, project.target('DockingBay'));
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    window.clears = 0;
    const clear = WebGL2RenderingContext.prototype.clear;
    WebGL2RenderingContext.prototype.clear = function (...args) { window.clears++; return clear.apply(this, args); };
  });
  await page.goto(pathToFileURL(join(root, game.output)).href);
  await page.waitForSelector('canvas[data-renderer="webgl2"]');
  await page.getByRole('button', { name: 'Start' }).click();
  const tick = () => page.evaluate(() => Number(document.querySelector('#ticks').textContent.replace('Tick ', '')));
  const after = async ticks => {
    const from = await tick();
    await page.waitForFunction(until => Number(document.querySelector('#ticks').textContent.replace('Tick ', '')) >= until, from + ticks);
  };
  await after(3);
  const idle = await page.evaluate(() => window.clears);
  await after(30);
  assert.equal(await page.evaluate(() => window.clears), idle, 'thirty ticks with nothing moving draw nothing');
  const still = await page.locator('canvas').screenshot();
  await page.getByRole('button', { name: 'Right', exact: true }).click();
  await page.waitForFunction(count => window.clears > count, idle);
  await after(40);
  const moved = await page.evaluate(() => window.clears);
  await after(30);
  assert.equal(await page.evaluate(() => window.clears), moved, 'and it settles again after the move');
  assert.notDeepEqual(await page.locator('canvas').screenshot(), still, 'the move is shown');
  assert.deepEqual(errors, []);
});

test('a running 3D game draws the shadows of a lamp that shines all round, moves them with the player, and lightens them behind a see-through part', { skip: !process.env.RIFFGLASS_CHROME, timeout: 150_000 }, async t => {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => browser.close());
  const errors = [];
  const plain = 'return scene3d(nodes, bayView, background = "#171121")';
  // The same game twice, the lamp casting and not; each is started, read, moved and read again.
  const play = async (shadows, glass = false) => {
    const root = workspace(t);
    const source = readFileSync(join(root, 'main.rg'), 'utf8');
    assert.ok(source.includes(plain));
    const wall = 'object3d("barricade", barricade,';
    assert.ok(source.includes(wall));
    writeFileSync(join(root, 'main.rg'), source.replace(wall, glass ? 'object3d("barricade", barricade.opacity(0.5),' : wall).replace(plain, `${plain}.lit(point3(0m, 3m, 4m), sunStrength = 0, skyStrength = 0.15)
      .withLamp(point3(-3m, 1.2m, 0.5m), "#ffffff", 30, 14m${shadows ? ', 1' : ''})`));
    const project = loadProject(root);
    const game = build(project, project.target('DockingBay'));
    const page = await browser.newPage();
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await page.goto(pathToFileURL(join(root, game.output)).href);
    await page.waitForSelector('canvas[data-renderer="webgl2"]');
    await page.getByRole('button', { name: 'Start' }).click();
    const after = async ticks => {
      const tick = () => Number(document.querySelector('#ticks').textContent.replace('Tick ', ''));
      const from = await page.evaluate(tick);
      await page.waitForFunction(until => Number(document.querySelector('#ticks').textContent.replace('Tick ', '')) >= until, from + ticks);
    };
    const shot = async () => {
      // A clip of the page, not an element screenshot: that one waits for the canvas to hold still, which a slow host can miss.
      const png = await page.screenshot({ clip: await page.locator('canvas').boundingBox() });
      if (process.env.RIFFGLASS_KEEP) writeFileSync(`${process.env.RIFFGLASS_KEEP}-${shadows ? 'cast' : 'open'}-${shots++}.png`, png);
      return pngPixels(png);
    };
    await after(5);
    const still = await shot();
    await page.getByRole('button', { name: 'Right', exact: true }).click();
    await after(40);
    const moved = await shot();
    const size = await page.locator('canvas').evaluate(canvas => [canvas.clientWidth, canvas.clientHeight]);
    await page.close();
    return { still, moved, size };
  };
  let shots = 0;
  const [open, cast] = [await play(false), await play(true)];
  assert.deepEqual(cast.size, open.size);
  const [width, height] = open.size;
  // Shadow only takes light away: pixels the casting lamp leaves darker, and none it leaves brighter.
  const compare = (without, shadowed) => {
    const dark = new Set();
    let bright = 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const [a, b] = [without(x, y), shadowed(x, y)];
      const change = Math.max(...[0, 1, 2].map(channel => a[channel] - b[channel]));
      const gain = Math.max(...[0, 1, 2].map(channel => b[channel] - a[channel]));
      if (change > 12) dark.add(y * width + x);
      if (gain > 12) bright++;
    }
    return { dark, bright };
  };
  const [before, afterMove] = [compare(open.still, cast.still), compare(open.moved, cast.moved)];
  for (const [name, { dark, bright }] of [['at the start', before], ['after the move', afterMove]]) {
    assert.ok(dark.size > width * height * 0.002, `${name}: ${dark.size} of ${width * height} pixels are in the lamp's shadow`);
    assert.ok(bright < width * height * 0.001, `${name}: ${bright} pixels are brighter with the lamp casting`);
  }
  const shifted = [...afterMove.dark].filter(pixel => !before.dark.has(pixel)).length;
  assert.ok(shifted > 20, `the shadow moved with the player: ${shifted} newly shadowed pixels`);
  // With the barricade see-through at 0.5, floor it shaded fully keeps about half the lamp's light. Counted where the
  // barricade itself is not in the way of the camera: there the picture without shadows is the same solid or not.
  const [glassOpen, glassCast] = [await play(false, true), await play(true, true)];
  let [full, half] = [0, 0];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const [lit, solid, clear, veiled] = [open.still, cast.still, glassOpen.still, glassCast.still].map(pixels => pixels(x, y));
    if (lit[0] - solid[0] <= 10 || Math.max(...[0, 1, 2].map(channel => Math.abs(lit[channel] - clear[channel]))) > 2) continue;
    const kept = (light(veiled[0]) - light(solid[0])) / (light(lit[0]) - light(solid[0]));
    if (kept < 0.15) full++;
    else if (kept > 0.3 && kept < 0.7) half++;
  }
  assert.ok(half > 200, `${half} pixels keep about half the light behind the see-through barricade (${full} stay fully shaded)`);
  if (process.env.RIFFGLASS_KEEP) console.log('LAMPGAME', half, full, width, height, before.dark.size, before.bright, afterMove.dark.size, afterMove.bright, shifted);
  assert.deepEqual(errors, []);
});

test('shows a lighter mesh beyond each authored distance, by the camera the picture is drawn from', t => {
  const root = workspace(t);
  const scene = (view, node = 'ball') => `scene3d([${node}], ${view}, background = "#000000")`;
  writeFileSync(join(root, 'main.rg'), `
const Ball = sphere(1m, sides = 48).paint("#ffffff")
const Mid = Ball.simplify(0.01, 0.01m)
const Low = Ball.simplify(0.01, 0.05m)
const ball = object3d("ball", Ball, point3(0m, 0m, 0m)).withDetail(20m, Mid).withDetail(60m, Low)
const plain = object3d("ball", Ball, point3(0m, 0m, 0m))
const big = object3d("ball", Ball, point3(0m, 0m, 0m), scale = 2).withDetail(20m, Mid).withDetail(60m, Low)
const near = perspective(point3(0m, 0m, 19.99m), point3(0m, 0m, 0m), 12deg)
const edge = perspective(point3(0m, 0m, 20m), point3(0m, 0m, 0m), 12deg)
const far = perspective(point3(0m, 0m, 60m), point3(0m, 0m, 0m), 12deg)
const flat = orthographic(point3(0m, 0m, 90m), point3(0m, 0m, 0m), 4m)
video Detail {
  sequence [
    sceneShot(${scene('near')}, 1s),
    sceneShot(${scene('edge')}, 1s),
    sceneShot(${scene('far')}, 1s),
    sceneShot(${scene('flat')}, 1s),
    sceneShot(${scene('near')}, 1s).withView(far),
    sceneShot(${scene('near')}, 1s).withViews([viewKey(0s, near), viewKey(1s, far, "linear")]),
    sceneShot(${scene('edge', 'big')}, 1s),
    sceneShot(${scene('edge', 'plain')}, 1s)
  ]
}
export Detail to "detail.mp4" at 30fps
export Ball to "ball.glb"
export Mid to "mid.glb"
export Low to "low.glb"
`);
  const project = loadProject(root);
  const value = name => project.plan(project.target(name)).value;
  const edit = core.timeline(value('Detail'));
  const [full, mid, low] = ['Ball', 'Mid', 'Low'].map(value);
  const faces = mesh => mesh.reduce((sum, part) => sum + part.polygons.length, 0);
  assert.ok(faces(low) < faces(mid) && faces(mid) < faces(full) / 2, `${faces(full)} ${faces(mid)} ${faces(low)}`);
  const shown = time => faces(at(edit, time).objects[0].mesh);
  assert.equal(shown(0.5), faces(full), 'closer than the first distance');
  assert.equal(shown(1.5), faces(mid), 'at the first distance');
  assert.equal(shown(2.5), faces(low), 'at the second distance');
  assert.equal(shown(3.5), faces(full), 'an orthographic view keeps the full mesh');
  assert.equal(shown(4.5), faces(low), 'a replaced view decides, not the scene’s own');
  // A moving view crosses 20 m a moment after its start and 60 m at its end.
  assert.deepEqual([5, 5.5, 5.999].map(shown), [faces(full), faces(mid), faces(mid)]);
  assert.equal(shown(6.5), faces(full), 'an object at twice the size counts as half as far');
  // At its distance the lighter mesh draws nearly the same picture as the full one.
  const picture = time => {
    const surface = graphics.raster(320, 320);
    graphics.draw(surface, at(edit, time));
    return surface.pixels;
  };
  const [light, whole] = [picture(1.5), picture(7.5)];
  let [total, lit, changed] = [0, 0, 0];
  for (let index = 0; index < whole.length; index += 4) {
    const difference = Math.abs(light[index] - whole[index]);
    total += difference;
    if (whole[index]) lit++;
    if (difference > 16) changed++;
  }
  assert.ok(lit > 2000, `the ball covers ${lit} pixels`);
  assert.ok(total / lit < 8 && changed < lit * 0.05, `mean difference ${total / lit} over the ball, ${changed} of ${lit} pixels changed`);

  const refused = (node, message) => assert.throws(() => {
    writeFileSync(join(root, 'main.rg'), `const Ball = sphere(1m)\nconst node = ${node}\nconst view = perspective(point3(0m, 0m, 9m), point3(0m, 0m, 0m), 30deg)\nvideo Detail { sequence [sceneShot(scene3d([node], view), 1s)] }\nexport Detail to "detail.mp4" at 30fps\n`);
    timeline(root, 'Detail');
  }, { code: 'RG308', message });
  refused('object3d("a", Ball, point3(0m, 0m, 0m)).withDetail(20m, Ball).withDetail(20m, Ball)', /further away/);
  refused('object3d("a", Ball, point3(0m, 0m, 0m)).withDetail(0m, Ball)', /above 0m/);
  refused('group3d("a", at = point3(0m, 0m, 0m)).withDetail(5m, Ball)', /needs an object with a mesh/);
  refused('object3d("a", Ball, point3(0m, 0m, 0m)).withDetail(1m, Ball).withDetail(2m, Ball).withDetail(3m, Ball).withDetail(4m, Ball).withDetail(5m, Ball)', /up to 4/);
});

test('a 3D game draws the lighter mesh and its take records the full one', t => {
  const root = workspace(t);
  const source = readFileSync(join(root, 'main.rg'), 'utf8');
  const cargo = 'object3d("cargo", moduleMesh, point3(state.x, 0.02m, state.z)).withRig(ModuleRig)';
  assert.ok(source.includes(cargo));
  const flat = 'const bayView = orthographic(point3(9m, 10m, 12m), point3(0m, 0m, 0m), height = 11.6m)';
  assert.ok(source.includes(flat));
  // Levels of detail apply to perspective views only.
  writeFileSync(join(root, 'main.rg'), `${source.replace(flat, 'const bayView = perspective(point3(9m, 10m, 12m), point3(0m, 0m, 0m), fov = 50deg)').replace(cargo, `${cargo},\n        object3d("moon", Moon, point3(0m, 30m, -400m)).withDetail(50m, Moon.simplify(0.01, 0.2m))`)}\nconst Moon = sphere(4m, sides = 32)\n`);
  const project = loadProject(root);
  const recorded = capture(project, 'DockingBay', 'takes/moon.take', undefined, 'solve.json');
  const take = JSON.parse(readFileSync(join(root, recorded.output)));
  const indices = new Set(take.samples.map(([, , objects]) => objects.find(([id]) => id === 'moon')[1]));
  assert.equal(indices.size, 1);
  const faces = mesh => mesh.reduce((sum, part) => sum + part.polygons.length, 0);
  // A 32-sided sphere has 32 × 16 faces; the take holds that one, not the simplified copy the game showed.
  assert.equal(faces(take.scene.assets[[...indices][0]]), 32 * 16);
  const { value, evaluator } = project.game('DockingBay');
  const game = core.makeAuthoredGame(value, evaluator);
  const moon = game.snapshot().scene.objects.find(object => object.id === 'moon');
  assert.ok(faces(moon.mesh) < 32 * 16 / 2, `the game draws ${faces(moon.mesh)} faces`);
  assert.equal(faces(moon.full), 32 * 16);
});

test('an object with keyed shapes shows its mesh at the amounts of the scene time, through a trim and a retime', t => {
  const root = workspace(t);
  const write = node => writeFileSync(join(root, 'main.rg'), `
const Head = sphere(1m).withShape("tall", sphere(1m).scale(1, 2, 1)).withShape("wide", sphere(1m).scale(3, 1, 1))
const node = ${node}
const view = perspective(point3(0m, 0m, 9m), point3(0m, 0m, 0m), 30deg)
const shot = sceneShot(scene3d([node], view), 4s)
video Shapes { sequence [shot, shot.trim(1s, 3s).retime(2)] }
export Shapes to "shapes.mp4" at 30fps
`);
  write('object3d("head", Head, point3(0m, 0m, 0m)).shaping("tall", [shapeKey(1s, 0), shapeKey(3s, 1)]).shaping("wide", [shapeKey(0s, 1), shapeKey(4s, 0)], "smooth")');
  const edit = timeline(root, 'Shapes');
  // A unit sphere stretched by a shape reaches 1 + amount in y (tall) and 1 + 2 × amount in x (wide).
  const reach = seconds => {
    const { mesh } = at(edit, seconds).objects[0];
    const points = mesh.flatMap(part => part.polygons.flatMap(polygon => polygon.map(point => point.map((value, axis) => value + part.center[axis]))));
    return [0, 1].map(axis => Math.max(...points.map(point => point[axis])));
  };
  const smooth = phase => phase * phase * (3 - 2 * phase);
  const expected = seconds => [1 + 2 * (1 - smooth(seconds / 4)), 1 + Math.min(1, Math.max(0, (seconds - 1) / 2))];
  const close = (seen, wanted, label) => seen.forEach((value, axis) => assert.ok(Math.abs(value - wanted[axis]) < 1e-9, `${label}: ${seen} against ${wanted}`));
  for (const seconds of [0, 0.5, 1, 2, 2.5, 3.5]) close(reach(seconds), expected(seconds), `at ${seconds}s`);
  // The second clip shows scene seconds 1 to 3 at twice the speed.
  for (const [film, scene] of [[4.25, 1.5], [4.5, 2], [4.75, 2.5]]) close(reach(film), expected(scene), `film ${film}s`);
  assert.equal(at(edit, 2).objects[0].mesh, at(edit, 4.5).objects[0].mesh, 'Equal amounts share one mesh.');
  assert.equal(at(edit, 2).objects[0].full, undefined);

  const refused = (node, code, message) => assert.throws(() => { write(node); timeline(root, 'Shapes'); }, { code, message });
  refused('object3d("head", Head, point3(0m, 0m, 0m)).shaping("round", [shapeKey(0s, 1)])', 'RG430', /no shape named round/);
  refused('object3d("head", Head, point3(0m, 0m, 0m)).shaping("tall", [shapeKey(1s, 1), shapeKey(1s, 0)])', 'RG308', /in order of time/);
  refused('object3d("head", Head, point3(0m, 0m, 0m)).shaping("tall", [shapeKey(0s, 1)]).shaping("tall", [shapeKey(0s, 0)])', 'RG308', /already keys/);
  refused('object3d("head", Head, point3(0m, 0m, 0m)).shaping("tall", [shapeKey(0s, 2.5)])', 'RG302', /from -1 to 2/);
  refused('object3d("head", Head, point3(0m, 0m, 0m)).shaping("tall", [shapeKey(0s, 1)]).withDetail(5m, Head)', 'RG308', /levels of detail/);
});

test('a 3D game shows keyed shapes on game time, and its take holds the rest mesh once with the amounts of each tick', t => {
  const root = workspace(t);
  const source = readFileSync(join(root, 'main.rg'), 'utf8');
  const cargo = 'object3d("cargo", moduleMesh, point3(state.x, 0.02m, state.z)).withRig(ModuleRig)';
  assert.ok(source.includes(cargo));
  writeFileSync(join(root, 'main.rg'), `${source.replace(cargo, `${cargo},\n        object3d("buoy", Buoy, point3(-3m, 0m, -3m)).shaping("tall", [shapeKey(0s, 0), shapeKey(1s, 1)])`)}\nconst Buoy = sphere(0.5m).withShape("tall", sphere(0.5m).scale(1, 3, 1))\n`);
  const project = loadProject(root);
  const built = build(project, project.target('DockingBay'));
  assert.match(readFileSync(join(root, built.output), 'utf8'), /startAuthoredPlayer/);
  const other = workspace(t);
  const plain = statSync(join(other, capture(loadProject(other), 'DockingBay', 'takes/final.take', undefined, 'solve.json').output)).size;
  const recorded = capture(project, 'DockingBay', 'takes/final.take', undefined, 'solve.json');
  assert.equal(capture(project, 'DockingBay', 'takes/again.take', undefined, 'solve.json').content, recorded.content);
  const text = readFileSync(join(root, recorded.output), 'utf8');
  const take = JSON.parse(text);
  assert.equal(take.tickRate, 12);
  const rows = take.samples.map(([, , objects]) => objects.find(([id]) => id === 'buoy'));
  assert.equal(new Set(rows.map(row => row[1])).size, 1, 'One stored mesh serves every tick.');
  for (const [tick, row] of rows.entries()) assert.deepEqual(row[7], [['tall', Math.min(1, (take.startTick + tick) / 12)]]);
  // 24 ticks of a moving shape cost one rest mesh with its shape.
  assert.ok(text.length - plain < 500_000, `The buoy added ${text.length - plain} bytes.`);
  t.diagnostic(`The buoy added ${text.length - plain} bytes to a ${plain}-byte take.`);

  // A film cut from the take opens at tick 5, and each film time shows the tick it falls in.
  // The half-metre ball reaches 0.5m × (1 + 2 × amount) in y.
  const edit = timeline(root, 'DockReview');
  for (const [seconds, tick] of [[0, 5], [0.25, 8], [0.5, 11], [1, 17]]) {
    const { mesh } = at(edit, seconds).objects.find(object => object.id === 'buoy');
    assert.equal(mesh[0].shapes, undefined);
    const top = Math.max(...mesh.flatMap(part => part.polygons.flatMap(polygon => polygon.map(point => point[1] + part.center[1]))));
    const wanted = 0.5 * (1 + 2 * Math.min(1, tick / 12));
    assert.ok(Math.abs(top - wanted) < 1e-9, `At ${seconds}s the top is at ${top}m against ${wanted}m.`);
  }

  const spoiled = structuredClone(take);
  spoiled.samples[0][2].find(([id]) => id === 'buoy')[7] = [['wide', 1]];
  validateTake(take, 'takes/final.take');
  assert.throws(() => validateTake(spoiled, 'takes/damaged.take'), { code: 'RG305', message: /invalid captured shape amounts/ });
});

test('playing() shows a shape clip of the mesh from its start time and holds its ends', t => {
  const root = workspace(t);
  const write = node => writeFileSync(join(root, 'main.rg'), `
const Head = sphere(1m).withShape("tall", sphere(1m).scale(1, 2, 1)).withShapeClip("grow", "tall", [shapeKey(0s, 0), shapeKey(2s, 1)])
const node = ${node}
const view = perspective(point3(0m, 0m, 9m), point3(0m, 0m, 0m), 30deg)
video Shapes { sequence [sceneShot(scene3d([node], view), 4s)] }
export Shapes to "shapes.mp4" at 30fps
`);
  write('object3d("head", Head, point3(0m, 0m, 0m)).playing("grow", from = 1s)');
  const edit = timeline(root, 'Shapes');
  for (const [seconds, amount] of [[0, 0], [1, 0], [1.5, 0.25], [2, 0.5], [3, 1], [3.9, 1]]) {
    const { mesh } = at(edit, seconds).objects[0];
    const top = Math.max(...mesh.flatMap(part => part.polygons.flatMap(polygon => polygon.map(point => point[1] + part.center[1]))));
    assert.ok(Math.abs(top - (1 + amount)) < 1e-9, `At ${seconds}s the top is at ${top}m against ${1 + amount}m.`);
    assert.equal(mesh[0].shapeClips, undefined);
  }
  const refused = (node, code, message) => assert.throws(() => { write(node); timeline(root, 'Shapes'); }, { code, message });
  refused('object3d("head", Head, point3(0m, 0m, 0m)).playing("shrink")', 'RG308', /skinned\(\) or has a clip from withShapeClip/);
  refused('object3d("head", Head, point3(0m, 0m, 0m)).playing("grow").withDetail(5m, Head)', 'RG308', /levels of detail/);
  refused('object3d("head", Head, point3(0m, 0m, 0m)).shaping("tall", [shapeKey(0s, 1)]).playing("grow")', 'RG308', /already keys/);
});

test('more than 500 unique poses use one multipart rig, retaining loop boundaries, clip changes and exact origins', t => {
  const root = workspace(t);
  const source = `
const bones = skeleton([joint("pivot", point3(0m, 0m, 0m))])
const arc = jointMotion(5s, [jointKey(0s, "pivot"), jointKey(5s, "pivot", roll = 85deg)], loop = true)
const tip = jointMotion(1s, [jointKey(0s, "pivot"), jointKey(1s, "pivot", pitch = 70deg)], loop = false)
const arm = merge([box(0.2m, 1m, 0.2m).at(0m, 0.5m, 0m), box(0.3m, 0.2m, 0.3m).at(0m, 1m, 0m)])
    .skinned(bones).withClip("arc", arc).withClip("tip", tip)
const lens = perspective(point3(0m, 1m, 4m), point3(0m, 0m, 0m), 45deg)
record StageState(tick: Int)
system advance(state: StageState, input: WorldInput) -> StageState { return StageState(input.tick) }
fn draw(state: StageState) -> Scene3D {
    let body = object3d("arm", arm, point3(0m, 0m, 0m), roll = 13deg)
    if state.tick >= 603 { return scene3d([body.playing("tip", 5s)], lens) }
    return scene3d([body.playing("arc", 5ms)], lens)
}
game Motion { initial = StageState(0) step = advance draw = draw tickRate = 120 }
export Motion to "play.html"
input recording = takeFile("takes/action.take")
video Action { sequence [recording.window(0s, 6s).interpolated()] }
export Action to "action.mp4" at 60fps
`;
  writeFileSync(join(root, 'main.rg'), source);
  writeFileSync(join(root, 'action.json'), JSON.stringify({ commands: [{ keys: [], ticks: 720 }] }));
  const project = loadProject(root);
  const record = capture(project, 'Motion', 'takes/action.take', undefined, 'action.json');
  assert.equal(replay(project, 'Motion', record.replay).ticks, 720);
  const take = JSON.parse(readFileSync(join(root, record.output)));
  assert.equal(take.scene.assets.length, 1);
  assert.equal(take.scene.assets[0][1].skin, 0);
  const [first, second] = validateTake(take, 'take', undefined, { hydrate: true }).scene.assets[0];
  assert.equal(first.skin, second.skin);
  assert.equal(take.scene.assets[0][1].skin, 0);
  t.diagnostic(`${statSync(join(root, record.output)).size} bytes for 720 ticks with 1 shared skeleton`);
  const edit = timeline(root, 'Action');
  for (const [time, clip, seconds] of [[5.004, 'arc', 4.999], [5.005, 'arc', 0], [5.007, 'arc', 0.002],
    [5.024, 'arc', 0.019], [5.025, 'tip', 0.025], [0.004, 'arc', 0], [0.012, 'arc', 0.007]]) {
    const actor = at(edit, time).objects[0].actor;
    assert.equal(actor.clip.name, clip);
    assert.ok(Math.abs(actor.seconds - seconds) < 1e-10);
  }
  const { clips } = take.scene.assets[0][0].skin;
  for (const time of [-1, 0, 6]) {
    clips[0].keys[1].time = time;
    assert.throws(() => validateTake(take, 'take'), { code: 'RG305' });
  }
  clips[0].keys[1].time = 5;
  clips[1].name = clips[0].name;
  assert.throws(() => validateTake(take, 'take'), { code: 'RG305' });
  clips[1].name = 'tip';
  validateTake(take, 'take');
  take.scene.assets[0][0].skin = 0;
  assert.throws(() => validateTake(take, 'take'), { code: 'RG305' });
});

test('a take keeps the two actors on one bind mesh and samples joint and face channels through a loop and a fade', t => {
  const root = workspace(t);
  writeFileSync(join(root, 'main.rg'), performanceSource);
  writeFileSync(join(root, 'cast.json'), JSON.stringify({ commands: [{ keys: [], ticks: 24 }] }));
  const project = loadProject(root);
  const record = capture(project, 'Cast', 'takes/cast.take', undefined, 'cast.json');
  assert.equal(replay(project, 'Cast', record.replay).ticks, 24);
  const take = JSON.parse(readFileSync(join(root, record.output)));
  assert.equal(take.scene.assets.length, 1);
  assert.equal(take.scene.assets[0][0].shapes.length, 2);
  for (const [tick, [, , [left, right]]] of take.samples.entries()) {
    assert.equal(left[1], right[1]);
    assert.deepEqual(left[7], { clip: 'call', from: '0' });
    assert.deepEqual(right[7].shapes, [['wide', tick / 24]]);
    assert.deepEqual(right[7].blend, { clip: 'rest', from: '1', duration: '1/2' });
  }
  const [reference, smooth, held] = ['Reference', 'Animated', 'Held'].map(name => timeline(root, name));
  for (const index of [0, 1, 6, 11, 24, 25, 29, 30, 31, 33, 37, 45, 3]) {
    const time = core.tickTime(index, 24);
    for (const [edit, wanted] of [[smooth, time], [held, core.tickTime(index >> 1, 12)]]) {
      const source = reference.sample(wanted).objects;
      const actual = edit.sample(time).objects;
      for (const [i, item] of actual.entries()) {
        assert.equal(item.actor.seconds, source[i].actor.seconds);
        const points = parts => parts[0].polygons.flat().map(corner => corner.map((x, axis) => x + parts[0].center[axis]));
        const expected = points(source[i].mesh);
        for (const [j, point] of points(item.mesh).entries()) {
          const gap = Math.hypot(...point.map((x, k) => x - expected[j][k]));
          assert.ok(gap < 1e-10, `${item.id} sample ${index} missed by ${gap}m`);
        }
      }
    }
  }
  const [left, right] = take.samples[0][2];
  for (const bad of [null, [], [['other', 0]], [['wide', 9]], [['wide', 0], ['wide', 1]], [[]]]) {
    right[7].shapes = bad;
    assert.throws(() => validateTake(take, 'cast.take'), { code: 'RG305', message: /shape amounts/ });
  }
  right[7].shapes = [['wide', 0]];
  validateTake(take, 'cast.take');
  left[7].unexpected = true;
  assert.throws(() => validateTake(take, 'cast.take'), { code: 'RG305', message: /skeletal motion/ });
  const page = build(project, project.target('Cast'));
  assert.match(readFileSync(join(root, page.output), 'utf8'), /startAuthoredPlayer/);
});
