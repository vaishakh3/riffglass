import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pictureDifference } from '../benchmarks/picture-difference.mjs';
import { graphics } from '../src/artifacts.mjs';
import { compile } from '../src/compiler.mjs';
import { decodeStill } from '../src/ingest.mjs';
import { openOfflineBrowser } from '../src/offline-webgl.mjs';
import { build, capture, replay } from '../src/jobs.mjs';
import { core, loadProject, validateTake } from '../src/project.mjs';
import { stageForGlb } from '../src/scene-glb.mjs';
import { initializeProject } from '../src/templates.mjs';

const chrome = process.env.RIFFGLASS_CHROME;
const width = 128, height = 72;
const wall = `const zero = point3(0m, 0m, 0m)
const eye = perspective(point3(0.7m, 0m, 4m), zero, 47deg)
const wall = box(24m, 21m, 0.05m).paint("#c6b7ad")
const stage = scene3d([object3d("wall", wall, zero)], eye)
    .lit(point3(0m, 0m, 1m), skyStrength = 0, sunStrength = 0)
const world = stage`;
const warm = '.withPanel(point3(0.65m, 0.48m, 1.4m), zero, 1.5m, 0.8m, "#ffcc99", 2.3, 22deg)';
const blue = '.withPanel(point3(-2.5m, 0m, 0.4m), zero, 3.7m, 1m, "#428cee", 1.65, 63deg)';
function sample(material, lights) {
  const source = wall.replace('.paint("#c6b7ad")', '$&' + material) + lights;
  const { declarations } = compile('main.rg', () => source);
  const value = core.createEvaluator([...declarations]).evaluate('main.rg#world');
  return core.sampleScene(value, core.zero);
}

const gameSource = wall + warm + `
record State(n: Int)
system step(s: State, keys: WorldInput) -> State { return State(s.n + 1) }
fn draw(s: State) -> Scene3D { return world }
game Gallery { initial = State(0) step = step draw = draw tickRate = 12 }
export Gallery to "gallery.html"
input run = takeFile("takes/run.take")
video Playback {
    sequence [run.window(250ms, 1s).withPanelTrack([
        panelKey(0s, point3(1m, 0m, 0m), point3(1m, 0m, -1m), 0.5m, 2m, "#ff0000", 1),
        panelKey(750ms, point3(-1m, 0m, 0m), point3(-1m, 0m, -1m), 0.5m, 2m, "#0000ff", 3)
    ], space = "camera")]
}
export Playback to "playback.mp4" at 24fps
`;

test('a panel survives packaging, an immutable take, replay and relighting, and GLB names the omission', t => {
  const dir = mkdtempSync(join(tmpdir(), 'riffglass-panel-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  initializeProject(dir, 'stage');
  writeFileSync(join(dir, 'main.rg'), gameSource);
  writeFileSync(join(dir, 'moves.json'), '{"commands":[{"keys":[],"ticks":12}]}');
  const project = loadProject(dir);
  const game = build(project, project.target('Gallery'));
  const html = readFileSync(join(dir, game.output), 'utf8');
  assert.match(html, /function createPanels/);
  assert.doesNotMatch(html, /function createUnderwater/);
  const saved = capture(project, 'Gallery', 'takes/run.take', undefined, 'moves.json');
  assert.equal(replay(project, 'Gallery', saved.replay).ticks, 12);
  const loaded = loadProject(dir);
  const movie = core.timeline(loaded.plan(loaded.target('Playback')).value);
  const scene = movie.sample(core.zero);
  const data = JSON.parse(readFileSync(join(dir, saved.output)));
  assert.equal(scene.light.panels.length, 2);
  const halfway = movie.sample(core.decimal(0.375));
  assert.deepEqual(halfway.light.panels[1].radiance, [0.5, 0, 1.5]);
  assert.deepEqual(halfway.light.panels[1].at, halfway.view.eye);
  assert.deepEqual(movie.sample(core.zero).light, scene.light);
  assert.deepEqual(scene.light.panels.slice(0, 1), data.samples[0][3].panels);
  assert.ok(stageForGlb(scene, width, height).description.omitted.includes('rectangular lights'));
  for (const [name, value] of [['strength', -1], ['color', '#000'], ['at', [1, 2]], ['up', [0, 0, 0]],
    ['space', 'camera'], ['right', data.samples[0][3].panels[0].up]]) {
    const bad = structuredClone(data);
    bad.samples[0][3].panels[0][name] = value;
    assert.throws(() => validateTake(bad, 'changed.take'), { code: 'RG305', message: /light/ });
  }
  writeFileSync(join(dir, 'main.rg'), gameSource.replace(warm, '').split('input run')[0]);
  const plain = loadProject(dir);
  const page = build(plain, plain.target('Gallery'));
  assert.doesNotMatch(readFileSync(join(dir, page.output), 'utf8'), /function createPanels/);
});

for (const backend of ['webgl', 'webgpu']) {
  test(backend + ' integrates one-sided panels on paint, metal, clearcoat and the horizon',
    { skip: !chrome, timeout: 120000 }, async t => {
      const renderer = await openOfflineBrowser(width, height, chrome, { renderer: backend, antialias: false }).catch(error => {
        if (backend !== 'webgpu' || process.env.RIFFGLASS_WEBGPU_TEST ||
          !error.notes?.some(note => note.includes('open a WebGPU adapter'))) throw error;
        t.skip('No WebGPU on this host.');
      });
      if (!renderer) return;
      t.after(() => renderer.close());
      const scenes = [
        sample('', ''), sample('', warm), sample('.material(1, 0.21)', warm),
        sample('.material(0.15, 0.8).clearcoat(0.7, 0.32)', blue + warm), sample('', blue),
        sample('.material(1, 0.045)', warm + blue), sample('', warm + blue + warm + blue),
        // Turn a horizon-straddling rectangle through all four choices
        // of highest corner. Include a diagonal and an axis tie.
        ...[0, 45, 127, 214, 300].map(angle => sample('.material(0.54, 0.35)',
          blue.replace('63deg', angle + 'deg'))),
        sample('', warm), sample('', ''),
      ];
      const images = await renderer.render(scenes);
      assert.deepEqual(images[0], images.at(-1));
      assert.deepEqual(images[1], images.at(-2));
      for (const [i, bytes] of images.entries()) {
        const target = graphics.raster(width, height);
        graphics.draw(target, scenes[i]);
        if (i > 0 && i + 1 < images.length) assert.notDeepEqual(bytes, images[0]);
        const diff = pictureDifference(decodeStill(bytes, width).pixels, target.pixels);
        t.diagnostic(JSON.stringify({ i, ...diff }));
        assert.ok(diff.meanRGB < 0.35 && diff.p95MaxRGB <= 2, JSON.stringify(diff));
      }
    });
}
