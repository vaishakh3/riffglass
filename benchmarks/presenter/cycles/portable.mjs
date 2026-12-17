// CPU-only presenter interchange check. Run with --expose-gc and a 1768 MiB old heap.
// Arguments: the editable Mira project directory and, optionally, sample.mjs output.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { takeDigest } from './take.mjs';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AnimationMixer, LoopOnce, Matrix4, Quaternion, REVISION, Vector3, Vector4 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { openProject } from '../../../src/api.mjs';
import { pngPixels } from '../../../src/png-input.mjs';

const args = process.argv.slice(2);
const mapped = args.at(-1) === '--normal-map';
if (mapped) args.pop();
const peaks = args.at(-1) === '--joint-peaks';
if (peaks) args.pop();
const replay = args.at(-1) === '--replay';
if (replay) args.pop();
const [project, capture] = args;
assert.ok(project && args.length <= 2 && (!replay || (capture && !peaks && !mapped)),
  'Expected PROJECT [CAPTURE] [--joint-peaks] [--normal-map] or PROJECT CAPTURE --replay');
const film = replay ? { frames: 120, fps: 24, seconds: 5 } : openProject(resolve(project)).film('Mira');
const report = JSON.parse(readFileSync(resolve(project, 'performance.json')));
function peakFrames() {
  const frames = new Set();
  for (const joint of [report.labiodental, report.tongueLift]) {
    const keys = joint?.pitchFrames?.filter(([i]) => i < film.frames) ?? [];
    const peak = Math.max(0, ...keys.map(([, angle]) => Math.abs(angle)));
    const matches = keys.filter(([, angle]) => Math.abs(angle) === peak);
    if (peak) frames.add(matches[Math.floor(matches.length / 2)][0]);
  }
  assert.ok(frames.size, 'No active lip or tongue joint');
  return [...frames];
}
const frames = peaks ? peakFrames() : [...new Set([0, report.lipContact?.widestOpening?.frame ?? 14,
  report.closedLipFrames[0] ?? 27, report.fullBlinkFrames[0] ?? 40, 104, 119])];
let width = 540, height = 960;

function animation() {
  if (!capture) return film.animationGlb({ width, height, motionKeys: true });
  const bytes = readFileSync(capture), end = bytes.indexOf(10);
  const meta = JSON.parse(bytes.toString('utf8', 0, end));
  assert.deepEqual([meta.name, meta.frames, meta.fps, meta.subdivisions], ['Mira', film.frames, film.fps, 1]);
  assert.equal(meta.take, takeDigest(project), 'Wrong capture for this take');
  ({ width, height } = meta);
  return bytes.subarray(end + 1);
}

// Direct indexed reference, independent of Three.js loading. Mira exports tightly
// packed float vectors and unsigned indices. SDK freezes have root-level actors.
function read(bytes) {
  const data = Uint8Array.from(bytes).buffer;
  const length = new DataView(data).getUint32(12, true);
  const json = JSON.parse(Buffer.from(data, 20, length).toString());
  function accessor(id) {
    const a = json.accessors[id], view = json.bufferViews[a.bufferView];
    const Type = { 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }[a.componentType];
    const size = { SCALAR: 1, VEC3: 3, VEC4: 4 }[a.type];
    assert.ok(Type && size && !view.byteStride && !a.sparse);
    return new Type(data, 28+length+(view.byteOffset ?? 0)+(a.byteOffset ?? 0), size*a.count);
  }
  return { data, json, accessor };
}

// Supply the browser PNG decoder missing from Node. No loader extensions.
globalThis.self ??= globalThis;
globalThis.createImageBitmap ??= async blob => {
  const bytes = Buffer.from(await blob.arrayBuffer());
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
  const data = pngPixels(bytes, width, height);
  assert.ok(data, 'Invalid embedded PNG');
  return { width, height, data };
};

