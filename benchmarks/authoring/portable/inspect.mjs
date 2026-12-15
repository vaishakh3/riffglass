// Inspect the interchange files independently of their authors. Match the
// spatial lattice and edges of each primitive, not raw exporter vertex IDs.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import validator from 'gltf-validator';
import { AnimationMixer, Box3, Matrix4, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { extents } from './input.mjs';

const tolerance = 1e-4;
export const hash = data => createHash('sha256').update(data).digest('hex');
const digest = obj => hash(JSON.stringify(obj));
const round = n => +n.toFixed(9);

function lattice(part) {
  const points = [], [r, h] = part.size;
  const center = new Vector3(...part.at);
  function ring(y, radius) {
    for (let i = 0; i < 24; i++) {
      const a = Math.PI * i / 12;
      points.push(new Vector3(radius * Math.cos(a), y, radius * Math.sin(a)).add(center));
    }
  }
  if (part.shape === 'box') {
    const [xs, ys, zs] = extents(part);
    for (const x of xs) for (const y of ys) for (const z of zs) points.push(new Vector3(x, y, z));
  } else if (part.shape === 'cylinder') {
    ring(-h / 2, r);
    ring(h / 2, r);
    // Either a cap fan or a triangulated polygon is legitimate.
    return { points: [...points, ...[-h / 2, h / 2].map(y => new Vector3(0, y, 0).add(center))], required: 48 };
  } else {
    for (let i = -5; i <= 5; i++) {
      const b = Math.PI * i / 12;
      ring(r * Math.sin(b), r * Math.cos(b));
    }
    for (const y of [-r, r]) points.push(new Vector3(0, y, 0).add(center));
  }
  return { points, required: points.length };
}

function checkMesh(node, part) {
  const { geometry, material } = node;
  const id = part.id, { points, required } = lattice(part);
  assert.equal('#' + material.color.getHexString(), part.color, id + ' color');
  assert(material.opacity === 1 && !material.transparent && !material.vertexColors && !material.map &&
    Math.abs(material.metalness) < tolerance && Math.abs(material.roughness - 0.36) < tolerance, id + ' material');
  const positions = geometry.getAttribute('position'), indices = geometry.index;
  const count = indices?.count ?? positions.count;
  assert(count > 0 && count <= 60_000 && count % 3 === 0 && positions.count <= 60_000, id + ' triangle budget');
  const edges = new Map(), faces = [], coordinates = [], vertices = new Map(), byIndex = new Map();
  const bounds = new Box3();
  function corner(i) {
    const index = indices ? indices.getX(i) : i;
    if (byIndex.has(index)) return byIndex.get(index);
    // Attribute buffers can contain vertices belonging to other primitives.
    const local = new Vector3().fromBufferAttribute(positions, index);
    const world = local.clone().applyMatrix4(node.matrixWorld);
    const match = points.findIndex(p => p.distanceTo(world) <= tolerance);
    assert(match !== -1, id + ' vertex off lattice ' + world.toArray());
    bounds.expandByPoint(world);
    vertices.set(match, world);
    byIndex.set(index, { match, local, world });
    return byIndex.get(index);
  }
  const center = new Vector3(...part.at);
  for (let i = 0; i < count; i += 3) {
    const triangle = [corner(i), corner(i + 1), corner(i + 2)];
    const [a, b, c] = triangle.map(v => points[v.match]);
    const normal = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    assert(normal.dot(a.clone().sub(center)) > 0, id + ' winding');
    // Convex support planes catch folded surfaces and chords through solids.
    assert(points.every(p => normal.dot(p) <= normal.dot(a) + 1e-8), id + ' interior face');
    const face = triangle.map(v => v.match);
    for (let j = 0; j < 3; j++) {
      const u = face[j], v = face[(j + 1) % 3];
      const key = u + '/' + v;
      assert(!edges.has(key), id + ' duplicate edge');
      edges.set(key, v + '/' + u);
    }
    faces.push(face.sort((x, y) => x - y).join('/'));
    // Blender can permute the same triangles between fresh processes. Use
    // the exact world coordinates of each face, independent of index order.
    coordinates.push(triangle.sort((x, y) => x.match - y.match).flatMap(v => v.world.toArray()).join(','));
  }
  for (const reverse of edges.values()) assert(edges.has(reverse), id + ' open seam');
  for (let i = 0; i < required; i++) assert(vertices.has(i), id + ' missing corner');
  extents(part).forEach(([low, high], i) => {
    assert(Math.abs(bounds.min.getComponent(i) - low) <= tolerance &&
      Math.abs(bounds.max.getComponent(i) - high) <= tolerance, id + ' bounds');
  });
  return { id, node, samples: Array.from(byIndex.values()), triangles: count / 3,
    surface: digest(faces.sort()), geometry: digest(coordinates.sort()) };
}

// Only the trusted adapters' tiny self-contained GLBs are processed here.
// Reject linked assets before the loader or browser sees the file.
export function checkContainer(bytes) {
  assert(bytes.length >= 20 && bytes.length <= 8 * 1024 * 1024 &&
    bytes.readUInt32LE(0) === 0x46546c67 && bytes.readUInt32LE(4) === 2 &&
    bytes.readUInt32LE(8) === bytes.length && bytes.readUInt32LE(16) === 0x4e4f534a, 'Invalid GLB header');
  const doc = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)));
  assert(doc.buffers?.length === 1 && !Object.hasOwn(doc.buffers[0], 'uri') &&
    !doc.images && !doc.textures && !doc.skins && doc.scenes?.length === 1, 'Expected embedded primitive GLB');
  assert((doc.extensionsUsed ?? []).every(ext => ext === 'KHR_lights_punctual'), 'Unexpected GLB extension');
  assert(doc.meshes.every(m => m.primitives.every(p => !p.targets && (p.mode ?? 4) === 4)), 'Only rigid triangles');
  if (doc.animations) {
    const roots = doc.nodes.filter(n => n.name === 'product');
    assert.equal(roots.length, 1, 'Expected one product node');
    assert(doc.animations.some(a => a.channels.some(c => doc.nodes[c.target.node] === roots[0] &&
      c.target.path === 'rotation')), 'Product has no rotation track');
  }
}

