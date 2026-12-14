// Camera and picking queries need triangle positions but no shaded vertices.
// Bind a hierarchy once per rest mesh, skin unique points, then refit bounds
// bottom up. A new pose never mutates a hierarchy still used by another query.
import { skinPoint } from './skeleton.mjs';
import { rayGeometry, rayInstances } from './ray-scene.mjs';

// A shape moves a point in bind space. The rest hierarchy, fan indices
// and skin weights survive even a large move across a joint boundary.
// Corners sharing a position can differ in any of the displacement fields.
function bind(mesh, faces, shaped = false) {
  const { nodes, order } = rayGeometry(mesh, faces);
  const points = [], weights = [], indices = new Uint32Array(order.length * 3), parts = [];
  const unique = new Map();
  let cursor = 0;
  for (const part of mesh) {
    const shapes = shaped && part.shapes;
    const first = points.length;
    const offsets = shapes && new Map(shapes.map(s => [s.name, []]));
    if (shaped) unique.clear();
    for (const [face, polygon] of faces(part).entries()) {
      const corners = polygon.points.map((point, corner) => {
        const links = part.bind?.[face][corner];
        let key = point.join(',') + '/' + (links?.join(',') ?? '');
        if (shapes) for (const shape of shapes) key += '/' + shape.moves[face][corner].join(',');
        if (!unique.has(key)) {
          unique.set(key, points.length);
          points.push(point);
          weights.push(links);
          if (shapes) for (const shape of shapes) offsets.get(shape.name).push(shape.moves[face][corner]);
        }
        return unique.get(key);
      });
      for (let i = 1; i + 1 < corners.length; i++) {
        indices[cursor++] = corners[0];
        indices[cursor++] = corners[i];
        indices[cursor++] = corners[i + 1];
      }
    }
    if (shapes) parts.push({ first, end: points.length, offsets });
  }
  return { nodes, order, points, weights, indices, parts };
}

function movedPoints({ points, parts }, amounts) {
  const out = points.slice();
  for (const { first, end, offsets } of parts) {
    const active = [];
    for (const [name, amount] of amounts) if (amount && offsets.has(name)) active.push([offsets.get(name), amount]);
    if (!active.length) continue;
    const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
    for (let i = first; i < end; i++) {
      const p = out[i] = points[i].slice();
      for (let k = 0; k < active.length; k++) {
        const change = active[k][0][i - first], weight = active[k][1];
        for (let axis = 0; axis < 3; axis++) p[axis] += change[axis] * weight;
      }
      for (let axis = 0; axis < 3; axis++) {
        low[axis] = Math.min(low[axis], p[axis]);
        high[axis] = Math.max(high[axis], p[axis]);
      }
    }
    // Match solid()'s local coordinates and rounding before skinning.
    // Let the ordinary mesh builder report its own dimension diagnostic.
    for (let axis = 0; axis < 3; axis++) {
      const center = (high[axis] + low[axis]) / 2;
      if (!(high[axis] - low[axis] <= 1000 && Math.abs(center) <= 10000)) return;
      for (let i = first; i < end; i++) out[i][axis] = (out[i][axis] - center) + center;
    }
  }
  return out;
}

function refit(rest, transforms, points = rest.points) {
  const { order, indices, weights } = rest;
  const vertices = transforms ? points.map((point, i) => skinPoint(point, weights[i], transforms)) : points;
  const data = new Float64Array(9 * order.length);
  const nodes = rest.nodes.slice();
  // The builder writes every parent before both children.
  for (let node = nodes.length - 8; node >= 0; node -= 8) {
    const left = nodes[node + 6], right = nodes[node + 7];
    if (right >= 0) {
      for (let axis = 0; axis < 3; axis++) {
        nodes[node + axis] = Math.min(nodes[left + axis], nodes[right + axis]);
        nodes[node + axis + 3] = Math.max(nodes[left + axis + 3], nodes[right + axis + 3]);
      }
      continue;
    }
    nodes.fill(Infinity, node, node + 3);
    nodes.fill(-Infinity, node + 3, node + 6);
    for (let i = left; i < left - right; i++) {
      const at = 3 * order[i];
      const a = vertices[indices[at]], b = vertices[indices[at + 1]], c = vertices[indices[at + 2]];
      for (let axis = 0; axis < 3; axis++) {
        const x = a[axis], y = b[axis], z = c[axis];
        data[3 * at + axis] = x;
        data[3 * at + axis + 3] = y - x;
        data[3 * at + axis + 6] = z - x;
        nodes[node + axis] = Math.min(nodes[node + axis], x, y, z);
        nodes[node + axis + 3] = Math.max(nodes[node + axis + 3], x, y, z);
      }
    }
    for (let i = node; i < node + 3; i++) {
      const guard = 1e-11 * (1 + Math.max(Math.abs(nodes[i]), Math.abs(nodes[i + 3])));
      nodes[i] -= guard;
      nodes[i + 3] += guard;
    }
  }
  return { data, nodes, order };
}

export function positionRays(faces) {
  const meshes = new WeakMap(), binds = new WeakMap(), poses = new WeakMap();
  const targets = new WeakMap();
  function indexOf(object) {
    const { actor, morph } = object;
    if (morph && !morph.rest.some(part => part.mirror)) {
      const pose = actor?.drawPose;
      const geometry = pose?.geometry ?? morph.rest;
      let rest = targets.get(geometry);
      if (!rest) {
        rest = bind(geometry, faces, true);
        rest.limit = Math.max(1, Math.min(64, Math.floor(65536 / rest.order.length)));
        rest.poses = new Map();
        targets.set(geometry, rest);
      }
      const id = JSON.stringify(morph.amounts);
      const saved = rest.poses.get(id);
      if (saved && saved.pose === pose) return saved.index;
      const points = movedPoints(rest, morph.amounts);
      if (points) {
        const index = refit(rest, pose?.transforms, points);
        if (rest.poses.size >= rest.limit) rest.poses.delete(rest.poses.keys().next().value);
        rest.poses.set(id, { pose, index });
        return index;
      }
    }
    if (actor && !actor.mirror) {
      const { pose } = actor;
      if (!poses.has(pose)) {
        const { geometry, transforms } = pose;
        if (!binds.has(geometry)) binds.set(geometry, bind(geometry, faces));
        poses.set(pose, refit(binds.get(geometry), transforms));
      }
      return poses.get(pose);
    }
    const source = object.instance?.mesh ?? object.mesh;
    if (!meshes.has(source)) meshes.set(source, rayGeometry(source, faces));
    return meshes.get(source);
  }
  return objects => rayInstances(objects, indexOf);
}
