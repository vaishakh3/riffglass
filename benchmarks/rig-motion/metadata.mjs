import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import validator from 'gltf-validator';

const list = value => Array.isArray(value) ? value : [];
const message = error => error?.message ?? String(error);

// Both exporters use one embedded buffer and dense scalar animation inputs.
// Read the actual times, independently of accessor bounds and playback extras.
function unpack(bytes) {
  const end = 20 + bytes.readUInt32LE(12);
  if (bytes.readUInt32LE(0) !== 0x46546c67 || bytes.readUInt32LE(16) !== 0x4e4f534a ||
      end + 8 > bytes.length || bytes.readUInt32LE(end + 4) !== 0x004e4942) {
    throw new Error('Expected GLB with JSON and BIN chunks');
  }
  const doc = JSON.parse(bytes.subarray(20, end));
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new Error('Expected glTF document');
  const bin = bytes.subarray(end + 8, end + 8 + bytes.readUInt32LE(end));
  function scalars(index) {
    const a = doc.accessors?.[index], view = doc.bufferViews?.[a?.bufferView];
    if (a?.type !== 'SCALAR' || a.componentType !== 5126 || a.sparse || view?.buffer !== 0 ||
        view.byteStride || !Number.isInteger(a.count) || a.count < 1) {
      throw new Error('Expected a dense float scalar accessor at ' + index);
    }
    const start = (view.byteOffset ?? 0) + (a.byteOffset ?? 0);
    if (!Number.isInteger(start) || start < 0 || (a.byteOffset ?? 0) + 4 * a.count > view.byteLength ||
        start + 4 * a.count > bin.length) {
      throw new Error('Truncated animation accessor ' + index);
    }
    const values = Array.from({ length: a.count }, (_, i) => bin.readFloatLE(start + i * 4));
    if (!values.every(Number.isFinite)) throw new Error('Nonfinite animation accessor ' + index);
    return values;
  }
  return { doc, scalars };
}

// glTF packs all weights at each key together. Cubic keys store three such
// rows (incoming slope, value, outgoing slope), with slopes per second.
function weightAt(time, keys, values, width, slot, interpolation) {
  const cubic = interpolation === 'CUBICSPLINE';
  const rows = cubic ? 3 : 1;
  if (values.length !== keys.length * rows * width) throw new Error('Wrong morph weight count');
  const read = (i, offset = 0) => values[(i * rows + Number(cubic) + offset) * width + slot];
  const j = keys.findIndex(t => t > time);
  if (j <= 0) return read(j === 0 ? 0 : keys.length - 1);
  const i = j - 1;
  if (interpolation === 'STEP') return read(i);
  const dt = keys[j] - keys[i], t = (time - keys[i]) / dt;
  if (!cubic) return read(i) * (1 - t) + read(j) * t;
  const s = t * t * (3 - 2 * t);
  return (1 - s) * read(i) + s * read(j) +
    dt * t * (1 - t) * ((1 - t) * read(i, 1) - t * read(j, -1));
}

function inspectClip({ doc, scalars }, expected, { name, period }) {
  const errors = [], tracks = [];
  const found = list(doc.animations).filter(a => a?.name === name);
  if (found.length !== 1) errors.push('Expected one clip called ' + name + ', found ' + found.length);
  const animation = found[0];
  const joints = list(doc.skins?.[0]?.joints);
  for (const channel of list(animation?.channels)) {
    try {
      const { node, path } = channel.target;
      const target = doc.nodes[node];
      const { input, output, interpolation = 'LINEAR' } = animation.samplers[channel.sampler];
      const keys = scalars(input);
      if (keys.some((t, i) => t < 0 || i > 0 && t <= keys[i - 1])) throw new Error('Invalid key times');
      const track = { node: target.name ?? null, joint: joints.includes(node), path, interpolation,
        count: keys.length, firstMs: keys[0] * 1000, lastMs: keys.at(-1) * 1000,
        timesSha256: createHash('sha256').update(JSON.stringify(keys)).digest('hex') };
      tracks.push(track);
      if (path === 'weights' && target.skin === 0) {
        const shapes = list(doc.meshes[target.mesh].extras?.targetNames);
        const index = shapes.indexOf('open');
        if (index >= 0) track.openAt500 = weightAt(0.5, keys, scalars(output), shapes.length, index, interpolation);
      }
    } catch (error) {
      errors.push('Animation channel: ' + message(error));
    }
  }
  const actual = tracks.length ? tracks.reduce((end, t) => Math.max(end, t.lastMs), 0) : null;
  if (actual === null || Math.abs(actual - period) > 0.01) errors.push('Expected duration ' + period + ' ms, got ' + actual);
  const result = { name, period: actual, tracks, errors };
  if (expected.shapes.includes('open')) {
    const joint = expected.name === 'Chime' ? 'hinge' : 'bend';
    if (!tracks.some(t => t.joint && t.path === 'rotation' && t.node === joint)) {
      errors.push('Missing joint rotation channel on ' + joint);
    }
    const weights = tracks.filter(t => t.openAt500 !== undefined);
    result.openAt500 = weights[0]?.openAt500 ?? null;
    if (weights.length !== 1) errors.push('Expected one open weights channel');
    if (weights.some(t => Math.abs(t.openAt500 - 0.8) > 0.001)) errors.push('Expected open = 0.8 at 500 ms');
  }
  return { ...result, pass: !errors.length };
}

