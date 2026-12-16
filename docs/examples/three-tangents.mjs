// For trusted Riffglass GLBs loaded with Three.js r187 (MIT, three.js authors).
// The application supplies Three.js. Run once before drawing, then call the
// returned updater after the mixer changes the weights and before rendering.
import { BufferAttribute, DynamicDrawUsage } from 'three';

export async function morphTangents({ scene, parser }, { attach = true } = {}) {
  function check(ok, why) {
    if (!ok) throw new Error('Riffglass tangent morphs: ' + why);
  }
  const { json } = parser;
  const parts = [], uses = new Map(), outputs = new Map();
  let budget = 16 * 1024 * 1024; // 64 MiB of float32 targets and output, counted per draw.
  scene.traverse(mesh => {
    if (!mesh.isMesh) return;
    const geometry = mesh.geometry;
    uses.set(geometry, (uses.get(geometry) ?? 0) + 1);
    const id = parser.associations.get(mesh);
    const primitive = json.meshes?.[id?.meshes]?.primitives?.[id?.primitives];
    check(primitive, 'missing glTF primitive association');
    const { targets } = primitive;
    if (!targets?.some(t => t.TANGENT !== undefined)) return;
    check(Number.isInteger(primitive.attributes.TANGENT), 'missing base tangent accessor');
    check(!geometry.morphAttributes.tangent, 'loader already provides tangent targets');
    check(!mesh.isInstancedMesh && geometry.morphTargetsRelative && targets.length <= 8 &&
      mesh.morphTargetInfluences?.length === targets.length, 'expected up to eight relative targets and matching weights');
    const base = geometry.attributes.tangent;
    check(base?.isBufferAttribute && base.itemSize === 4 && base.count === geometry.attributes.position.count &&
      (base.normalized ? base.array instanceof Int8Array || base.array instanceof Int16Array : base.array instanceof Float32Array),
      'expected one base tangent per position');
    budget -= base.count * (4 + 3 * targets.filter(t => t.TANGENT !== undefined).length);
    check(budget >= 0, 'tangent data exceeds 64 MiB');
    parts.push({ mesh, base, primitive });
  });

  // Validate before touching any geometry. r187 skips the tangent targets in
  // addMorphTargets, but its accessor cache can still decode their VEC3 data.
  for (const part of parts) {
    const { base, primitive, mesh } = part;
    check(json.buffers?.length === 1 && json.buffers[0].uri === undefined, 'expected an embedded buffer');
    const original = await parser.getDependency('accessor', primitive.attributes.TANGENT);
    check(base === original, 'base tangent already replaced');
    for (let i = 0; i < base.count; i++) {
      const length = Math.hypot(base.getX(i), base.getY(i), base.getZ(i));
      check(length > 0 && Number.isFinite(length) && Math.abs(base.getW(i)) === 1, 'invalid base tangent or handedness');
    }
    part.deltas = await Promise.all(primitive.targets.map(async ({ TANGENT: id }) => {
      if (id === undefined) return;
      const a = Number.isInteger(id) && json.accessors[id];
      const v = a && json.bufferViews[a.bufferView];
      check(v && v.buffer === 0 && !v.extensions && !v.byteStride && v.byteLength === base.count * 12 &&
        !a.byteOffset && !a.sparse && !a.normalized && a.type === 'VEC3' && a.componentType === 5126 &&
        a.count === base.count, 'expected one tightly packed float32 tangent offset per position');
      const delta = await parser.getDependency('accessor', id);
      check(delta.array instanceof Float32Array && delta.array.length === 3 * base.count &&
        delta.array.every(Number.isFinite), 'invalid tangent offset');
      return delta.array;
    }));
    part.previous = [];
    outputs.set(mesh, new BufferAttribute(new Float32Array(4 * base.count), 4).setUsage(DynamicDrawUsage));
  }

  function update() {
    for (const { mesh, deltas } of parts) {
      const weights = mesh.morphTargetInfluences;
      check(weights?.length === deltas.length && deltas.every((_, i) =>
        Number.isFinite(weights[i]) && Number.isFinite(Math.fround(weights[i]))), 'expected finite float32 weights');
    }
    for (const { mesh, base, deltas, previous } of parts) {
      const weights = mesh.morphTargetInfluences;
      if (deltas.every((d, j) => !d || weights[j] === previous[j])) continue;
      const result = outputs.get(mesh);
      for (let i = 0; i < base.count; i++) {
        let x = base.getX(i), y = base.getY(i), z = base.getZ(i);
        for (let j = 0; j < deltas.length; j++) {
          const d = deltas[j], w = weights[j];
          if (!d || !w) continue;
          x += w * d[3 * i];
          y += w * d[3 * i + 1];
          z += w * d[3 * i + 2];
        }
        // Normalize once in bind space. A collapsed sum keeps its rest
        // direction, as in Riffglass. Three applies the skeleton afterward.
        const length = Math.hypot(x, y, z), hand = base.getW(i);
        if (length > 1e-12) result.setXYZW(i, x / length, y / length, z / length, hand);
        else result.setXYZW(i, base.getX(i), base.getY(i), base.getZ(i), hand);
      }
      result.needsUpdate = true;
      for (let j = 0; j < weights.length; j++) previous[j] = weights[j];
    }
    return outputs;
  }

  update();
  if (attach) for (const [mesh, attribute] of outputs) {
    // Two actors may share one geometry but use different weights. Distinct
    // draw groups can also share the same original tangent attribute.
    const source = mesh.geometry;
    if (uses.get(source) > 1) {
      uses.set(source, uses.get(source) - 1);
      mesh.geometry = source.clone();
    }
    mesh.geometry.setAttribute('tangent', attribute);
  }
  return update;
}
