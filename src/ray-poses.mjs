// Camera and picking queries need triangle positions but no shaded vertices.
// Bind a hierarchy once per rest mesh, skin unique points, then refit bounds
// bottom up. A new pose never mutates a hierarchy still used by another query.
import { skinPoint } from './skeleton.mjs';
import { rayGeometry, rayInstances } from './ray-scene.mjs';

function bind(mesh, faces) {
  const { nodes, order } = rayGeometry(mesh, faces);
  const points = [], weights = [], indices = new Uint32Array(order.length * 3);
  const unique = new Map();
  let cursor = 0;
  for (const part of mesh) {
    for (const [face, polygon] of faces(part).entries()) {
      const corners = polygon.points.map((point, corner) => {
        // Different influence weights can split coincident vertices at a seam.
        const bind = part.bind[face][corner];
        const key = point.join(',') + '/' + bind.join(',');
        if (!unique.has(key)) {
          unique.set(key, points.length);
          points.push(point);
          weights.push(bind);
        }
        return unique.get(key);
      });
      for (let i = 1; i + 1 < corners.length; i++) {
        indices[cursor++] = corners[0];
        indices[cursor++] = corners[i];
        indices[cursor++] = corners[i + 1];
      }
    }
  }
  return { nodes, order, points, weights, indices };
}

function refit(rest, transforms) {
  const { order, indices, points, weights } = rest;
  const vertices = points.map((point, i) => skinPoint(point, weights[i], transforms));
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
  function indexOf(object) {
    const { actor } = object;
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