function inspectRig(doc, expected, errors) {
  const skins = list(doc.skins);
  const joints = list(skins[0]?.joints);
  if (skins.length !== 1) errors.push('Expected one skin, got ' + skins.length);
  if (joints.length !== expected.joints) errors.push('Expected ' + expected.joints + ' joints, got ' + joints.length);
  const parents = new Map();
  list(doc.nodes).forEach((node, i) => {
    for (const child of list(node?.children)) parents.set(child, i);
  });
  // A non-joint armature or transform holder is not a parent bone.
  const rig = joints.map(index => {
    const seen = new Set([index]);
    let parent = parents.get(index);
    while (parent !== undefined && !joints.includes(parent) && !seen.has(parent)) {
      seen.add(parent);
      parent = parents.get(parent);
    }
    return { name: doc.nodes?.[index]?.name ?? null, parent: doc.nodes?.[parent]?.name ?? null };
  });
  for (const joint of expected.rig) {
    const found = rig.filter(j => j.name === joint.name);
    if (found.length !== 1) errors.push('Expected one joint called ' + joint.name + ', found ' + found.length);
    else if (found[0].parent !== joint.parent) {
      errors.push('Expected parent of ' + joint.name + ' to be ' + joint.parent + ', got ' + found[0].parent);
    }
  }
  return { skins: skins.length, joints: joints.length, rig };
}

function inspectMeshes(doc, expected, errors) {
  const materials = list(doc.materials).map(m => m?.name ?? null);
  const used = new Set(), primitives = [], shapes = new Set(), morphDefaults = [];
  let triangles = 0;
  for (const node of list(doc.nodes)) {
    if (node?.mesh === undefined) continue;
    if (node.skin !== 0) errors.push('Mesh ' + node.mesh + ' is not bound to skin 0');
    const mesh = doc.meshes?.[node.mesh];
    const names = list(mesh?.extras?.targetNames);
    for (const name of names) shapes.add(name);
    if (names.length) morphDefaults.push({ mesh: node.mesh, meshWeights: mesh.weights ?? null, nodeWeights: node.weights ?? null });
    for (const p of list(mesh?.primitives)) {
      const indices = doc.accessors?.[p?.indices];
      const targets = list(p?.targets);
      if ((p?.mode ?? 4) !== 4 || indices?.type !== 'SCALAR' || !Number.isInteger(indices.count) ||
          indices.count < 3 || indices.count % 3) errors.push('Expected indexed triangles in primitive ' + primitives.length);
      else triangles += indices.count / 3;
      if (targets.length !== expected.shapes.length || names.length !== targets.length ||
          expected.shapes.some(name => !names.includes(name))) errors.push('Wrong morph targets in primitive ' + primitives.length);
      if (p?.material !== undefined) used.add(p.material);
      primitives.push({ mesh: node.mesh, indices: indices?.count ?? null, material: p?.material ?? null,
        targets: targets.map(t => Object.keys(t ?? {})) });
    }
  }
  if (triangles !== expected.triangles) errors.push('Expected ' + expected.triangles + ' triangles, got ' + triangles);
  return { triangles, primitives, shapes: [...shapes], morphDefaults, materials, materialSlots: used.size,
    usedMaterials: [...used].map(i => materials[i] ?? null) };
}

