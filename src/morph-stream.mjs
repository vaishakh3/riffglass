// A target set lives alongside the rest vertices for as long as the
// original mesh does. No context or GPU resources are shared between
// players. This factory is included only in players that use shapes.
export function createMorphTargets({ stageGeometry, compactSkin, skinBoxes, skinRows, faces }) {
  const layouts = new WeakMap(), prepared = new WeakMap();
  const identity = new Float64Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);
  const fixed = [[0, 1]];
  // Leave room for 65,536 joint matrices and 256 weight records under
  // WebGL2's guaranteed 2048 rows of 256 matrices each. Cap the working
  // set before allocating or indexing any optional target data.
  const limit = 262144;

  function plan(mesh) {
    const names = [...new Set(mesh.flatMap(part => part.shapes?.map(s => s.name) ?? []))];
    if (!names.length || names.length > 8) return;
    let vertices = 0;
    for (const part of mesh) {
      if (part.mirror || part.waves) return;
      if (part.shapes) {
        // Rebuilding flat/smooth normals, or automatic texture coordinates
        // after a move, is a different operation from a glTF target blend.
        if (!part.normals || !part.uvs && (part.fields || part.texture || part.normalMap ||
            part.surfaceMap || part.shadeMap || part.glowMap || part.uvs1)) return;
        const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
        for (const [f, face] of part.polygons.entries()) {
          vertices += face.length;
          if (vertices * names.length > limit) return;
          for (let c = 0; c < face.length; c++) for (let axis = 0; axis < 3; axis++) {
            // Never bypass the language's size limits. Only skip solid()
            // if every legal combination of weights is in range.
            let a = face[c][axis] + part.center[axis], b = a;
            for (const shape of part.shapes) {
              const d = shape.moves[f][c][axis];
              a += Math.min(-d, 2 * d);
              b += Math.max(-d, 2 * d);
            }
            low[axis] = Math.min(low[axis], a);
            high[axis] = Math.max(high[axis], b);
            if (low[axis] < -10000 || high[axis] > 10000 || high[axis] - low[axis] > 1000) return;
          }
        }
      } else {
        for (const face of faces(part)) vertices += face.points.length;
        if (vertices * names.length > limit) return;
      }
    }
    return { names, size: vertices * names.length };
  }
  function layout(mesh) {
    if (!layouts.has(mesh)) layouts.set(mesh, plan(mesh));
    return layouts.get(mesh);
  }

  // Pack one matrix per target and vertex. The three columns are
  // displacements of position, normal and tangent. Missing attributes
  // and targets on other material groups contribute zero.
  function prepare(base, { names, size }, rigid) {
    if (prepared.has(base)) return prepared.get(base);
    const geometry = rigid ? base.map(part => ({ ...part, bind: faces(part).map(face => face.points.map(() => fixed)) })) : base;
    const deltas = new Float32Array(size * 12), stride = names.length * 12;
    const boxes = skinBoxes(geometry), ranges = boxes.map(() => names.map(() =>
      [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]));
    const zero = [0, 0, 0];
    let at = 0, targets;
    const data = compactSkin(stageGeometry(geometry, true, true, {
      deltas, stride,
      part(part) { targets = names.map(name => part.shapes?.find(s => s.name === name)); },
      corner(face, corner, links) {
        for (let i = 0; i < targets.length; i++, at += 12) {
          const target = targets[i], move = target?.moves[face][corner] ?? zero;
          if (target) {
            deltas.set(move, at);
            if (target.normalDeltas) deltas.set(target.normalDeltas[face][corner], at + 4);
            if (target.tangentDeltas) deltas.set(target.tangentDeltas[face][corner], at + 8);
          }
          for (const [joint, weight] of links) if (weight) {
            const bounds = ranges[joint][i];
            for (let k = 0; k < 3; k++) {
              bounds[k] = Math.min(bounds[k], move[k]);
              bounds[k + 3] = Math.max(bounds[k + 3], move[k]);
            }
          }
        }
      },
    }), rigid);
    const table = deltas.slice(0, data.vertices.length / data.stride * stride);
    if (!table.every(Number.isFinite)) throw new Error('A shape offset is outside the renderer range.');
    const drawMesh = Object.defineProperty(geometry.slice(), 'skinBuffers', { value: { ...data, morphed: true } });
    const entry = { table, boxes, ranges, drawMesh };
    prepared.set(base, entry);
    return entry;
  }

  // Position and shape bounds are in bind space. For negative weights
  // the lower and upper endpoints swap. A joint's affine transform is
  // applied only after all the offsets, just as in the vertex programs.
  function shifted({ boxes, ranges }, weights) {
    return boxes.map((box, joint) => {
      const shifted = box.slice();
      for (const [slot, range] of ranges[joint].entries()) {
        const w = weights[slot];
        if (w) for (let k = 0; k < 3; k++) {
          const a = w * range[k], b = w * range[k + 3];
          shifted[k] += Math.min(a, b);
          shifted[k + 3] += Math.max(a, b);
        }
      }
      return shifted;
    });
  }

  // Use the same decision when preparing offline frames on the host.
  // Only these objects can travel as weights instead of changed meshes.
  function select(objects) {
    const chosen = new Map(), seen = new Set();
    let budget = limit;
    for (const object of objects) {
      const { morph, actor } = object;
      if (!morph) continue;
      const info = layout(morph.rest);
      if (!info) continue;
      const motion = actor?.drawPose;
      if (actor && !motion) continue;
      const base = motion?.geometry ?? morph.rest;
      if (!seen.has(base)) {
        if (info.size > budget) continue;
        budget -= info.size;
        seen.add(base);
      }
      chosen.set(object, { info, motion, base });
    }
    return chosen;
  }

  function frame(objects) {
    const tables = new Map(), instances = new Map(), variants = new Map();
    let size = 0, count = 0;
    for (const [object, { info, motion, base }] of select(objects)) {
      const { morph } = object;
      let entry = tables.get(base);
      if (!entry) {
        const data = prepare(base, info, !motion);
        tables.set(base, entry = { ...data, offset: size });
        size += data.table.length / 12;
        count += info.names.length;
      }
      const key = motion ?? base;
      if (!variants.has(key)) variants.set(key, new Map());
      const matches = variants.get(key);
      const id = morph.amounts.join();
      let pose = matches.get(id);
      if (!pose) {
        // The first two vec4s hold eight amounts. The third addresses a
        // shared table, which stays resident across changing expressions.
        const header = Array(12).fill(0);
        for (const [name, amount] of morph.amounts) {
          const index = info.names.indexOf(name);
          if (index >= 0) header[index] = amount;
        }
        header[8] = entry.offset;
        header[9] = info.names.length;
        // A shape without a rig uses the identity only to bound it on
        // the CPU. It has no joint attributes or joint rows on the GPU.
        header[10] = motion ? 0 : 1;
        pose = { header, rigid: !motion, drawMesh: entry.drawMesh, boxes: shifted(entry, header),
          rows: motion ? skinRows(motion) : identity };
        matches.set(id, pose);
      }
      instances.set(object, pose);
    }
    if (size) return { tables: Array.from(tables.values(), entry => entry.table),
      instances, size, count };
  }
  return { frame, select, layout, limit };
}
