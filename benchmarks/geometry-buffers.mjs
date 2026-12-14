// Count bytes, not elapsed time. Include every unique mesh before culling,
// regardless of visibility. Regenerate the two game recordings in scratch.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { graphics } from '../src/artifacts.mjs';
import { capture } from '../src/jobs.mjs';
import { core, loadProject } from '../src/project.mjs';

const examples = join(import.meta.dirname, '..', 'docs', 'examples');
const inputs = [
  ['vesper', 'Vesper', 2.75],
  ['counterlight', 'Counterlight', 5],
  ['pelagic', 'Homewater', 4, 'Pelagic', 'call.json', 'takes/call.take'],
  ['rimepost', 'FirstLight', 8, 'Rimepost', 'route.json', 'takes/sunrise.take'],
];

function stream({ indices, vertices, stride }) {
  // Compare raw words including signed zero and packed joint indices.
  const corners = new Uint32Array(indices.length * stride);
  const words = new Uint32Array(vertices.buffer, vertices.byteOffset, vertices.length);
  for (let i = 0; i < indices.length; i++) {
    const at = indices[i] * stride;
    assert.ok(at + stride <= words.length);
    corners.set(words.subarray(at, at + stride), i * stride);
  }
  return corners;
}

function measure(objects) {
  const live = graphics.stageSkins()(objects).objects;
  const unique = new Set();
  const digest = createHash('sha256');
  const totals = () => ({ vertices: 0, vertexBytes: 0, indexBytes: 0, bytes: 0 });
  const previous = totals(), current = totals();
  let triangles = 0, short = 0;
  function add(result, { vertices, indices, stride }) {
    result.vertices += vertices.length / stride;
    result.vertexBytes += vertices.byteLength;
    result.indexBytes += indices.byteLength;
    result.bytes = result.vertexBytes + result.indexBytes;
  }
  for (const node of live) {
    const mesh = node.instance?.mesh ?? node.mesh;
    if (unique.has(mesh)) continue;
    unique.add(mesh);
    const skin = Boolean(node.jointBase);
    const next = graphics.drawBuffers(mesh, skin);
    // The previous layout already shared skinned and morph vertices.
    const old = skin ? { ...next, indices: Uint32Array.from(next.indices) } : graphics.stageGeometry(mesh);
    const corners = stream(next);
    assert.deepEqual(corners, stream(old));
    assert.deepEqual(next.ranges, old.ranges);
    assert.equal(next.shadowSolid, old.shadowSolid);
    assert.equal(next.solid, old.solid);
    digest.update(corners);
    add(previous, old);
    add(current, next);
    if (next.indices.BYTES_PER_ELEMENT === 2) short++;
    triangles += next.indices.length / 3;
  }
  assert.ok(current.bytes < previous.bytes);
  return { instances: live.length, meshes: unique.size, short, triangles,
    expandedSHA256: digest.digest('hex'), previous, current };
}

const rows = [];
for (const [name, film, seconds, game, script, output] of inputs) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-buffers-'));
  const example = join(examples, name);
  try {
    for (const file of readdirSync(example)) {
      if (/\.(rg|json)$/.test(file)) copyFileSync(join(example, file), join(root, file));
    }
    if (game) capture(loadProject(root), game, output, undefined, script);
    const project = loadProject(root);
    const timeline = core.timeline(project.plan(project.target(film)).value);
    const scene = timeline.sample(core.decimal(seconds));
    rows.push({ film, seconds, ...measure(scene.objects) });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
console.log(JSON.stringify(rows, null, 2));