// Keep each extra on its original kind of owner. In particular, a part tag
// on a material does not replace one lost from a mesh primitive.
function extrasOf(doc) {
  const extras = [];
  function collect(owner, object) {
    if (object?.extras === undefined) return;
    if (object.extras && typeof object.extras === 'object' && !Array.isArray(object.extras)) {
      for (const [key, value] of Object.entries(object.extras)) extras.push({ owner, key, value });
    } else extras.push({ owner, key: null, value: object.extras });
  }
  collect('document', doc);
  collect('asset', doc.asset);
  for (const [kind, table] of Object.entries(doc)) {
    list(table).forEach((item, index) => {
      // Blender may rename the model mesh and disambiguate duplicate material names.
      const part = kind === 'materials' ? item?.extras?.riffglassPart : undefined;
      collect(kind + '/' + (kind === 'meshes' ? index : part ?? item?.name ?? index), item);
      list(item?.primitives).forEach((p, i) => {
        const owner = p?.extras?.riffglassPart ?? doc.materials?.[p?.material]?.name ?? i;
        collect('primitives/' + owner, p);
      });
    });
  }
  return extras;
}

// Repeated names occur when two materials paint different areas of one part.
function missing(before, after) {
  const remaining = after.slice();
  return before.filter(item => {
    const index = remaining.findIndex(other => isDeepStrictEqual(item, other));
    if (index < 0) return true;
    remaining.splice(index, 1);
    return false;
  });
}

// Match by logical channel, allowing the skinned mesh node itself to be renamed.
function changes(before, after) {
  const indexed = file => new Map(file.clips.flatMap(clip => clip.tracks.map(t => {
    const node = t.path === 'weights' ? 'mesh' : t.node;
    return [clip.name + '/' + node + '/' + t.path, t];
  })));
  const a = indexed(before), b = indexed(after);
  return { lostExtras: missing(before.extras, after.extras),
    removedExtensions: missing(before.extensionsUsed, after.extensionsUsed),
    missingMaterials: missing(before.usedMaterials, after.usedMaterials),
    missingMaterialSlots: Math.max(0, before.materialSlots - after.materialSlots),
    addedTracks: [...b.keys()].filter(id => !a.has(id)),
    removedTracks: [...a.keys()].filter(id => !b.has(id)),
    resampledTracks: [...a.keys()].filter(id => b.has(id) && a.get(id).timesSha256 !== b.get(id).timesSha256),
    changedInterpolation: [...a.keys()].filter(id => b.has(id) && a.get(id).interpolation !== b.get(id).interpolation) };
}

// File errors apply to all readings of this GLB. Clip errors stay local, so
// one bad action cannot hide an independent measurement of another action.
export async function inspectGlb(bytes, expected, native) {
  const fileErrors = [];
  const result = { fileErrors, warnings: [], validator: validator.version() };
  try {
    const { issues } = await validator.validateBytes(bytes, { format: 'glb', maxIssues: 0, writeTimestamp: false });
    result.warnings = issues.messages.filter(m => m.severity === 1);
    result.validatorErrors = issues.messages.filter(m => m.severity === 0);
    if (issues.numErrors) fileErrors.push('Khronos validator reported ' + issues.numErrors + ' errors');
    if (issues.truncated || result.warnings.length !== issues.numWarnings) fileErrors.push('Incomplete Khronos report');
  } catch (error) {
    fileErrors.push('Khronos validator: ' + message(error));
  }
  let glb = { doc: {} };
  try {
    glb = unpack(bytes);
    const { doc } = glb;
    result.asset = doc.asset;
    result.extensionsUsed = list(doc.extensionsUsed);
    result.extras = extrasOf(doc);
    Object.assign(result, inspectRig(doc, expected, fileErrors), inspectMeshes(doc, expected, fileErrors));
    result.clipNames = list(doc.animations).map(a => a?.name ?? null);
    for (const name of result.clipNames) {
      if (!expected.clips.some(c => c.name === name)) fileErrors.push('Unexpected clip ' + name);
    }
  } catch (error) {
    fileErrors.push('GLB metadata: ' + message(error));
  }
  result.clips = expected.clips.map(clip => {
    try {
      return inspectClip(glb, expected, clip);
    } catch (error) {
      return { name: clip.name, period: null, tracks: [], pass: false, errors: [message(error)] };
    }
  });
  if (native?.usedMaterials && result.usedMaterials) result.changes = changes(native, result);
  result.errors = [...fileErrors, ...result.clips.flatMap(c => c.errors.map(error => c.name + ': ' + error))];
  result.pass = !result.errors.length;
  return result;
}
