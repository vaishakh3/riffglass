// The film camera, the game viewport and these queries share an eye,
// a vertical field of view, a roll convention and an axial clip interval.
export function createScreenTools({ graphics, sampleScene, triangleCount, poseIndex, areaVector, skinPoint,
  zero, compare, charge, fault }) {
  const cameras = new WeakMap(), scenes = new WeakMap();
  const near = 0.05, far = 50000;
  const none = { variant: 'None', values: [] };
  let indexOf, step = 0;

  function camera(view, aspect, loc) {
    if (!(aspect > 0 && Number.isFinite(aspect))) fault('RG308', 'A picture needs a positive width-to-height ratio.', loc);
    if (!cameras.has(view)) {
      const perspective = view.mode === 'perspective';
      const span = perspective ? 2 * Math.tan(view.size * Math.PI / 360) : view.size;
      cameras.set(view, { ...graphics.cameraBasis(view), perspective, span, eye: view.eye });
    }
    return cameras.get(view);
  }
  const point = ([x, y, z]) => ({ x, y, z });
  function project(view, at, aspect, loc) {
    const { eye, forward, right, up, perspective, span } = camera(view, aspect, loc);
    const x = at.x - eye[0], y = at.y - eye[1], z = at.z - eye[2];
    const dot = a => x * a[0] + y * a[1] + z * a[2];
    const depth = dot(forward), height = perspective ? span * depth : span;
    const u = height ? 0.5 + dot(right) / (height * aspect) : 0.5;
    const v = height ? 0.5 - dot(up) / height : 0.5;
    return { x: u, y: v, depth, inside: depth >= near && depth <= far && u >= 0 && u <= 1 && v >= 0 && v <= 1 };
  }
  function offset(camera, x, y, aspect) {
    const { right, up, span } = camera;
    const across = (x - 0.5) * span * aspect, above = (0.5 - y) * span;
    return right.map((value, i) => across * value + above * up[i]);
  }
  function unproject(view, x, y, depth, aspect, loc) {
    const axes = camera(view, aspect, loc);
    const delta = offset(axes, x, y, aspect);
    return point(axes.eye.map((value, i) => value + axes.forward[i] * depth + delta[i] * (axes.perspective ? depth : 1)));
  }

  function prepare(scene) {
    let cost = scene.nodes.length, animated = false;
    const seen = new Set();
    for (const node of scene.nodes) {
      if (node.keys || node.float || node.tumble) animated = true;
      if (!node.mesh) continue;
      const deform = node.play || node.shaping || node.mesh.some(part => part.waves);
      if (deform) animated = true;
      for (const mesh of [node.mesh, ...(node.detail ?? []).map(level => level.mesh)]) {
        if (!deform && seen.has(mesh)) continue;
        cost += Math.ceil(triangleCount(mesh) / 32);
        seen.add(mesh);
      }
    }
    return { cost, animated };
  }
  function sceneAt(scene, time, loc) {
    if (!scenes.has(scene)) scenes.set(scene, prepare(scene));
    const entry = scenes.get(scene);
    const fresh = !entry.index || (entry.animated && compare(time, entry.time) !== 0);
    // Charge once for each queried pose per evaluation even when another
    // tick warmed the cache. Never charge for the state of a JS WeakMap.
    if (fresh || entry.step !== step) charge(entry.cost, loc);
    entry.step = step;
    if (fresh) {
      indexOf ??= poseIndex(part => graphics.faces(part, true), skinPoint, true, triangleCount);
      entry.index = indexOf(sampleScene(scene, time).objects);
      entry.time = time;
    }
    return entry.index;
  }
  function intersect(index, origin, direction, start, end) {
    const hit = {};
    // The traversal uses a half-open interval. Include the end of finite
    // segments, with a few ulps of tolerance for a rotated endpoint.
    const limit = end + 8 * Number.EPSILON * Math.max(1, end);
    const distance = index.cast(origin, direction, start, limit, hit);
    if (!hit.instance) return none;
    const { instance, triangle, front, u, v } = hit;
    const { mesh } = instance;
    const face = mesh.polygons?.[triangle], corner = mesh.corners[triangle];
    const uv = face ? face.primary ?? face.uvs : graphics.primaryUVs(mesh.parts[triangle], mesh.faceIds[triangle]);
    const w = 1 - u - v;
    const channel = i => w * uv[0][i] + u * uv[corner][i] + v * uv[corner + 1][i];
    const normal = areaVector(instance, triangle), size = Math.hypot(...normal);
    const at = {
      x: origin[0] + distance * direction[0], y: origin[1] + distance * direction[1],
      z: origin[2] + distance * direction[2],
    };
    return { variant: 'Some', values: [{
      id: instance.id, part: mesh.parts[triangle].key ?? '', triangle, at, distance, front,
      normalX: normal[0] / size, normalY: normal[1] / size, normalZ: normal[2] / size,
      u: channel(0), v: channel(1), weightA: w, weightB: u, weightC: v,
    }] };
  }
  function checkedTime(time, loc) {
    if (compare(time || zero, zero) < 0) fault('RG308', 'A scene query needs a nonnegative time.', loc);
    return time || zero;
  }
  function pick(scene, x, y, time, aspect, loc) {
    time = checkedTime(time, loc);
    const axes = camera(scene.view, aspect, loc);
    const { eye, forward, perspective } = axes;
    if (x < 0 || x > 1 || y < 0 || y > 1) return none;
    const index = sceneAt(scene, time, loc);
    // Put the ray straight into the traversal format. Dragging over one
    // rigid scene should not allocate a series of intermediate vectors.
    const along = (x - 0.5) * axes.span * aspect, above = (0.5 - y) * axes.span;
    const { right, up } = axes;
    const dx = right[0] * along + up[0] * above;
    const dy = right[1] * along + up[1] * above;
    const dz = right[2] * along + up[2] * above;
    if (!perspective) return intersect(index, [eye[0] + dx, eye[1] + dy, eye[2] + dz], forward, near, far);
    const a = forward[0] + dx, b = forward[1] + dy, c = forward[2] + dz;
    const length = Math.hypot(a, b, c);
    return intersect(index, eye, [a / length, b / length, c / length], near * length, far * length);
  }
  function raycast(scene, from, to, time, loc) {
    time = checkedTime(time, loc);
    const delta = [to.x - from.x, to.y - from.y, to.z - from.z];
    const length = Math.hypot(...delta);
    if (!length) return none;
    return intersect(sceneAt(scene, time, loc), [from.x, from.y, from.z], delta.map(v => v / length), 0, length);
  }
  return { begin() { step++; }, project, unproject, pick, raycast };
}
