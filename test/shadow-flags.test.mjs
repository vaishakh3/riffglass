import assert from 'node:assert/strict';
import test from 'node:test';
import { graphics } from '../src/artifacts.mjs';
import { compile } from '../src/compiler.mjs';
import { decodeStill } from '../src/ingest.mjs';
import { openOfflineBrowser } from '../src/offline-webgl.mjs';
import { core } from '../src/project.mjs';

const w = 128, h = 72, chrome = process.env.RIFFGLASS_CHROME;
const sun = '.lit(point3(0m, 2m, 2m), skyStrength = 0).withShadows()';
const lamp = '.lit(point3(1m, 1m, 0m), sunStrength = 0, skyStrength = 0)' +
  '.withSpot(point3(0m, 6m, 6m), center, "#ffffff", 93, 20m, 41deg, shadows = 1)';
function fixture(lighting, pane = false, enabled = false) {
  const source = `
const center = point3(0m, 0m, 0m)
const view = orthographic(point3(0m, 0m, 8m), center, 6m)
const wall = object3d("wall", box(12m, 7m, 0.1m).paint("#ffffff"), center)
const panel = box(1.94m, 1.45m, 0.1m).paint("#ff00ff")${pane ? '.opacity(0.6)' : ''}
const pair = merge([panel.castsShadow(${enabled}).at(-1.25m, 0m, 0m), panel.castsShadow(false).castsShadow(true).at(1.25m, 0m, 0m)])
const world = scene3d([wall, object3d("screens", pair, point3(0m, 2m, 2m))], view)${lighting}
`;
  const { declarations } = compile('main.rg', () => source);
  return core.sampleScene(core.createEvaluator([...declarations]).evaluate('main.rg#world'), core.zero);
}
function draw(scene) {
  const surface = graphics.raster(w, h);
  graphics.draw(surface, scene);
  return surface.pixels;
}
function check(pixels, pane, both = false) {
  const at = (x, y, i = 1) => pixels[((36 - y * 12) * w + 64 + x * 12) * 4 + i];
  const left = at(-1.25, 0), right = at(1.25, 0);
  assert.ok(both ? Math.abs(left - right) <= 1 : left > right + 32, JSON.stringify({ left, right, both, pane }));
  if (pane) assert.ok(right > 60);
  else assert.ok(right < 4);
  for (const x of [-1.25, 1.25]) {
    assert.ok(at(x, 2, 0) > at(x, 2) + 32, 'panels stay visible');
  }
}

test('a mixed mesh keeps its color pass while the opaque shadow draw excludes disabled triangles', () => {
  const mesh = fixture(sun).objects[1].mesh;
  const data = graphics.stageGeometry(mesh, true);
  assert.equal(data.indices.length, 72);
  assert.equal(data.shadowSolid, 36);
  assert.equal(data.solid, 72);
  assert.equal(data.ranges.length, 1);
  const panes = graphics.stageGeometry(fixture(lamp, true).objects[1].mesh);
  assert.equal(panes.ranges.length, 2);
  assert.ok(panes.ranges[0].noShadow);
  assert.ok(!panes.ranges[1].noShadow);
});

test('software omits selected opaque and translucent casters from sunlight and spot maps', () => {
  for (const lighting of [sun, lamp]) for (const pane of [false, true]) {
    check(draw(fixture(lighting, pane)), pane);
    check(draw(fixture(lighting, pane, true)), pane, true);
  }
});

test('traced direct sun and lamp connections pass through the selected opaque panel', () => {
  for (const lighting of [sun, lamp]) for (const both of [false, true]) {
    const scene = fixture(lighting, false, both);
    const tracing = { samples: 2, seed: 2, bounces: 1, denoise: false, clamp: 0 };
    check(draw({ ...scene, tracing }), false, both);
  }
});

for (const renderer of ['webgl', 'webgpu']) test(renderer + ' respects mixed caster flags in all shadow passes',
  { skip: !chrome, timeout: 120000 }, async t => {
    const context = await openOfflineBrowser(w, h, chrome, { renderer, antialias: false }).catch(error => {
      if (renderer !== 'webgpu' || process.env.RIFFGLASS_WEBGPU_TEST || !error.notes?.some(note => note.includes('open a WebGPU adapter'))) throw error;
      t.skip('No WebGPU on this host.');
    });
    if (!context) return;
    t.after(() => context.close());
    const cases = [sun, lamp].flatMap(light => [false, true].flatMap(pane => [false, true].map(both => [light, pane, both])));
    const frames = await context.render(cases.map(args => fixture(...args)));
    for (const [i, [, pane, both]] of cases.entries()) check(decodeStill(frames[i], w).pixels, pane, both);
  });
