import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openProject } from 'riffglass';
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

