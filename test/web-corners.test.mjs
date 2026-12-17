import assert from 'node:assert/strict';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import { core } from '../src/project.mjs';
import { openGameAssets, packGameAssets } from '../src/web-package.mjs';

test('independent indexed attributes survive signed face deltas and exact cross-part reuse', async () => {
  const faces = fn => Array.from({ length: 60 }, (_, i) =>
    Array.from({ length: 3 + i % 2 }, (_, j) => fn((i + j) % 17, i, j)));
  const part = {
    polygons: faces(k => [k * Math.PI, k * 1e-15, 3]),
    uvs: faces((k, i) => [k / 16, i % 2]),
    uvs1: faces((k, i, j) => [i / 60, j / 3]), // unindexed
    colors: faces(k => [k / 16, 0, 1]),
    normals: faces((k, i) => [0, i % 2 ? -1 : 1, 0]),
    tangents: faces(k => [1, 0, 0, k % 2 ? 1 : -1]),
    bind: faces(k => [[1, k / 16], [2, 1 - k / 16]]),
  };
  const other = { ...part, colors: faces(k => [1, k / 16, 0]) };
  const expected = [['first', [part]], ['second', [other]]];
  for (const deflate of [undefined, deflateSync]) {
    const packed = packGameAssets(core, [], expected, deflate);
    if (!deflate) {
      const first = packed.data.models[0][1][0], second = packed.data.models[1][1][0];
      assert.equal(typeof first.polygons, 'number');
      assert.equal(first.polygons, second.polygons);
      assert.ok(first.colors.deltas.flat().some(delta => delta < 0));
      assert.ok(Array.isArray(first.uvs1));
    } else assert.equal(typeof packed.data, 'string');
    const { models } = await openGameAssets(JSON.parse(JSON.stringify(packed)), core.mapNames);
    assert.deepEqual(models, expected);
    const a = models[0][1][0], b = models[1][1][0];
    a.polygons[2][0][1] = 1;
    a.bind[2][0][1][1] = 0;
    assert.deepEqual(b, other);
  }
});

test('legacy absolute tables load, broken references and invalid signed indices fail', async () => {
  const load = polygons => openGameAssets({ named: [], images: [],
    data: { models: [['shape', [{ polygons }]]], skins: [] } }, core.mapNames);
  const values = [[0, 0, 0], [1, 0, 0], [0, 1, 0]];
  assert.deepEqual((await load({ values, indices: [[2, 1, 0]] })).models[0][1][0].polygons,
    [[values[2], values[1], values[0]]]);
  await assert.rejects(load(0), /Invalid game attribute/);
  for (const n of [-1, 0.5, 3]) await assert.rejects(load({ values, deltas: [[0, n, 1]] }), /Invalid game corner/);
});
