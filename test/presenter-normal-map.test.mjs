import assert from 'node:assert/strict';
import test from 'node:test';
import { BufferGeometry, DataTexture, DoubleSide, Float32BufferAttribute, LinearFilter, Matrix4,
  Mesh, MeshStandardMaterial, RepeatWrapping, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { encodeGlbScene } from '../src/artifacts.mjs';
import { pngPixels } from '../src/png-input.mjs';
import { textureFromPixels } from '../src/texture-assets.mjs';
import { normalMapAudit, visibleNormals } from '../benchmarks/presenter/cycles/normal-map.mjs';

const json = {
  nodes: [{ camera: 0, translation: [0, 0, 0], rotation: [0, 0, 0, 1] }],
  cameras: [{ perspective: { yfov: Math.PI / 2, aspectRatio: 1, znear: 0.05, zfar: 20 } }],
};
const positions = [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1]];
const rect = positions.flat(), indices = [0, 1, 2, 0, 2, 3], world = new Matrix4();
const four = value => Array(4).fill(value);
const normals = four([0, 0, 1]).flat(), turned = four([0, 1, 0, 1]).flat();
const attr = values => new Float32BufferAttribute(values.flat(), values[0].length);
const vec = new Vector3();
const axis = (mesh, i, name, supplied) => vec.fromBufferAttribute(supplied ?? mesh.geometry.attributes[name], i).normalize();
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-5, actual + ' vs ' + expected);

test('stock and assisted map directions use the same visible pixels through an opaque occluder', async t => {
  const pixel = Buffer.from([230, 128, 204, 255]);
  const patch = {
    kind: 'solid', size: [2, 2, 0.001], center: [0, 0, 0], color: '#ffffff',
    polygons: [positions], normals: [four([0, 0, 1])], tangents: [four([1, 0, 0, 1])],
    uvs: [[[0, 1], [1, 1], [1, 0], [0, 0]]], normalMap: textureFromPixels(1, 1, pixel), normalScale: 0.5,
    shapes: [{ name: 'turn', moves: [four([0, 0, 0])], tangentDeltas: [four([-1, 1, 0])] }],
  };
  const data = encodeGlbScene({
    models: [{ name: 'Patch', mesh: [patch], shapes: ['turn'] }],
    nodes: [{ name: 'Patch', mesh: 0, weights: [1] }], rigs: [],
  });
  // Supply the same missing browser API as portable.mjs for this 1x1 PNG.
  const previous = globalThis.createImageBitmap, self = globalThis.self;
  t.after(() => { globalThis.createImageBitmap = previous; globalThis.self = self; });
  globalThis.self ??= globalThis;
  globalThis.createImageBitmap = async blob => ({
    width: 1, height: 1, data: pngPixels(Buffer.from(await blob.arrayBuffer()), 1, 1),
  });
  const gltf = await new GLTFLoader().parseAsync(Uint8Array.from(data).buffer, '');
  const mesh = gltf.scene.children[0], base = mesh.geometry.attributes.tangent;
  const inspect = await normalMapAudit(gltf);
  const cover = new Mesh(new BufferGeometry(), new MeshStandardMaterial());
  const front = positions.map(([x, y]) => [x < 0 ? -0.5 : 0, y / 2, -0.5]).flat();
  for (const order of [true, false]) {
    const probe = inspect(json, 8, 8, axis);
    if (order) probe.add('cover', cover, indices, world, front);
    probe.add('patch', mesh, indices, world, rect, normals, turned);
    if (!order) probe.add('cover', cover, indices, world, front);
    const result = probe.report(), p = result.parts.patch;
    assert.equal(result.coveredPixels, 64);
    assert.equal(p.visiblePixels, 32);
    assert.equal(p.stock.validPixels, 32);
    assert.equal(p.stock.overOneDegree, 32);
    // A quarter turn makes the two XY contributions perpendicular.
    const [x, y, z] = [0.5 * 205, 0.5, 153];
    near(p.stock.meanDegrees, Math.acos(z * z / (x * x + y * y + z * z)) * 180 / Math.PI);
    near(p.assisted.maxDegrees, 0);
    assert.equal(p.assisted.validPixels, 32);
    assert.deepEqual(p.assistedTangents, { corners: 6, maxDegrees: 0, overOneDegree: 0, signChanges: 0 });
    assert.equal(mesh.geometry.attributes.tangent, base);
    assert.equal(base.getX(0), 1);
  }
});

