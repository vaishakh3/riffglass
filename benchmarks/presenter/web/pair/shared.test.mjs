import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { gunzipSync, gzipSync } from 'node:zlib';
import { openTake, serialize } from '../stream.mjs';
import { share } from './share.mjs';
import { assemble, loadShared, separate } from './shared.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');

function player(side, edit = () => {}) {
  const line = side ? 'We were really early.' : 'Maybe Bob prefers blue.';
  const face = new Float32Array(23), oral = new Float32Array(11);
  face[0] = .15;
  face[15] = 1;
  face[16] = side ? 0 : 2; // An extra lip joint only on the F.
  face[19] = side ? 1 : .75;
  face[20] = 1 - face[19];
  oral[7] = 1;
  new Uint32Array(oral.buffer)[6] = side ? 0 : 1; // Packed joint IDs.
  const actors = [
    { id: 'face', names: ['smile', 'cheek'], table: new Float32Array(24), parts: [],
      data: { skinned: true, vertices: face, stride: 23, ranges: [{ texture: 0 }], indices: Uint16Array.of(0) } },
    { id: 'oral', names: [], parts: [],
      data: { skinned: true, vertices: oral, stride: 11, paint: {}, ranges: [] } },
  ];
  const voice = new Int16Array(12000);
  voice[577] = side ? 123 : -456;
  const view = { mode: 'perspective', eye: [0, 0, 1], target: [0, 0, 0] };
  const take = {
    format: side ? 'mira.web/1' : 'mira.web/2', actors, images: [{ decoded: Uint8Array.of(12, 65, 45, 255) }],
    frames: [0, 1, 2].map(i => [{ rows: [i], header: [i / 4, i / 8] }, { rows: [i + side] }]),
    view, light: {}, background: '#000000', size: 2, targetCount: 2,
    ...(side ? {} : { views: [0, 1, 2].map(i => ({ ...view, eye: [i / 100, 0, 1] })) }),
    voice, fps: 24, sampleRate: 48000, line,
  };
  edit(take);
  const bytes = gzipSync(serialize(take));
  const config = { portraitId: 'mara', count: 3, fps: 24, line, takeSha256: hash(bytes),
    captions: [{ start: 10, end: 100, text: line }] };
  return { bytes, config, take };
}

function reader(t, files) {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const [path, digest] = url.split('?v=');
    assert.equal(options.redirect, 'error');
    assert.equal(options.cache, 'force-cache');
    requests.push({ path, digest });
    const data = files(path);
    return data ? new Response(data) : new Response(null, { status: 404 });
  });
  return requests;
}

test('shared data restores both serialized takes, cameras, PCM and smile poses byte for byte', async t => {
  const original = [player(0), player(1)];
  const { identity, players } = share(original);
  let current;
  const requests = reader(t, path => path === './take.bin' ? current.bytes : identity);
  for (const [i, packed] of players.entries()) {
    current = packed;
    const take = await loadShared(packed.config);
    assert.deepEqual(packed.config.captions, original[i].config.captions);
    assert.equal(packed.config.shared.sourceSha256, original[i].config.takeSha256);
    assert.equal(packed.config.shared.src, i ? '../identity.bin' : './identity.bin');
    assert.ok(requests.some(r => r.path === packed.config.shared.src && r.digest === hash(identity)));
    assert.ok(gunzipSync(original[i].bytes).equals(serialize(take)));
    assert.ok(take.voice instanceof Int16Array);
    assert.ok(take.actors[0].data.vertices instanceof Float32Array);
    const expected = openTake({ targets: { limit: 2 } }, original[i].take);
    const read = openTake({ targets: { limit: 2 } }, take);
    for (const [f, smile] of [[0, 1], [2, .15], [1, 0], [0, .5], [2, 1]]) {
      assert.deepEqual(read(f, smile), expected(f, smile));
    }
  }
});

test('reject stale original files and same-name actors with changed shape or appearance', () => {
  const first = player(0), next = player(1);
  assert.throws(() => share([first, { ...next, bytes: first.bytes }]), /unchanged/);
  for (const edit of [
    x => x.actors[0].data.vertices[0]++,
    x => x.actors[1].data.vertices[1]++,
    x => x.actors[0].table[1]++,
    x => x.images[0].decoded[1]++,
    x => x.actors[0].data.indices[0]++,
  ]) assert.throws(() => share([first, player(1, edit)]), /geometry or materials/);
  const { identity, motion } = separate(first.take);
  motion.bindings[0] = new Uint32Array(3);
  assert.throws(() => assemble(identity, motion), /skin bindings/);
});

test('reject missing, swapped and mismatched files before presenting a pose', async t => {
  const { identity, players: [a, b] } = share([player(0), player(1)]);
  let data = {};
  const requests = reader(t, path => data[path]);
  const config = a.config;
  await assert.rejects(loadShared({ ...config, shared: { ...config.shared, src: '//offsite' } }), /manifest/);
  assert.equal(requests.length, 0);
  for (const missing of ['./identity.bin', './take.bin']) {
    data = { './identity.bin': identity, './take.bin': a.bytes, [missing]: undefined };
    await assert.rejects(loadShared(config), /Missing/);
  }
  data = { './identity.bin': identity, './take.bin': b.bytes };
  await assert.rejects(loadShared(config), /checksum/);
  await assert.rejects(loadShared({ ...config, takeSha256: b.config.takeSha256 }), /Mismatched/);
  data = { './identity.bin': a.bytes, './take.bin': a.bytes };
  await assert.rejects(loadShared(config), /checksum/);
  const other = share([0, 1].map(i => player(i, x => x.images[0].decoded[0]++)));
  data['./identity.bin'] = other.identity;
  await assert.rejects(loadShared({ ...config, shared: { ...config.shared, sha256: hash(other.identity) } }), /Mismatched/);
});
