// Keep the raw failures visible, verify archived artifact identities, and
// check the claimed exception to binary repeatability independently.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bakeThree } from '../benchmarks/authoring/portable/bake.mjs';
import { designs } from '../benchmarks/authoring/portable/input.mjs';
import { hash, inspect } from '../benchmarks/authoring/portable/inspect.mjs';

const root = new URL('../docs/release/agent-proof/portable/', import.meta.url);
const read = name => readFileSync(new URL(name, root));
const readReport = name => JSON.parse(read(name + '.json'));
const { trials, repeats, protocol, sources } = readReport('results');

test('portable evidence retains both complete matrices and matches all first-block artifacts', () => {
  const original = readReport('original');
  assert.equal(trials.length, 36);
  assert.equal(original.trials.length, 36);
  assert.deepEqual(original.protocol, protocol);
  assert.deepEqual(original.sources.adapters, sources.adapters);
  assert.deepEqual(original.sources.payloads, sources.payloads);
  assert.deepEqual(original.trials.filter(r => !r.passed).map(r => [r.path, r.failure.stage]), [
    ['1-buoy-blender-revised', 'revision'], ['2-buoy-blender-revised', 'revision'],
  ]);
  const expected = new Set();
  for (const task of designs()) {
    for (const [key, value] of [['initial', task.input], ['revised', task.edited], ['edit', task.revision]]) {
      assert.equal(hash(JSON.stringify(value)), sources.payloads[task.id][key].sha256);
    }
    for (const engine of ['riffglass', 'three', 'blender']) for (const variant of ['initial', 'revised']) {
      for (const block of [1, 2]) expected.add([block, task.id, engine, variant].join('-'));
    }
  }
  for (const row of trials) {
    assert(expected.delete(row.path));
    assert(row.passed && row.exported);
    assert.equal(row.rest.surface, row.turn.surface);
    assert.equal(row.rest.geometry, row.turn.geometry);
    assert.equal(row.rest.errors + row.turn.errors + row.rest.warnings + row.turn.warnings, 0);
    assert.equal(row.turn.motion.samples, 48);
    assert(row.turn.motion.maxVertexErrorMetres <= 0.0001);
    assert(row.mp4.frames === 48 && row.mp4.rate === 24 && row.mp4.seconds === 2);
    assert(row.mp4.minSSIM >= 0.94 && row.mp4.meanSSIM >= 0.97);
    if (row.block === 1) {
      const repeat = trials.find(r => r.path === row.path.replace(/^1/, '2'));
      assert.equal(repeat.framing.rgb, row.framing.rgb);
      assert.equal(repeat.mp4.decoded, row.mp4.decoded);
      assert.equal(repeat.mp4.sha256, row.mp4.sha256);
      assert.equal(repeat.rest.geometry, row.rest.geometry);
      for (const [file, key] of [['model.glb', 'rest'], ['turn.glb', 'turn'], ['film.mp4', 'mp4']]) {
        const bytes = read(row.path + '/' + file);
        assert.equal(bytes.length, row[key].bytes);
        assert.equal(hash(bytes), row[key].sha256);
        const same = !(row.engine === 'blender' && row.brief === 'buoy' && key !== 'mp4');
        assert.equal(repeat[key].sha256 === row[key].sha256, same);
      }
    }
  }
  assert.equal(expected.size, 0);
  assert.equal(repeats.filter(r => r.matched).length, 16);
});

function sortedSphereFaces(bytes) {
  const n = bytes.readUInt32LE(12);
  const doc = JSON.parse(bytes.subarray(20, 20 + n));
  const piece = doc.meshes.find(m => m.name === 'Sphere').primitives[0];
  const indices = doc.accessors[piece.indices], view = doc.bufferViews[indices.bufferView];
  assert.equal(indices.componentType, 5123);
  assert.equal(indices.count, 528 * 3);
  const offset = 28 + n + view.byteOffset;
  const triangles = Array.from({ length: indices.count / 3 }, (_, i) =>
    bytes.subarray(offset + i * 6, offset + (i + 1) * 6));
  return Buffer.concat([bytes.subarray(0, offset), ...triangles.sort(Buffer.compare), bytes.subarray(offset + view.byteLength)]);
}

test('the two mismatched Blender deliveries differ only by sphere triangle order', () => {
  for (const variant of ['initial', 'revised']) for (const key of ['model', 'turn']) {
    const path = '-buoy-blender-' + variant;
    const file = path + '/' + key + '.glb';
    const a = read('1' + file), b = read('2' + file);
    const repeat = trials.find(t => t.path === '2' + path);
    assert.equal(hash(b), repeat[key === 'model' ? 'rest' : 'turn'].sha256);
    assert.notEqual(hash(a), hash(b));
    assert.deepEqual(sortedSphereFaces(a), sortedSphereFaces(b));
  }
});

test('Blender readback covers every case and the baked follow-up changes only the intended motion samples', async () => {
  const raw = readReport('blender').trials, baked = readReport('blender-24hz').trials;
  assert.equal(raw.length, 18);
  assert.equal(baked.length, 6);
  for (const trial of trials.slice(0, 18)) {
    const check = raw.find(r => r.name === trial.path);
    assert(check.model.passed);
    assert.equal(check.digests.model, trial.rest.sha256);
    assert.equal(check.digests.turn, trial.turn.sha256);
    assert.equal(check.turn.passed, trial.engine !== 'three');
    if (trial.engine !== 'three') continue;
    assert.equal(check.turn.worstFrame, 45);
    assert(check.turn.maxVertexErrorMetres > 0.01);
    const followup = baked.find(r => r.name === trial.path);
    const task = designs().find(t => t.id === trial.brief);
    const clip = bakeThree(read(trial.path + '/turn.glb'));
    const measured = await inspect(clip, trial.variant === 'initial' ? task.input : task.edited, true);
    assert.equal(followup.digests.turn, trial.turn.sha256);
    assert.equal(hash(clip), followup.baked.sha256);
    assert.equal(measured.geometry, trial.turn.geometry);
    assert.equal(measured.bytes, trial.turn.bytes + 884);
    assert.equal(followup.digests.model, trial.rest.sha256);
    assert(followup.turn.passed && followup.turn.maxVertexErrorMetres < 0.0001);
  }
});