function inspect(stock, corrected, map, side) {
  const geo = new BufferGeometry().setIndex(indices);
  geo.setAttribute('tangent', attr(four(stock))).setAttribute('normal', attr(four([0, 0, 1])));
  geo.setAttribute('uv1', attr(four([1, 0.5])));
  const material = new MeshStandardMaterial({ normalMap: map });
  const mesh = new Mesh(geo, material);
  if (side) material.side = DoubleSide;
  const probe = visibleNormals(json, 4, 4, axis, new Map([[mesh, attr(four(corrected))]]));
  probe.add('patch', mesh, side ? indices.toReversed() : indices, world, rect, normals, four(corrected).flat());
  return probe.report().parts.patch;
}

test('mirrored green, secondary transformed UVs, wrapping and double-sided triangles', () => {
  const map = new DataTexture(Uint8Array.of(128, 230, 204, 255, 128, 26, 204, 255), 2, 1);
  map.channel = 1;
  map.wrapS = map.wrapT = RepeatWrapping;
  map.magFilter = LinearFilter;
  map.offset.x = 0.25;
  const p = inspect([1, 0, 0, 1], [1, 0, 0, -1], map, true);
  assert.equal(p.visiblePixels, 16);
  near(p.stock.maxDegrees, 2 * Math.atan2(205, Math.hypot(1, 153)) * 180 / Math.PI);
  near(p.assisted.maxDegrees, 0);
  map.offset.x = 0;
  const edge = inspect([1, 0, 0, 1], [1, 0, 0, -1], map, false);
  near(edge.stock.maxDegrees, 2 * Math.atan2(1, Math.hypot(1, 153)) * 180 / Math.PI);
});

test('undefined tangent frames and missing maps never contribute perfect matches', () => {
  const map = new DataTexture(Uint8Array.of(230, 128, 204, 255), 1, 1);
  map.channel = 1;
  const p = inspect([0, 0, 1, 1], [1, 0, 0, 1], map);
  assert.equal(p.stock.invalidPixels, 16);
  assert.equal(p.stock.maxDegrees, null);
  assert.equal(p.stock.meanDegrees, null);
  assert.equal(p.assisted.validPixels, 16);
  const bare = inspect([1, 0, 0, 1], [0, 1, 0, 1], null);
  assert.equal(bare.normalMap, false);
  assert.equal(bare.stock, undefined);
});

test('a tilted triangle uses perspective-correct UVs at the visible pixel center', () => {
  const gray = [128, 128, 255, 255], red = [230, 128, 204, 255];
  const map = new DataTexture(Uint8Array.from([red, ...four(gray)].flat()), 5, 1);
  const geo = new BufferGeometry().setIndex([0, 1, 2]);
  geo.setAttribute('normal', attr(four([0, 0, 1])));
  geo.setAttribute('tangent', attr(four([1, 0, 0, 1])));
  geo.setAttribute('uv', attr([[0, 0], [1, 0], [0, 0]]));
  const mesh = new Mesh(geo, new MeshStandardMaterial({ normalMap: map }));
  const probe = visibleNormals(json, 1, 1, axis, new Map([[mesh, attr(four([0, 1, 0, 1]))]]));
  // The center lies at U = 2/11. Affine interpolation would pick gray at U = 1/4.
  probe.add('patch', mesh, [0, 1, 2], world, [-1, -1, -1, 6, -2, -2, -4, 12, -4], normals, turned);
  const { stock, assisted } = probe.report().parts.patch;
  assert.equal(stock.validPixels, 1);
  near(stock.meanDegrees, Math.acos(153 ** 2 / (205 ** 2 + 1 + 153 ** 2)) * 180 / Math.PI);
  near(assisted.meanDegrees, 0);
});
