import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { compile } from '../src/compiler.mjs';
import { graphics } from '../src/artifacts.mjs';
import { capture } from '../src/jobs.mjs';
import { core, hash, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';
import { openOfflineBrowser } from '../src/offline-webgl.mjs';
import { decodeStill } from '../src/ingest.mjs';

const source = `
const at = point3(0m, 0m, 0m)
const block = box(1m, 1m, 1m)
const view = perspective(point3(0m, 0m, 6m), at)
const pointer = object3d("pointer", block, at)
    .motion([poseKey(0s, at), poseKey(1s, point3(2m, 0m, 0m))])
const child = object3d("child", block, point3(0m, 1.5m, 0m), parent = "pointer")
const shelf = object3d("shelf", block, point3(-1m, 0m, 0m))
const stage = scene3d([pointer, child, shelf], view, "#781243").lit(point3(0m, 0m, 1m))
    .withShadows().withShadowMaps(256)
const shot = sceneShot(stage, 1s)
`;
function edit(expression) {
  const { declarations } = compile('main.rg', () => source + `
video Test { sequence [${expression}] }
`);
  return core.timeline(core.createEvaluator([...declarations]).evaluate('main.rg#Test'));
}

test('a hidden parent still carries children, the camera, the aim and the focal plane', () => {
  const movie = edit('shot.withoutObjects(["pointer"]).travelingWith("pointer").aimedAt("child")' +
    '.withLens(0.03m).focusedOn("pointer"), shot.onlyObjects(["shelf", "child"]).withoutObjects(["shelf"]), shot');
  const time = core.decimal(0.5);
  const scene = movie.sample(time);
  assert.deepEqual(scene.objects.map(o => o.id), ['child', 'shelf']);
  assert.deepEqual(scene.objects[0].position, [1, 1.5, 0]);
  assert.deepEqual(scene.view.eye, [1, 0, 6]);
  assert.deepEqual(scene.view.target, [1, 1.5, 0]);
  assert.ok(Math.abs(scene.view.lens.focus - 36 / Math.hypot(6, 1.5)) < 1e-9);
  assert.deepEqual(movie.cameraAt(time), scene.view);
  assert.deepEqual(movie.sample(core.decimal(1.5)).objects.map(o => o.id), ['child']);
  assert.deepEqual(movie.sample(core.decimal(2.5)).objects.map(o => o.id), ['pointer', 'child', 'shelf']);
  assert.deepEqual(movie.sample(time, true).objects.map(o => o.id), ['child', 'shelf']);
});

test('selection catches unknown IDs, duplicate IDs and unsupported clips before rendering', () => {
  assert.throws(() => edit('shot.withoutObjects(["missing"])'), { code: 'RG305', message: /missing/ });
  assert.throws(() => edit('shot.onlyObjects(["child", "child"])'), { code: 'RG308', message: /distinct/ });
  assert.throws(() => edit('compose([shot]).onlyObjects(["child"])'), { code: 'RG305', message: /scene shot/ });
});

test('a transient marker can be excluded even when only present for one tick and still serve as a tracking point', t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-select-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), source + `
record State(t: Int)
system tick(s: State, input: WorldInput) -> State { return State(s.t + 1) }
fn draw(s: State) -> Scene3D {
    var nodes = [object3d("guide", block, point3(s.t * 0.1m, 0m, 0m))]
    if s.t == 1 { nodes = nodes.append(shelf) }
    return scene3d(nodes, view)
}
game Beacon { initial = State(0) step = tick draw = draw tickRate = 10 }
export Beacon to "play.html"
input run = takeFile("takes/play.take")
fn hideMarker(clip: Clip) -> Clip {
    var cut = clip
    if run.hasObject("shelf") { cut = cut.withoutObjects(["shelf"]).aimedAt("shelf") }
    if run.hasObject("missing") { cut = cut.withoutObjects(["missing"]) }
    return cut
}
video Cut {
    let original = run.window(0s, 300ms).interpolated()
    sequence [
        hideMarker(original),
        original.onlyObjects(["shelf"]),
        original
    ]
}
export Cut to "cut.mp4" at 30fps
`);
  writeFileSync(join(root, 'route.json'), JSON.stringify({ commands: [{ ticks: 3, keys: [] }] }));
  const info = capture(loadProject(root), 'Beacon', 'takes/play.take', undefined, 'route.json');
  const loaded = loadProject(root);
  const movie = core.timeline(loaded.plan(loaded.target('Cut')).value);
  const at = n => movie.sample(core.fraction(BigInt(n), 100n));
  assert.deepEqual(at(15).objects.map(o => o.id), ['guide']);
  assert.ok(Math.abs(at(15).objects[0].position[0] - 0.15) < 1e-10);
  assert.deepEqual(at(15).view.target, [-1, 0, 0]);
  assert.deepEqual(at(5).view.target, [0, 0, 0]);
  assert.deepEqual(at(35).objects, []);
  assert.deepEqual(at(45).objects.map(o => o.id), ['shelf']);
  assert.deepEqual(at(75).objects.map(o => o.id), ['guide', 'shelf']);
  assert.equal(hash(readFileSync(join(root, info.output))), info.content);
});

for (const backend of ['software', 'webgl', 'webgpu']) {
  const chrome = process.env.RIFFGLASS_CHROME;
  test(backend + ' can paint an empty selection between two shaded frames',
    { skip: backend !== 'software' && !chrome, timeout: 120000 }, async t => {
      const movie = edit('shot, shot.withoutObjects(["pointer", "child", "shelf"]), shot');
      const frames = [0, 1, 2].map(n => movie.sample(core.decimal(n)));
      let pictures;
      if (backend === 'software') {
        pictures = frames.map(frame => {
          const target = graphics.raster(96, 54);
          graphics.draw(target, frame);
          return target.pixels;
        });
      } else {
        const renderer = await openOfflineBrowser(96, 54, chrome, { renderer: backend }).catch(error => {
          if (backend !== 'webgpu' || process.env.RIFFGLASS_WEBGPU_TEST ||
              !error.notes?.some(note => note.includes('open a WebGPU adapter'))) throw error;
          t.skip('No WebGPU on this host.');
        });
        if (!renderer) return;
        t.after(() => renderer.close());
        pictures = (await renderer.render(frames)).map(buffer => decodeStill(buffer, 96).pixels);
      }
      assert.deepEqual(pictures[0], pictures[2]);
      assert.ok(!pictures[0].every((channel, i) => channel === pictures[1][i]));
      assert.ok(pictures[1].every((v, i) => v === [120, 18, 67, 255][i % 4]));
    });
}
