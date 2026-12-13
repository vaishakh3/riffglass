import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openProject } from 'riffglass';
import { previewScene } from '../src/film-preview.mjs';
import { projectService } from '../src/mcp/project-service.mjs';
import { initializeProject } from '../src/templates.mjs';

const program = `
const camera = orthographic(point3(0m, 0m, 5m), point3(0m, 0m, 0m), height = 3m)
const cube = object3d("cube", box(1m, 1m, 1m).paint("#ffa858"), point3(0m, 0m, 0m))
const litStage = scene3d([cube], camera, "#122834")
    .lit(point3(0.7m, 3m, 1m), "#ffeedd", 2, "#ddddff", 0.5)
video Plates {
    let hero = sceneShot(litStage, 250ms).pathTraced(1, 0)
    sequence [hero.shot("opening"), sceneShot(litStage, 500ms).shot("close")]
}
export Plates to "plates.mp4" at 4fps
`;

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-preview-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  const main = join(root, 'main.rg');
  writeFileSync(main, program);
  return { root, main, service: projectService(root) };
}

test('the last film is reusable only while the bytes that built it still match', t => {
  const { root, main, service } = fixture(t);
  const date = new Date('2024-02-18T18:00:00Z');
  utimesSync(main, date, date);
  const { fingerprint } = service.inspect('Plates');
  const frame = () => service.frame('Plates', 0, 64, 64, fingerprint).meta.sha256;
  const first = frame();
  assert.equal(service.hierarchy('Plates', 0, fingerprint).nodes[0].id, 'cube');
  assert.equal(frame(), first);

  const temp = join(root, 'revision.rg');
  writeFileSync(temp, program.replace('#ffa858', '#00abec'));
  utimesSync(temp, date, date);
  renameSync(temp, main);
  assert.throws(frame, { code: 'RG426' });
  assert.throws(() => service.renderEstimate({ target: 'Plates', fingerprint }), { code: 'RG411' });
  const revised = service.inspect('Plates');
  assert.notEqual(service.frame('Plates', 0, 64, 64, revised.fingerprint).meta.sha256, first);

  const lock = join(root, 'riffglass.lock.json');
  const bytes = readFileSync(lock);
  writeFileSync(lock, '{}');
  assert.throws(() => service.hierarchy('Plates', 0), { code: 'RG403' });
  writeFileSync(lock, bytes);
  service.inspect('Plates');
  renameSync(main, temp);
  assert.throws(frame, { code: 'RG402' });
});

test('a changed external mesh invalidates a film even if its source is unchanged', t => {
  const { root, main, service } = fixture(t);
  writeFileSync(main, 'const Block = box(1m, 1m, 1m)\nexport Block to "box.glb"\n');
  openProject(root).build('Block');
  const bytes = readFileSync(join(root, 'build', 'box.glb'));
  const offset = bytes.readUInt32LE(12) + 20;
  const padding = 1 << 20;
  const model = Buffer.concat([bytes.subarray(0, offset), Buffer.alloc(padding, 32), bytes.subarray(offset)]);
  model.writeUInt32LE(model.length, 8);
  model.writeUInt32LE(offset - 20 + padding, 12);
  const input = join(root, 'model.glb');
  writeFileSync(input, model);
  writeFileSync(main, 'input block: Mesh = meshFile("model.glb")\n' + program.replace('box(1m, 1m, 1m)', 'block'));
  const { fingerprint } = service.inspect('Plates');
  assert.equal(service.hierarchy('Plates', 0, fingerprint).nodes.length, 1);
  model[offset] = 9;
  writeFileSync(input, model);
  assert.throws(() => service.hierarchy('Plates', 0, fingerprint), { code: 'RG426' });
});

test('layout and draft control the sampled scene inside nested inserts without changing the authored image', t => {
  const { main, service } = fixture(t);
  writeFileSync(main, program.replace('.pathTraced(1, 0)', '.pathTraced(9, 2)')
    .replace('point3(0m, 0m, 5m)', 'point3(1.5m, 1m, 5m)')
    .replace('hero.shot("opening")', 'card("A", "B", 250ms).overlay(hero.overlay(hero, at = 0s), at = 0s)'));
  const info = service.inspect('Plates');
  assert.ok(info.overlays[0].overlays[0].sampled);
  const preview = (quality, frame = 0) => service.frame('Plates', frame, 96, 72, info.fingerprint, quality).meta;
  const before = preview().sha256;
  const draft = preview('draft');
  const layout = preview('layout');
  assert.equal(layout.quality, 'layout');
  assert.equal(new Set([before, layout.sha256, draft.sha256]).size, 3);
  assert.equal(preview('authored').sha256, before);
  assert.equal(preview('layout', 1).sha256, preview('authored', 1).sha256);
  assert.equal(service.renderEstimate({ target: 'Plates', frame: 0, size: '96x72' }).fingerprint, info.fingerprint);
});

test('composition drops aperture, draft keeps the focus plane and limits indirect work', () => {
  const view = { eye: [0, 1, 3], lens: { samples: 16, focus: 4, aperture: 0.1 } };
  const scene = { kind: 'scene3d', view, light: { skyStrength: 0, sunStrength: 0 } };
  assert.equal(previewScene(scene, 'draft').view.lens.samples, 4);
  const traced = { ...scene, tracing: { samples: 128, bounces: 4, photons: 65536, seed: 9, denoise: false } };
  const draft = previewScene(traced, 'draft');
  const layout = previewScene(traced, 'layout');
  assert.deepEqual(draft.tracing, { samples: 4, bounces: 1, photons: 8192, seed: 9, denoise: true });
  assert.equal(draft.view.lens.focus, 4);
  assert.equal(layout.view.lens, undefined);
  assert.equal(layout.tracing, undefined);
  assert.ok(layout.light.skyStrength > 0);
  assert.deepEqual(layout.view.eye, view.eye);
  assert.equal(previewScene(traced), traced);
  assert.equal(traced.light.skyStrength, 0);
  assert.equal(traced.view.lens.samples, 16);
  assert.equal(traced.tracing.photons, 65536);
});
