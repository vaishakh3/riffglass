import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import test from 'node:test';
import validator from 'gltf-validator';
import { Box3, Color, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { initializeProject } from '../src/templates.mjs';
import { hash } from '../src/project.mjs';
import { projectService } from '../src/mcp/project-service.mjs';

const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-bridge-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  const path = name => join(root, name);
  const read = name => readFileSync(path(name));
  const json = name => JSON.parse(read(name));
  const invoke = (...args) => spawnSync(process.execPath, [cli, ...args, '--project', root, '--json'], { encoding: 'utf8' });
  const run = (...args) => {
    const result = invoke(...args);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  };
  function replace(from, to) {
    const before = read('main.rg').toString('utf8');
    assert.ok(before.includes(from), 'fixture source has the expected expression');
    writeFileSync(path('main.rg'), before.replace(from, to));
  }
  return { root, read, json, invoke, run, replace };
}

function assertBounds(actual, expected) {
  for (const [axis, interval] of actual.entries()) {
    for (const [end, limit] of interval.entries()) {
      assert.ok(Math.abs(limit - expected[axis][end]) < 1e-6, `axis ${axis}: ${actual} differs from ${expected}`);
    }
  }
}

async function loadParts(bytes) {
  const report = await validator.validateBytes(bytes, { uri: 'bridge.glb' });
  assert.equal(report.issues.numErrors + report.issues.numWarnings, 0, JSON.stringify(report.issues.messages));
  const input = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const { scene } = await new GLTFLoader().parseAsync(input, '');
  const parts = new Map();
  scene.updateMatrixWorld(true);
  const point = new Vector3();
  scene.traverse(object => {
    if (!object.isMesh) return;
    const { geometry, material } = object;
    const key = material.userData.riffglassPart;
    assert.equal(geometry.userData.riffglassPart, key);
    const part = parts.get(key) ?? { bounds: new Box3(), triangles: 0, colors: [] };
    const attributes = geometry.getAttribute('position');
    for (let i = 0; i < geometry.index.count; i++) {
      point.fromBufferAttribute(attributes, geometry.index.getX(i)).applyMatrix4(object.matrixWorld);
      part.bounds.expandByPoint(point);
    }
    part.triangles += geometry.index.count / 3;
    part.colors.push(material.color);
    parts.set(key, part);
  });
  return parts;
}

function checkAtlas(png, atlas) {
  assert.equal(png.readUInt32BE(16), atlas.width);
  assert.equal(png.readUInt32BE(20), atlas.height);
  const chunks = [];
  for (let position = 8; position < png.length;) {
    const length = png.readUInt32BE(position);
    if (png.toString('ascii', position + 4, position + 8) === 'IDAT') chunks.push(png.subarray(position + 8, position + 8 + length));
    position += length + 12;
  }
  const raster = inflateSync(Buffer.concat(chunks));
  const stride = atlas.width * 4 + 1;
  const alpha = (x, y) => raster[y * stride + 4 + x * 4];
  assert.equal(raster.length, stride * atlas.height);
  assert.ok([0, atlas.height - 1].every(y => raster[y * stride] === 0));
  assert.deepEqual(atlas.frames.map(frame => frame.angle), [0, 45, 90, 135, 180, 225, 270, 315]);
  for (const { x, y, width, height, pivot } of atlas.frames) {
    assert.deepEqual(pivot, [52, 58]);
    assert.ok(alpha(x + pivot[0], y + pivot[1]) > 0, 'model origin belongs to the rendered sprite');
    for (let column = x; column < x + width; column++) {
      assert.equal(alpha(column, y), 0);
      assert.equal(alpha(column, y + height - 1), 0);
    }
    for (let row = y; row < y + height; row++) {
      assert.equal(alpha(x, row), 0);
      assert.equal(alpha(x + width - 1, row), 0);
    }
  }
}

