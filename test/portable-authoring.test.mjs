import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { designs, validate, revise } from '../benchmarks/authoring/portable/input.mjs';
import { checkContainer, checkRevision, inspect } from '../benchmarks/authoring/portable/inspect.mjs';
import { exportPair } from '../benchmarks/authoring/portable/adapter.mjs';
import { verifyTimes, encode, decode } from '../benchmarks/authoring/portable/movie.mjs';
import { composite, viewer } from '../benchmarks/authoring/portable/viewer.mjs';

// Exercise all three primitives without leaking measured designs into
// implementation smoke tests. Values differ from the evaluation matrix.
const sample = { parts: [
  { id: 'round', shape: 'cylinder', size: [0.38, 0.39], at: [0.2, 0.195, 0.1], color: '#75b781' },
  { id: 'ball', shape: 'sphere', size: [0.21], at: [-0.22, 0.58, 0], color: '#e7bb33' },
  { id: 'cube', shape: 'box', size: [0.48, 0.14, 0.23], at: [0, 0.52, 0.14], color: '#e7bb33' },
] };

test('portable fixtures match pilot constraints and each edit recolors one distinct part', () => {
  const tasks = designs();
  assert.equal(tasks.length, 3);
  for (const { input, revision, edited } of tasks) {
    assert.notEqual(input, edited);
    const original = input.parts.find(p => p.id === revision.id);
    assert.notEqual(original.color, revision.color);
    assert.deepEqual(revise(edited, { id: revision.id, color: original.color }), input);
  }
  for (const patch of [{ id: '../../bad' }, { id: 'xyz"\n' }, { id: 'ball' }, { color: '#fff' },
    { id: 'product' }, { at: [0, NaN, 0] }, { size: [1e30, 1] }, { size: [1, 1, 1] },
    { shape: 'exec' }, { script: 'bad' }, { color: '#abcdef"/' }]) {
    const value = structuredClone(sample);
    Object.assign(value.parts[0], patch);
    assert.throws(() => validate(value));
  }
  assert.throws(() => validate({ ...sample, program: 'ignored?' }));
  assert.throws(() => revise(sample, { id: 'missing', color: '#000000' }));
  assert.throws(() => revise(sample, { id: 'ball', color: '#e7bb33' }));
  assert.throws(() => exportPair('unused', '__proto__', sample), /Unknown toolchain/);
});

function changeDocument(bytes, change) {
  const end = 20 + bytes.readUInt32LE(12);
  const doc = JSON.parse(bytes.subarray(20, end));
  change(doc);
  const json = JSON.stringify(doc), padding = ' '.repeat((4 - json.length % 4) % 4);
  const copy = Buffer.concat([bytes.subarray(0, 20), Buffer.from(json + padding), bytes.subarray(end)]);
  copy.writeUInt32LE(copy.length, 8);
  copy.writeUInt32LE(json.length + padding.length, 12);
  return copy;
}