export async function inspect(bytes, input, animated) {
  checkContainer(bytes);
  const { issues, info } = await validator.validateBytes(bytes);
  assert.equal(issues.numErrors, 0, JSON.stringify(issues.messages.filter(m => m.severity === 0).slice(0, 3)));
  assert(info.totalTriangleCount > 0 && info.totalTriangleCount <= 20_000, 'Total triangles');
  const { scene, animations } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
  assert.equal(animations.length, animated ? 1 : 0, 'Clip count');
  scene.updateMatrixWorld(true);
  const meshes = [], roots = [];
  scene.traverse(node => {
    if (node.isMesh) meshes.push(node);
    if (node.name === 'product') roots.push(node);
  });
  assert.equal(meshes.length, input.parts.length, 'Unexpected mesh count');
  const entries = input.parts.map(part => {
    const mesh = meshes.find(m => m.material.name === part.id);
    assert(mesh, 'Missing part ' + part.id);
    return checkMesh(mesh, part);
  });
  const triangles = entries.reduce((n, e) => n + e.triangles, 0);
  assert.equal(triangles, info.totalTriangleCount, 'Rendered triangle count');
  const result = {
    bytes: bytes.length, sha256: hash(bytes), triangles,
    errors: issues.numErrors, warnings: issues.numWarnings,
    surface: digest(entries.map(e => [e.id, e.surface])),
    geometry: digest(entries.map(e => [e.id, e.geometry])),
  };
  if (issues.numWarnings) result.warningCodes = issues.messages.filter(m => m.severity === 1).map(m => m.code);
  if (!animated) return result;

  const [root] = roots, [clip] = animations;
  assert.equal(roots.length, 1, 'Expected one product');
  assert(entries.every(e => root.getObjectById(e.node.id)), 'Product must contain all meshes');
  assert.equal(clip.duration, 2, 'Expected two seconds');
  const mixer = new AnimationMixer(scene);
  mixer.clipAction(clip).play();
  const poses = [];
  let matrixError = 0, vertexError = 0;
  const actual = new Vector3(), expected = new Vector3();
  for (let i = 0; i < 48; i++) {
    mixer.setTime(i / 24);
    scene.updateMatrixWorld(true);
    const turn = new Matrix4().makeRotationY(2 * Math.PI * i / 48);
    const values = root.matrixWorld.elements;
    matrixError = Math.max(matrixError, ...values.map((v, j) => Math.abs(v - turn.elements[j])));
    assert(matrixError <= tolerance, 'Unexpected product transform at frame ' + i);
    poses.push(entries.map(e => e.node.matrixWorld.toArray()));
    for (const { node, samples } of entries) {
      for (const { local, world } of samples) {
        actual.copy(local).applyMatrix4(node.matrixWorld);
        expected.copy(world).applyMatrix4(turn);
        vertexError = Math.max(vertexError, actual.distanceTo(expected));
      }
    }
    assert(vertexError <= tolerance, 'Vertex drift at frame ' + i);
  }
  result.motion = { samples: poses.length, sha256: digest(poses),
    maxMatrixError: round(matrixError), maxVertexErrorMetres: round(vertexError) };
  return result;
}

export function checkRevision(reference, edit) {
  for (const key of ['rest', 'turn']) {
    assert.equal(edit[key].geometry, reference[key].geometry, key + ' changed in recolor');
    assert.equal(edit[key].surface, reference[key].surface, key + ' topology changed in recolor');
  }
  assert.equal(edit.turn.motion.sha256, reference.turn.motion.sha256, 'Motion changed in recolor');
  assert.notEqual(edit.mp4.decoded, reference.mp4.decoded, 'Invisible recolor');
}