test('bridge variants keep their deck finish and pass independent glTF, collision, and sprite checks after regeneration', async t => {
  const { root, read, json, run, replace } = fixture(t);
  async function verify(name, parameters) {
    const { span, width, posts } = parameters;
    const checked = run('check', name);
    const [built] = run('build', name);
    const base = built.output.replace(/\.glb$/, '');
    const manifest = json(built.manifest);
    assert.equal(manifest.fingerprint, checked.fingerprint);
    assert.deepEqual(manifest.parameters.map(({ value }) => value), [span, width, posts, '#4da98d']);
    assert.deepEqual(manifest.asset, checked.asset);
    assert.equal(manifest.asset.units, 'meters');
    assert.equal(manifest.asset.pieces, 3 + posts * 2);

    const parts = await loadParts(read(built.output));
    assert.deepEqual([...parts.keys()], ['deck', 'west/rail', 'west/posts', 'east/rail', 'east/posts']);
    assert.equal(parts.get('deck').triangles, 12);
    const expectedColor = new Color('#4da98d');
    for (const color of parts.get('deck').colors) {
      assert.ok(color.toArray().every((channel, i) => Math.abs(channel - expectedColor.toArray()[i]) < 1e-6));
    }
    for (const side of ['east', 'west']) assert.equal(parts.get(`${side}/posts`).triangles, posts * 12);
    const proxy = json(base + '.collision.json');
    const deck = proxy.shapes.find(part => part.part === 'deck');
    assert.deepEqual(deck, { type: 'box', center: [0, 0, 0], size: [width, 0.2, span], part: 'deck' });
    const extents = box => box.min.toArray().map((min, i) => [min, box.max.getComponent(i)]);
    assertBounds(extents(parts.get('deck').bounds), [[-width / 2, width / 2], [-0.1, 0.1], [-span / 2, span / 2]]);
    for (const [key, { bounds }] of parts) {
      const shapes = proxy.shapes.filter(shape => shape.part === key);
      const collision = new Box3();
      for (const { center, size } of shapes) {
        collision.expandByPoint(new Vector3(...center.map((p, axis) => p - size[axis] / 2)));
        collision.expandByPoint(new Vector3(...center.map((p, axis) => p + size[axis] / 2)));
      }
      assertBounds(extents(bounds), extents(collision));
    }
    checkAtlas(read(base + '.atlas.png'), json(base + '.atlas.json'));
    for (const [file, entry] of Object.entries(manifest.outputs)) assert.equal(hash(read(`build/${file}`)), entry.sha256);
    return { built, manifest };
  }

  const creek = await verify('CreekCrossing', { span: 5, width: 2, posts: 6 });
  const canal = await verify('CanalCrossing', { span: 8, width: 2.4, posts: 10 });
  assert.equal(run('build', 'CreekCrossing')[0].cached, true);
  replace('const creekSpan: Length = control(5m', 'const creekSpan: Length = control(7m');
  const updated = await verify('CreekCrossing', { span: 7, width: 2, posts: 6 });
  assert.equal(updated.built.cached, false);
  assert.notEqual(updated.built.fingerprint, creek.built.fingerprint);
  for (const [file, entry] of Object.entries(updated.manifest.outputs)) {
    assert.notEqual(entry.sha256, creek.manifest.outputs[file].sha256);
  }
  assert.equal(run('build', 'CanalCrossing')[0].cached, true);
  assert.deepEqual(json(canal.built.manifest), canal.manifest);

  const studio = projectService(root);
  const inspected = studio.inspect('CreekCrossing');
  assert.deepEqual(inspected.asset.parts.find(part => part.key === 'deck'), { key: 'deck', pieces: 1, colors: ['#4da98d'] });
  const span = inspected.controls.find(control => control.id === 'main.rg#creekSpan');
  assert.equal(span.value, 7);
  assertBounds(inspected.asset.bounds, [[-1, 1], [-0.1, 0.885], [-3.5, 3.5]]);
});

test('reports orphaned material overrides and ambiguous named parts at their source', t => {
  const { read, invoke, run, replace } = fixture(t);
  const [good] = run('build', 'CreekCrossing');
  const published = read(good.manifest);
  replace('namedPart("deck")', 'namedPart("planking")');
  const missing = invoke('build', 'CreekCrossing');
  assert.equal(missing.status, 1);
  const error = JSON.parse(missing.stderr);
  assert.equal(error.code, 'RG430');
  assert.match(error.message, /missing mesh part deck/);
  assert.equal(error.location.file, 'main.rg');
  assert.match(error.notes[0], /planking/);
  assert.deepEqual(read(good.manifest), published);

  replace('side.namespaceParts("east")', 'side.namespaceParts("west")');
  const duplicate = invoke('check', 'CreekCrossing');
  assert.equal(duplicate.status, 1);
  const conflict = JSON.parse(duplicate.stderr);
  assert.equal(conflict.code, 'RG430');
  assert.match(conflict.message, /Repeated mesh part key west\/rail/);
  assert.equal(conflict.location.file, 'main.rg');
});