const file = read(animation());
const { scene, animations, parser } = await new GLTFLoader().parseAsync(file.data, '');
assert.equal(animations.length, 1);
const [clip] = animations;
assert.equal(clip.name, 'Mira');
assert.equal(clip.duration, film.seconds);
const mixer = new AnimationMixer(scene);
const action = mixer.clipAction(clip).setLoop(LoopOnce, 1).play();

const meshes = new Map(), skins = {}, shapes = {}, tangentTargets = {};
const key = (name, p) => name + '/' + p.extras.riffglassPart;
scene.traverse(mesh => {
  if (!mesh.isMesh) return;
  const id = parser.associations.get(mesh);
  const model = file.json.meshes[id.meshes], p = model.primitives[id.primitives];
  const name = key(model.name, p);
  assert.ok(!meshes.has(name) && mesh.geometry.index, name);
  meshes.set(name, mesh);
  const skin = file.json.skins.find(s => s.name === model.name);
  assert.equal(!!mesh.isSkinnedMesh, !!skin, name);
  if (skin) {
    const bones = mesh.skeleton.bones.map(b => b.name);
    assert.deepEqual(bones, skin.joints.map(j => file.json.nodes[j].name));
    skins[model.name] = bones;
  }
  const names = model.extras?.targetNames ?? [];
  if (names.length) {
    assert.deepEqual(names, Object.keys(mesh.morphTargetDictionary));
    assert.equal(mesh.geometry.morphAttributes.position.length, names.length);
    assert.equal(mesh.geometry.morphAttributes.normal.length, names.length);
    assert.ok(mesh.geometry.morphTargetsRelative);
    shapes[model.name] = names;
  }
  assert.equal(!!mesh.geometry.attributes.tangent, p.attributes.TANGENT !== undefined, name);
  const exported = p.targets?.filter(t => t.TANGENT !== undefined).length ?? 0;
  if (exported) tangentTargets[name] = { exported, loaded: mesh.geometry.morphAttributes.tangent?.length ?? 0 };
});

// Optional buffers stay detached from the stock loader's geometry.
const inspect = mapped ? await import('./normal-map.mjs').then(m => m.normalMapAudit({ scene, parser })) : undefined;

// Three exposes a posed-position method. For the other directions, combine
// only attributes the loader kept, then use its bone transform with w=0.
// This evaluates CPU data, not pixels from a GPU shader.
const vec = new Vector3(), delta = new Vector3(), direction = new Vector4();
function axis(mesh, index, name, assisted) {
  const { attributes, morphAttributes } = mesh.geometry;
  vec.fromBufferAttribute(assisted ?? attributes[name], index);
  const targets = morphAttributes[name];
  if (targets) for (let i = 0; i < targets.length; i++) {
    vec.addScaledVector(delta.fromBufferAttribute(targets[i], index), mesh.morphTargetInfluences[i]);
  }
  direction.set(vec.x, vec.y, vec.z, 0);
  if (mesh.isSkinnedMesh) mesh.applyBoneTransform(index, direction);
  direction.applyMatrix4(mesh.matrixWorld);
  return vec.set(direction.x, direction.y, direction.z).normalize();
}

