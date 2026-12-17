import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { brotliCompressSync, constants } from 'node:zlib';
import { capture, replay } from '../src/jobs.mjs';
import { core, hash, loadProject, validateTake } from '../src/project.mjs';
import { packStageTake, unpackStageTake } from '../src/stage-take.mjs';
import { packTakeStorage, unpackTakeStorage } from '../src/take-storage.mjs';
import { initializeProject } from '../src/templates.mjs';

const view = { mode: 'perspective', eye: [0, 1, 4], target: [0, 0, 0], size: 45 };
const box = { kind: 'box', center: [0, 0, 0], size: [1, 0.5, 0.4], color: '#ff7a00' };
const frame = rows => [view, '#123456', rows];
const field = n => Array.from({ length: n }, (_, i) => ['tree' + i, 0, i % 64, 0, Math.floor(i / 64), 0, 1]);
function stage(...frames) {
  return {
    format: 'riffglass.stage-take/1', tickRate: 30, startTick: 0, endTick: frames.length - 1,
    version: 'a'.repeat(64), game: 'Field', binding: { name: 'Stage', id: 'field' },
    scene: { assets: [[box]] }, samples: frames.map(frame), schemas: [], events: [],
  };
}
const validate = take => validateTake(take, 'field.take', undefined, { hydrate: true });

test('indexed stage restores all 4,096 draw slots across reordering and archival', () => {
  const rows = field(4096);
  rows[4095].push(null, { tilt: [0, 0, 0, 1] });
  const full = stage(rows, rows.slice().reverse(), rows);
  const packed = packStageTake(full);
  assert.equal(packed.format, 'riffglass.stage-take/3');
  assert.equal(packed.samples[1][2][0], 4095);
  assert.equal(packed.samples[1][2][4095], 0);
  const bytes = Buffer.from(JSON.stringify(packed) + '\n');
  const restored = unpackTakeStorage(packTakeStorage(bytes));
  assert.ok(restored.equals(bytes));
  const loaded = validate(JSON.parse(restored));
  assert.deepEqual(loaded, full);
  assert.equal(loaded.samples[1][2][0], loaded.samples[0][2][4095]);
  assert.throws(() => validate(full), /stage camera or frame/);
  const legacy = packStageTake(stage(rows.slice(0, 256), []));
  assert.equal(legacy.format, 'riffglass.stage-take/2');
  legacy.samples[1][2] = rows.slice(0, 257);
  assert.throws(() => validate(legacy), /compact stage frame/);
  packed.samples[1][2].push(null);
  assert.throws(() => validate(packed), /compact stage frame/);
});

test('expanded slot and changed pose limits are independent, including null and moved rows', () => {
  const rows = field(4096);
  const packed = packStageTake(stage(rows, rows));
  const held = frame(Array(4096).fill(null));
  const tail = frame(Array.from({ length: 256 }, (_, i) => 4095 - i));
  packed.samples = [packed.samples[0], ...Array(127).fill(held), tail];
  packed.endTick = 128;
  const samples = unpackStageTake(packed, assert.fail).samples;
  assert.equal(samples.at(-1)[2][255], rows[3840]);
  assert.throws(() => packStageTake(stage(...Array(129).fill(rows))), { code: 'RG405', message: /524,544/ });
  tail[2].push(3839); // 524,545 slots but only 4,096 explicit poses.
  assert.throws(() => validate(packed), /expanded stage rows/);
  assert.throws(() => packTakeStorage(Buffer.from(JSON.stringify(packed))), /expanded stage rows/);
  // A valid checksum must not bypass the archive's own preflight.
  const raw = Buffer.from(JSON.stringify(packed));
  const payload = brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 1 } });
  const source = { format: packed.format, bytes: raw.length, digest: hash(raw) };
  const header = Buffer.from(JSON.stringify({
    source, body: { codec: 'json', bytes: raw.length, digest: source.digest, stored: payload.length }, media: [],
  }));
  const length = Buffer.alloc(4);
  length.writeUInt32LE(header.length);
  const archive = Buffer.concat([Buffer.from('RGTA/1\n'), length, header, payload]);
  assert.throws(() => unpackTakeStorage(archive), /expanded stage rows in archive/);
  packed.samples = Array(21).fill(frame(rows));
  packed.endTick = 20;
  assert.throws(() => validate(packed), /changed object poses/);
});