for (const engine of ['riffglass', 'three', 'blender']) {
  if (engine === 'blender' && !process.env.RIFFGLASS_PORTABLE_BLENDER) continue;
  test(engine + ' synthetic export passes primitive, material and per-frame motion checks', async t => {
    const dir = mkdtempSync(join(tmpdir(), 'portable-test-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const out = join(dir, 'pair');
    exportPair(out, engine, sample);
    const rest = readFileSync(join(out, 'model.glb')), turn = readFileSync(join(out, 'turn.glb'));
    const asset = await inspect(rest, sample, false), clip = await inspect(turn, sample, true);
    assert.equal(asset.surface, clip.surface);
    assert.equal(clip.motion.samples, 48);
    assert.throws(() => checkContainer(changeDocument(rest, doc => { doc.buffers[0].uri = 'external.bin'; })), /embedded/);
    await assert.rejects(inspect(rest, revise(sample, { id: 'cube', color: '#111111' }), false), /color/);
    const shifted = structuredClone(sample);
    shifted.parts[0].at[1] += 0.005;
    await assert.rejects(inspect(rest, shifted, false), /lattice/);
    await assert.rejects(inspect(rest, sample, true), /Clip count/);
    await assert.rejects(inspect(changeDocument(turn, doc => {
      doc.nodes.find(n => n.name === 'product').name = 'other';
    }), sample, true), /one product/);
    // The same triangle list, visited in the opposite order.
    const reordered = Buffer.from(rest);
    const base = 20 + reordered.readUInt32LE(12) + 8;
    const restDoc = JSON.parse(reordered.subarray(20, base - 8));
    for (const mesh of restDoc.meshes) for (const primitive of mesh.primitives) {
      const accessor = restDoc.accessors[primitive.indices];
      const source = restDoc.bufferViews[accessor.bufferView];
      const offset = base + (source.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
      const width = 3 * ({ 5121: 1, 5123: 2, 5125: 4 }[accessor.componentType]);
      for (let i = 0; i < accessor.count / 3; i++) {
        const other = offset + (accessor.count / 3 - i - 1) * width;
        rest.copy(reordered, offset + i * width, other, other + width);
      }
    }
    const shuffled = await inspect(reordered, sample, false);
    assert.notEqual(shuffled.sha256, asset.sha256);
    assert.equal(shuffled.geometry, asset.geometry);
    assert.equal(shuffled.surface, asset.surface);
    // A genuine 0.05 mm shift still fits the 0.1 mm import tolerance,
    // but exact geometry identity during a color-only edit must fail.
    const moved = await inspect(changeDocument(rest, draft => {
      const scene = draft.scenes[0];
      const parent = { children: scene.nodes, translation: [0.00005, 0, 0] };
      scene.nodes = [draft.nodes.push(parent) - 1];
    }), sample, false);
    assert.equal(moved.surface, asset.surface);
    assert.notEqual(moved.geometry, asset.geometry);
    const reversed = Buffer.from(turn);
    const binary = 20 + reversed.readUInt32LE(12) + 8;
    const doc = JSON.parse(reversed.subarray(20, binary - 8));
    const [clipData] = doc.animations;
    const channel = clipData.channels.find(c => c.target.path === 'rotation' && doc.nodes[c.target.node].name === 'product');
    const rotations = doc.accessors[clipData.samplers[channel.sampler].output];
    const view = doc.bufferViews[rotations.bufferView];
    for (let i = 0; i < rotations.count; i++) {
      const at = binary + (view.byteOffset ?? 0) + (rotations.byteOffset ?? 0) + i * (view.byteStride ?? 16) + 4;
      reversed.writeFloatLE(-reversed.readFloatLE(at), at);
    }
    // Drop optional accessor extrema invalidated by reversing the quaternions.
    const inverted = changeDocument(reversed, draft => {
      const track = draft.accessors[clipData.samplers[channel.sampler].output];
      delete track.min;
      delete track.max;
    });
    await assert.rejects(inspect(inverted, sample, true), /transform/);
    const reference = { rest: asset, turn: clip, mp4: { decoded: 'first' } };
    assert.throws(() => checkRevision(reference, reference), /Invisible/);
    const edited = { ...reference, mp4: { decoded: 'different' } };
    checkRevision(reference, { ...edited, rest: shuffled });
    assert.throws(() => checkRevision(reference, { ...edited, rest: moved }), /changed/);
  });
}

test('film gates reject an otherwise correct picture sequence with a bad timestamp, crop or empty frame', () => {
  const sequence = { streams: [
    { codec_name: 'h264', width: 320, height: 180, pix_fmt: 'yuv420p', color_range: 'tv', color_space: 'bt709',
      color_transfer: 'bt709', color_primaries: 'bt709', avg_frame_rate: '24/1', nb_frames: '48',
      start_pts: 0, time_base: '1/12288', duration_ts: 24576 },
    { codec_name: 'aac', sample_rate: '48000', channels: 2, start_pts: 0, time_base: '1/48000', duration_ts: 96000 },
  ], frames: Array.from({ length: 48 }, (_, i) => ({ media_type: 'video', pts: i * 512 })) };
  verifyTimes(sequence);
  sequence.frames[25].pts++;
  assert.throws(() => verifyTimes(sequence), /timestamp/);
  const frame = { width: 320, height: 180, pixels: Buffer.alloc(320 * 180 * 4) };
  const frames = Array(48).fill(frame);
  assert.throws(() => composite(frames), /Empty/);
  for (let y = 50; y < 100; y++) frame.pixels.fill(255, (y * 320 + 40) * 4, (y * 320 + 80) * 4);
  assert(composite(frames).framing.minCoverage > 0.01);
  frames[37] = { ...frame, pixels: Buffer.from(frame.pixels) };
  frames[37].pixels[3] = 255;
  assert.throws(() => composite(frames), /clipped/);
});

if (process.env.RIFFGLASS_PORTABLE_CHROME) {
  test('offline viewer renders an imported clip whose MP4 passes strict decoding', async t => {
    const dir = mkdtempSync(join(tmpdir(), 'portable-film-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const out = join(dir, 'pair');
    exportPair(out, 'riffglass', sample);
    const browser = await viewer(process.env.RIFFGLASS_PORTABLE_CHROME);
    t.after(() => browser.close());
    const bytes = readFileSync(join(out, 'turn.glb'));
    await inspect(bytes, sample, true);
    const { rgb } = await browser.render(bytes, { center: 0.39, distance: 3.8 });
    encode(out, rgb);
    const movie = decode(out, rgb);
    assert.equal(movie.frames, 48);
    assert.throws(() => decode(out, Buffer.alloc(rgb.length)), /frame mismatch/);
  });
}