function compare(frame) {
  mixer.setTime(frame / film.fps);
  scene.updateMatrixWorld(true);
  const reference = read(film.frameGlb(frame, width, height));
  const seen = new Set(), expected = new Map();
  const source = file.json.animations[0];
  for (const channel of source.channels) {
    if (channel.target.path !== 'weights') continue;
    const model = file.json.meshes[file.json.nodes[channel.target.node].mesh];
    const n = model.extras.targetNames.length;
    // motionKeys adds off-frame keys. Use the actual sampler clock.
    const { input, output } = source.samplers[channel.sampler];
    const at = file.accessor(input).indexOf(Math.fround(frame / film.fps));
    assert.ok(at >= 0, 'Missing frame-start sample');
    expected.set(model.name, file.accessor(output).subarray(n * at, n * (at + 1)));
  }
  const ref = new Vector3(), point = new Vector3();
  let corners = 0, maxMetres = 0, maxNormalVector = 0, maxWeight = 0;
  const tangents = {};
  const maps = inspect?.(reference.json, width, height, axis);
  for (const node of reference.json.nodes) {
    if (node.mesh === undefined) continue;
    assert.ok(node.skin === undefined && !node.matrix && reference.json.scenes[0].nodes.includes(reference.json.nodes.indexOf(node)));
    const world = new Matrix4().compose(new Vector3(...node.translation), new Quaternion(...node.rotation), new Vector3(...node.scale));
    for (const p of reference.json.meshes[node.mesh].primitives) {
      const name = key(node.name, p), mesh = meshes.get(name);
      assert.ok(mesh && !seen.has(name), name);
      seen.add(name);
      const indices = reference.accessor(p.indices), base = p.attributes;
      const pos = reference.accessor(base.POSITION), normal = reference.accessor(base.NORMAL);
      const tangent = base.TANGENT === undefined ? null : reference.accessor(base.TANGENT);
      const geometry = mesh.geometry;
      assert.equal(geometry.index.count, indices.length, name);
      assert.equal(!!geometry.attributes.tangent, !!tangent, name);
      if (expected.has(node.name)) {
        expected.get(node.name).forEach((w, i) => {
          maxWeight = Math.max(maxWeight, Math.abs(w - mesh.morphTargetInfluences[i]));
        });
      }
      const group = tangentTargets[name] ? name : 'other';
      for (let k = 0; k < indices.length; k++) {
        const i = geometry.index.getX(k), j = indices[k];
        mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld);
        maxMetres = Math.max(maxMetres, point.distanceTo(ref.fromArray(pos, j*3).applyMatrix4(world)));
        maxNormalVector = Math.max(maxNormalVector,
          axis(mesh, i, 'normal').distanceTo(ref.fromArray(normal, j*3).transformDirection(world)));
        if (tangent) {
          const t = tangents[group] ??= { corners: 0, maxDegrees: 0, overOneDegree: 0, signChanges: 0 };
          const angle = axis(mesh, i, 'tangent').angleTo(ref.fromArray(tangent, j*4).transformDirection(world))*180/Math.PI;
          t.maxDegrees = Math.max(t.maxDegrees, angle);
          if (angle > 1) t.overOneDegree++;
          if (geometry.attributes.tangent.getW(i) !== tangent[j*4+3]) t.signChanges++;
          t.corners++;
        }
      }
      maps?.add(name, mesh, indices, world, pos, normal, tangent);
      corners += indices.length;
    }
  }
  assert.equal(seen.size, meshes.size);
  assert.ok(corners && maxMetres < .0001, 'Position error in metres: ' + maxMetres);
  assert.ok(maxNormalVector < .0001, 'Normal error: ' + maxNormalVector);
  assert.ok(maxWeight < .00002, 'Shape weight error: ' + maxWeight);
  return { frame, corners, maxMetres, maxNormalVector, maxWeight, tangents, ...(maps && { normalMaps: maps.report() }) };
}

if (replay) {
  const { replay: check } = await import('./replay.mjs');
  const alignment = readFileSync(resolve(project, 'speech.json'));
  const result = await check({ file, scene, parser, clip, mixer, action, report, alignment, meshes });
  console.log(JSON.stringify({ revision: REVISION, parts: meshes.size, ...result }, null, 2));
} else {
  const samples = [];
  for (const frame of frames) {
    globalThis.gc?.();
    samples.push(compare(frame));
    console.error('Checked',frame,'peak MiB',Math.ceil(process.resourceUsage().maxRSS/1024));
  }
  // Hash the GLB payload alone, exactly as in --replay.
  const glb = mapped ? createHash('sha256').update(new Uint8Array(file.data)).digest('hex') : undefined;
  console.log(JSON.stringify({ revision: REVISION, parts: meshes.size, glb, skins, shapes, tangentTargets, samples }, null, 2));
}
