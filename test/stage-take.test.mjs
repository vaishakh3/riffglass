import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import { capture, replay } from '../src/jobs.mjs';
import { core, hash, loadProject, validateTake } from '../src/project.mjs';
import { packStageTake, unpackStageTake, samePose } from '../src/stage-take.mjs';
import { initializeProject } from '../src/templates.mjs';

function forest(t, moving = false) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-stage-take-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), `
const oak = box(0.2m, 1.2m, 0.2m)
fn grove(time: Int) -> List<Node3D> {
    var nodes: List<Node3D> = []
    for i in range(170) {
        nodes = nodes.append(object3d("tree" + text(i), oak, point3(i * 1m, time * 1m, 0m)))
    }
    return nodes
}
const trees = grove(0)
record State(t: Int)
system tick(s: State, keys: WorldInput) -> State { return State(s.t + 1) }
fn draw(s: State) -> Scene3D {
    let traveler = object3d("traveler", oak, point3(s.t * 0.01m, 0m, 1m), pitch = 13deg)
    let view = perspective(point3(0m, 4m, 4m), point3(0m, 0m, 0m))
    return scene3d(${moving ? 'grove(s.t)' : 'trees'}.append(traveler), view)
}
game Forest { initial = State(0) step = tick draw = draw tickRate = 30 }
export Forest to "forest.html"
input visit = takeFile("takes/walk.take")
video Walk { sequence [visit.window(0s, 1s).interpolated()] }
export Walk to "walk.mp4" at 24fps
`);
  writeFileSync(join(root, 'walk.json'), JSON.stringify({ commands: [{ ticks: 500, keys: [] }] }));
  return root;
}

test('a forest in a large stage recording persists once alongside the changing poses', t => {
  const root = forest(t);
  const result = capture(loadProject(root), 'Forest', 'takes/walk.take', undefined, 'walk.json');
  const bytes = readFileSync(join(root, result.output));
  assert.equal(hash(bytes), result.content);
  assert.deepEqual(readFileSync(join(root, result.object)), bytes);
  const take = JSON.parse(bytes);
  assert.equal(take.format, 'riffglass.stage-take/2');
  assert.equal(take.samples[0][2].length, 171);
  assert.equal(take.samples.flatMap(frame => frame[2]).filter(Boolean).length, 671);
  const loaded = loadProject(root);
  assert.equal(replay(loaded, 'Forest', result.replay).ticks, 500);
  const data = validateTake(take, 'walk.take', undefined, { hydrate: true });
  assert.equal(data.format, 'riffglass.stage-take/1');
  assert.equal(data.samples[500][2][0], data.samples[0][2][0]);
  assert.equal(data.samples[500][2][170][2], 5);
  const film = core.timeline(loaded.plan(loaded.target('Walk')).value);
  const frame = film.sample(core.decimal(0.25), false);
  assert.equal(frame.objects.length, 171);
  assert.equal(frame.objects[0].id, 'tree0');
  assert.equal(frame.objects[170].id, 'traveler');
  assert.ok(Math.abs(frame.objects[170].position[0] - 0.075) < 1e-9);
  const legacy = { ...take, format: data.format, scene: data.scene, samples: data.samples };
  assert.throws(() => validateTake(legacy, 'oversized.take'), { code: 'RG305', message: /frame/ });
  const small = { ...legacy, endTick: 4, samples: data.samples.slice(0, 5) };
  validateTake(small, 'old.take');
  assert.deepEqual(packStageTake(small).samples, take.samples.slice(0, 5));
});

test('85,000 changed poses remain a hard bound even with repeated assets', t => {
  const root = forest(t, true);
  assert.throws(() => capture(loadProject(root), 'Forest', 'takes/walk.take', undefined, 'walk.json'),
    { code: 'RG405', message: /85,000 changed/ });
});

const row = ['actor', 0, 0, 0, 0, 0, 1];
const follower = ['follower', ...row.slice(1)];
const clip = { clip: 'swim', from: '0', blend: { clip: 'glide', from: '0', amount: 0.1 } };
const turns = { tilt: [0, 0, 0, 1] };

test('a held pose retains its identity, time, shapes and turns until that slot changes', () => {
  const actor = [...row, clip, turns];
  const morph = [...row, [['wave', 0.2]]];
  assert.equal(samePose(actor, structuredClone(actor)), true);
  assert.equal(samePose(actor, [...row, { ...clip, from: '1/4' }, turns]), false);
  assert.equal(samePose(actor, [...row, { ...clip, blend: { ...clip.blend, amount: 0.5 } }, turns]), false);
  assert.equal(samePose(actor, [...row, clip, { tilt: [1, 0, 0, 0] }]), false);
  assert.equal(samePose(morph, [...row, [['wave', 0.3]]]), false);
  const samples = [[actor, follower], [structuredClone(actor), follower], [follower, morph],
    [follower], [follower, morph], [follower, row]].map(rows => [{}, '#000000', rows, { sky: '#eeeeee' }]);
  const original = { format: 'riffglass.stage-take/1', endTick: 5, scene: { assets: [] }, samples };
  const packed = packStageTake(original);
  assert.deepEqual(packed.samples.map(frame => frame[2]), [
    [actor, follower], [null, null], [follower, morph], [null], [null, morph], [null, row],
  ]);
  assert.deepEqual(unpackStageTake(packed, assert.fail), original);
});

test('compact takes reject oversized, corrupt, trailing or dangling data before sampling', () => {
  const packed = packStageTake({ endTick: 1, scene: { assets: [[{}]] }, samples: [[{}, '', [row]], [{}, '', [row]]] });
  const broken = (change, message) => assert.throws(() => validateTake({ ...packed, ...change }, 'bad.take'),
    { code: 'RG305', message });
  const badAssets = (change, message) => broken({ scene: { ...packed.scene, ...change } }, message);
  badAssets({ codec: 'gzip' }, /compressed/);
  badAssets({ extra: 1 }, /compressed/);
  badAssets({ bytes: 96 * 1024 * 1024 + 1 }, /compressed/);
  badAssets({ bytes: packed.scene.bytes - 1 }, /decompress/);
  badAssets({ bytes: packed.scene.bytes + 1 }, /size/);
  badAssets({ digest: '0'.repeat(64) }, /digest/);
  badAssets({ data: packed.scene.data + ' ' }, /compressed/);
  badAssets({ data: 'AA==' }, /decompress/);
  const raw = Buffer.from(packed.scene.data, 'base64');
  badAssets({ data: Buffer.concat([raw, raw]).toString('base64') }, /size/);
  for (const bytes of [Buffer.from('no JSON'), Buffer.from([0x22, 0x80, 0x22])]) {
    badAssets({ data: deflateSync(bytes).toString('base64'), bytes: bytes.length, digest: hash(bytes) }, /JSON/);
  }
  const badSamples = (samples, message) => broken({ endTick: samples.length - 1, samples }, message);
  badSamples([[{}, '', [null]], [{}, '', [row]]], /previous/);
  badSamples([[{}, '', [row]], [{}, '', []], [{}, '', [null]]], /previous/);
  badSamples([[{}, '', Array(257).fill(row)]], /compact stage frame/);
  badSamples(Array(2050).fill([{}, '', []]), /track length/);
  badSamples(Array(501).fill([{}, '', Array(170).fill(row)]), /changed/);
});