test('a dense frame may mix 256 animated turns with rigid tilts but cannot promote another role', () => {
  const rows = field(257);
  for (const row of rows.slice(0, 256)) row.push(null, { tumble: [15, -5] });
  rows[256].push(null, { tilt: [0, 0, 0, 1] });
  const packed = packStageTake(stage(rows, rows));
  validate(packed);
  packed.samples[1][2][256] = [...rows[256].slice(0, 7), null, { lean: [0, 5] }];
  assert.throws(() => validate(packed), /256 complex/);
  packed.samples[1][2][256] = null;
  packed.rigs = [{ name: 'tree256', channels: 'stage-world/1', rig: { id: 'sprig', sockets: [] } }];
  assert.throws(() => validate(packed), /256 complex/);
  const reflected = stage(field(257), []);
  reflected.scene.assets = [[{ ...box, mirror: { ripple: 0 } }]];
  assert.throws(() => validate(packStageTake(reflected)), /256 complex/);
});

test('dense captures check the expanded triangle budget even below 1,024 placed parts', () => {
  const dense = stage(field(257), []);
  const ring = Array.from({ length: 256 }, (_, i) => [0.1 * Math.cos(i), 0, 0.1 * Math.sin(i)]);
  dense.scene.assets = [[{ ...box, kind: 'solid', polygons: Array(65).fill(ring) }]];
  assert.throws(() => validate(packStageTake(dense)), /mesh budget/);
  const expensive = stage(field(4096), []);
  expensive.scene.assets[0] = Array(5).fill(box);
  assert.throws(() => validate(packStageTake(expensive)), /mesh budget/);
});

test('a short stage capture selects /3 only when required and plays from the same named recording', t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-wide-stage-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), `
const leaf = box(0.1m, 0.5m, 0.2m).paint("#94ca75")
const eye = perspective(point3(0m, 2m, 4m), point3(0m, 0m, 0m))
const field = range(255).map(i => object3d("leaf" + text(i), leaf, point3(i * 0.2m, 0m, -2m), pitch = 8deg))
record State(n: Int)
system tick(state: State, keys: WorldInput) -> State { return State(state.n + 1) }
fn draw(state: State) -> Scene3D {
    let rider = object3d("rider", leaf, point3(state.n * 0.1m, 0m, 0m))
    let base = scene3d([rider], eye).withInstances(field)
    if state.n < 2 { return base }
    return base.withInstances([object3d("gate", leaf, point3(1m, 0m, 0m))])
}
game Field { initial = State(0) step = tick draw = draw tickRate = 10 }
export Field to "game.html"
input run = takeFile("takes/field.take")
video Film { sequence [run.window(0s, 300ms).interpolated()] }
export Film to "film.mp4" at 20fps
`);
  const run = ticks => {
    writeFileSync(join(root, 'walk.json'), JSON.stringify({ commands: [{ ticks, keys: [] }] }));
    return capture(loadProject(root), 'Field', 'takes/field.take', undefined, 'walk.json');
  };
  const data = result => JSON.parse(readFileSync(join(root, result.output)));
  assert.equal(data(run(1)).format, 'riffglass.stage-take/1');
  const wide = run(3);
  const take = data(wide);
  assert.equal(take.format, 'riffglass.stage-take/3');
  assert.equal(take.samples[3][2][256], null);
  assert.equal(replay(loadProject(root), 'Field', wide.replay).ticks, 3);
  const project = loadProject(root);
  const film = core.timeline(project.plan(project.target('Film')).value);
  const at = seconds => film.sample(core.decimal(seconds), false);
  const later = at(0.25);
  assert.equal(later.objects.length, 257);
  assert.equal(later.objects[256].id, 'gate');
  assert.equal(later.objects[0].position[0], 0.25);
  assert.equal(at(0.15).objects.length, 256);
  assert.deepEqual(at(0.25), later);
  assert.equal(run(3).content, wide.content);
});
