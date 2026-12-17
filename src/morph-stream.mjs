// A target set lives alongside the rest vertices for as long as the
// original mesh does. No context or GPU resources are shared between
// players. This factory is included only in players that use shapes.
export function createMorphTargets({ stageGeometry, compactSkin, skinBoxes, skinRows, skinVolume, faces }) {
  const layouts = new WeakMap(), prepared = new WeakMap();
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

  // For a single offset, the columns of a matrix hold position, normal
  // and tangent. For larger sets transpose the table when it saves space.
  // Each matrix then maps four weights to one XYZ vector. Zero padding
  // handles partial groups and missing target channels across parts.
  function prepare(base, { names, size }, rigid) {
    if (prepared.has(base)) return prepared.get(base);
    const geometry = rigid ? base.map(part => ({ ...part, bind: faces(part).map(face => face.points.map(() => fixed)) })) : base;
    const groups = Math.ceil(names.length / 4);
    let axes = 1;
    for (const part of base) for (const target of part.shapes ?? []) {
      if (target.tangentDeltas) axes = 3;
      else if (target.normalDeltas && axes < 2) axes = 2;
    }
    if (names.length <= 2 || groups * axes >= names.length) axes = 0;
    const stride = 12 * (axes ? groups * axes : names.length);
    const deltas = new Float32Array(size / names.length * stride);
    function write(offset, vector, step) {
      for (let k = 0; k < 3; k++) deltas[offset + k * step] = vector[k];
    }
    const boxes = skinBoxes(geometry), ranges = boxes.map(() => names.map(() =>
      [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]));
    const zero = [0, 0, 0];
    let at = 0, targets;
    const data = compactSkin(stageGeometry(geometry, true, true, {
      deltas, stride,
      part(part) { targets = names.map(name => part.shapes?.find(s => s.name === name)); },
      corner(face, corner, links) {
        for (let i = 0; i < targets.length; i++) {
          const target = targets[i], move = target?.moves[face][corner] ?? zero;
          if (target) {
            const offset = at + (axes ? (i >> 2) * axes * 12 + (i & 3) : i * 12);
            const step = axes ? 4 : 1, next = axes ? 12 : 4;
            write(offset, move, step);
            if (target.normalDeltas) write(offset + next, target.normalDeltas[face][corner], step);
            if (target.tangentDeltas) write(offset + 2 * next, target.tangentDeltas[face][corner], step);
          }
          for (const [joint, weight] of links) if (weight) {
            const bounds = ranges[joint][i];
            for (let k = 0; k < 3; k++) {
              bounds[k] = Math.min(bounds[k], move[k]);
              bounds[k + 3] = Math.max(bounds[k + 3], move[k]);
            }
          }
        }
        at += stride;
      },
    }), rigid);
    const table = deltas.slice(0, data.vertices.length / data.stride * stride);
    if (!table.every(Number.isFinite)) throw new Error('A shape offset is outside the renderer range.');
    const buffers = { ...data, morphed: true, morphAxes: axes, morphGroups: axes ? groups : 0 };
    const drawMesh = Object.defineProperty(geometry.slice(), 'skinBuffers', { value: buffers });
    const entry = { table, boxes, ranges, drawMesh, axes };
    prepared.set(base, entry);
    return entry;
  }

  // Position and shape bounds are in bind space. For negative weights
  // the lower and upper endpoints swap. A joint's affine transform is
  // applied only after all the offsets, just as in the vertex programs.
  function shift(limits, weights, low, high, highOffset) {
    for (let slot = 0; slot < limits.length; slot++) {
      const w = weights[slot], range = limits[slot];
      if (w) for (let k = 0; k < 3; k++) {
        const a = w * range[k], b = w * range[k + 3];
        low[k] += Math.min(a, b);
        high[k + highOffset] += Math.max(a, b);
      }
    }
  }

  function shifted({ boxes, ranges }, weights) {
    return boxes.map((box, joint) => {
      const result = box.slice();
      shift(ranges[joint], weights, result, result, 3);
      return result;
    });
  }

  // A rigid target set has one box and no subsequent joint transform.
  // Accumulate into the same two vectors that culling will use.
  function rigidVolume({ boxes, ranges }, weights) {
    const box = boxes[0];
    const low = [box[0], box[1], box[2]], high = [box[3], box[4], box[5]];
    shift(ranges[0], weights, low, high, 0);
    return skinVolume(low, high);
  }

  // Use the same decision when preparing offline frames on the host.
  // Only these objects can travel as weights instead of changed meshes.
  function visit(objects, accept) {
    const seen = new Set();
    let budget = limit, rest, info;
    for (let i = 0; i < objects.length; i++) {
      const object = objects[i];
      const { morph, actor } = object;
      if (!morph) continue;
      if (morph.rest !== rest) {
        rest = morph.rest;
        info = layout(rest);
      }
      if (!info) continue;
      const motion = actor?.drawPose;
      if (actor && !motion) continue;
      const base = motion?.geometry ?? morph.rest;
      if (!seen.has(base)) {
        if (info.size > budget) continue;
        budget -= info.size;
        seen.add(base);
      }
      accept(i, info, motion, base);
    }
  }
  function select(objects) {
    const chosen = new Map();
    visit(objects, (i, info, motion, base) => chosen.set(objects[i], { info, motion, base }));
    return chosen;
  }

  function poseFor(amounts, names, entry, offset, motion, matches, rigidPoses) {
    // Compare the complete vector, including signed weights, without
    // formatting every scalar as text. A numeric hash only selects a
    // bucket. Different poses can have the same sum.
    const header = [0, 0, 0, 0, 0, 0, 0, 0, offset, names.length, motion ? 0 : 1, entry.axes];
    for (let i = 0; i < amounts.length; i++) {
      const pair = amounts[i];
      const index = i < names.length && pair[0] === names[i] ? i : names.indexOf(pair[0]);
      if (index >= 0) header[index] = pair[1];
    }
    let sum = 0;
    for (let i = 0; i < names.length; i++) sum = 31 * sum + header[i];
    const head = matches.get(sum);
    let pose = head;
    while (pose) {
      let i = 0;
      while (i < names.length && pose.header[i] === header[i]) i++;
      if (i === names.length) break;
      pose = pose.next;
    }
    if (!pose) {
      // The first two vec4s hold eight amounts. The third addresses a
      // shared table, which stays resident across changing expressions.
      // A shape without a rig needs no joint attributes or joint rows.
      if (motion) {
        pose = { header, rigid: false, drawMesh: entry.drawMesh, boxes: shifted(entry, header), rows: skinRows(motion), next: head };
      } else {
        pose = { header, rigid: true, drawMesh: entry.drawMesh, volume: rigidVolume(entry, header), slot: rigidPoses?.length, next: head };
        rigidPoses?.push(pose);
      }
      matches.set(sum, pose);
    }
    return pose;
  }

  function frame(objects) {
    const instances = new Array(objects.length);
    let rigidPoses = [];
    // A rigid crowd may have just one shared rest mesh. The layout
    // already guarantees it fits the table budget in isolation. Keep
    // the same slot and weight checks without per-actor table lookups.
    const rest = objects[0]?.morph?.rest;
    if (rest && objects.every(o => !o.actor && o.morph?.rest === rest)) {
      const info = layout(rest);
      if (!info?.size || info.size > limit) return;
      const entry = prepare(rest, info, true), matches = new Map();
      for (let i = 0; i < objects.length; i++) {
        instances[i] = poseFor(objects[i].morph.amounts, info.names, entry, 0, undefined, matches, rigidPoses);
      }
      return { tables: [entry.table], instances, size: entry.table.length / 12, count: info.names.length, actors: objects.length, rigidPoses };
    }
    // Keep slots aligned with the draw list. The same object can occur
    // more than once, and some entries take the CPU fallback.
    const tables = new Map(), variants = new Map();
    let size = 0, count = 0, actors = 0;
    visit(objects, (index, info, motion, base) => {
      const { morph } = objects[index];
      let entry = tables.get(base);
      if (!entry) {
        const data = prepare(base, info, !motion);
        tables.set(base, entry = { ...data, offset: size });
        size += data.table.length / 12;
        count += info.names.length;
      }
      // In a shape-only frame the first occurrence of each distinct pose
      // also fixes its palette slot. Joints or gaps need the general layout.
      if (motion) rigidPoses = undefined;
      const key = motion ?? base;
      let matches = variants.get(key);
      if (!matches) variants.set(key, matches = new Map());
      instances[index] = poseFor(morph.amounts, info.names, entry, entry.offset, motion, matches, rigidPoses);
      actors++;
    });
    if (size) return { tables: Array.from(tables.values(), entry => entry.table),
      instances, size, count, actors, rigidPoses: actors === objects.length ? rigidPoses : undefined };
  }
  return { frame, select, layout, limit };
}
