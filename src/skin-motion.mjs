// A single rest surface for software, the path tracer and both browser
// backends. Bind at rest so creases and automatic UVs follow the skin.
// Do none of this work when recording a tick or inspecting a camera.
export function createSkinMotion({ createGraphics, weights, skinPoint, solid, createMotionSampler, rowTransforms, rigTransforms, triangleCount }) {
  let graphics;
  const motionRows = createMotionSampler?.();
  const surfaces = new WeakMap(), poses = new WeakMap(), clips = new WeakMap();
  const bentHistory = new WeakMap();
  let nextClip = 0;
  // A solid stores points relative to its center. Reconstruct them in
  // the same order as graphics.faces(), without keeping another copy of
  // the entire surface for every shaped rest mesh.
  function atCenter(point, center) {
    return [point[0] + center[0], point[1] + center[1], point[2] + center[2]];
  }
  function prepare(mesh) {
    if (surfaces.has(mesh)) return surfaces.get(mesh);
    graphics ??= createGraphics();
    const { joints, blend } = mesh[0].skin;
    const byPoint = new Map();
    function influence(point) {
      const key = point.join(',');
      if (!byPoint.has(key)) byPoint.set(key, weights(joints, point, blend));
      return byPoint.get(key);
    }
    const geometry = mesh.map(part => {
      const { skin, smooth, bind, normals, ...base } = part;
      if (part.kind === 'solid' && normals && (part.uvs || !graphics.needsUVs(part))) {
        const mapping = bind ?? part.polygons.map(row => row.map(point => influence(atCenter(point, part.center))));
        return { ...base, bind: mapping, normals };
      }
      const faces = graphics.faces(part);
      const surface = normals ?? faces.map(face => face.normals ?? face.points.map(() => face.normal));
      const mapping = bind ?? faces.map(face => face.points.map(influence));
      const uvs = part.uvs ?? (faces[0]?.uvs && faces.map(face => face.primary ?? face.uvs));
      return { ...base, bind: mapping, normals: surface, ...(uvs && { uvs }) };
    });
    surfaces.set(mesh, geometry);
    return geometry;
  }

  // glTF linear-blend skinning rotates a normal or tangent by the weighted
  // linear map (w=0). Ignore translations and keep tangent handedness.
  function direction(v, influences, transforms) {
    const [x, y, z] = v;
    let a = 0, b = 0, c = 0;
    for (const [joint, weight] of influences) {
      const [m] = transforms[joint];
      a += (m[0] * x + m[1] * y + m[2] * z) * weight;
      b += (m[3] * x + m[4] * y + m[5] * z) * weight;
      c += (m[6] * x + m[7] * y + m[8] * z) * weight;
    }
    const length = Math.hypot(a, b, c);
    if (!(length > 1e-7)) return v;
    const turned = [a / length, b / length, c / length];
    if (v.length === 4) turned.push(v[3]);
    return turned;
  }

  function bend({ geometry, transforms }) {
    return geometry.map(part => {
      const { bind, normals, tangents, uvs, uvs1, colors, polygons, ...base } = part;
      const triangles = [];
      const attributes = { normals: [], ...(colors && { colors: [] }), ...(tangents && { tangents: [] }), ...(uvs && { uvs: [] }), ...(uvs1 && { uvs1: [] }) };
      const center = part.kind === 'solid' && part.center;
      const rows = center ? polygons : graphics.faces(part);
      for (const [face, polygon] of rows.entries()) {
        const influences = bind[face];
        const points = center ? polygon : polygon.points;
        const moved = points.map((point, i) => skinPoint(center ? atCenter(point, center) : point, influences[i], transforms));
        const lean = normals[face].map((v, i) => direction(v, influences[i], transforms));
        const along = tangents?.[face].map((v, i) => direction(v, influences[i], transforms));
        // Imported triangles already have the final corner order. Keep
        // their immutable colors and UV sets, including seams.
        if (moved.length === 3) {
          triangles.push(moved);
          attributes.normals.push(lean);
          if (along) attributes.tangents.push(along);
          if (uvs) attributes.uvs.push(uvs[face]);
          if (colors) attributes.colors.push(colors[face]);
          if (uvs1) attributes.uvs1.push(uvs1[face]);
          continue;
        }
        for (let i = 1; i + 1 < moved.length; i++) {
          triangles.push([moved[0], moved[i], moved[i + 1]]);
          attributes.normals.push([lean[0], lean[i], lean[i + 1]]);
          if (along) attributes.tangents.push([along[0], along[i], along[i + 1]]);
          if (uvs) attributes.uvs.push([uvs[face][0], uvs[face][i], uvs[face][i + 1]]);
          if (colors) attributes.colors.push([colors[face][0], colors[face][i], colors[face][i + 1]]);
          if (uvs1) attributes.uvs1.push([uvs1[face][0], uvs1[face][i], uvs1[face][i + 1]]);
        }
      }
      return solid(triangles, { ...base, ...attributes });
    });
  }

  function clipIndex(clip) {
    if (!clips.has(clip)) clips.set(clip, ++nextClip);
    return clips.get(clip);
  }
  // Keep these getters on the prototype. Each visible actor used to
  // allocate four closures before we could read even a single joint.
  class Pose {
    #rest;
    #clip;
    #time;
    #blend;
    #rows;
    #palette;
    #mesh;
    #history;
    #slot;
    constructor(rest, clip, time, blend, history) {
      this.#history = history;
      this.#rest = rest;
      this.#clip = clip;
      this.#time = time;
      this.#blend = blend;
      this.drawMesh = rest.drawMesh;
    }
    get geometry() { return prepare(this.#rest); }
    get rows() {
      const skin = this.#rest[0].skin;
      if (skin.rig) return undefined;
      return this.#rows ??= motionRows(skin.joints, this.#clip, this.#time, this.#blend);
    }
    get transforms() {
      const skin = this.#rest[0].skin;
      return this.#palette ??= skin.rig ? rigTransforms(skin, this.#clip, this.#time, this.#blend)
        : rowTransforms(this.rows);
    }
    get mesh() {
      const history = this.#history;
      if (!history) return this.#mesh ??= bend(this);
      // Different expressions share a FIFO of baked triangles. A slot
      // cannot keep a pose or its shaped bind surface alive once evicted
      // from their own caches. Palette-only reads never consume a slot.
      const hit = history.slots[this.#slot]?.get(this);
      if (hit) return hit;
      const mesh = bend(this);
      this.#slot = history.next;
      history.slots[this.#slot] = new WeakMap().set(this, mesh);
      history.next = (this.#slot + 1) % history.keep;
      return mesh;
    }
  }
  function sample(rest, clip, seconds, blend, original) {
    let store = poses.get(rest);
    if (!store) {
      // Keep per-surface pose identity for fallback instancing, but cap
      // baked geometry across all expressions of one original mesh at
      // 65,536 triangles (or one larger pose). Shapes preserve topology.
      const keep = Math.max(1, Math.min(64, Math.floor(65536 / triangleCount(original ?? rest))));
      let history;
      if (original) {
        history = bentHistory.get(original);
        if (!history) bentHistory.set(original, history = { keep, slots: [], next: 0 });
      }
      poses.set(rest, store = { cache: new Map(), keep, clip, history });
    }
    // A number suffices for the first clip. Other clips may share its
    // name and even its LOD mesh, so preserve distinct identity keys.
    let key = seconds;
    if (store.clip !== clip || blend) {
      const primary = `${clipIndex(clip)}:${seconds}`;
      key = blend ? `${primary}:${clipIndex(blend.clip)}:${blend.seconds}:${blend.amount}` : primary;
    }
    const cache = store.cache, cached = cache.get(key);
    if (cached) return cached;
    if (cache.size >= store.keep) cache.delete(cache.keys().next().value);
    const value = new Pose(rest, clip, seconds, blend, store.history);
    cache.set(key, value);
    return value;
  }
  class Actor {
    #pose;
    constructor(rest, { clip, seconds, blend }, from, full, shape) {
      this.rest = rest;
      this.full = full;
      this.shape = shape;
      this.clip = clip;
      this.seconds = seconds;
      this.from = from;
      this.blend = blend;
      // A reflecting surface needs its moved positions to build the lens grid.
      this.mirror = rest.some(part => part.mirror);
    }
    // Bones and shape weights run on the same clock. A GPU can read the
    // original bind surface, while geometry consumers still see the exact pose.
    get drawPose() { return this.#pose ??= sample(this.rest, this.clip, this.seconds, this.blend); }
    get pose() { return this.shape ? sample(this.shape.mesh, this.clip, this.seconds, this.blend, this.rest) : this.drawPose; }
  }
  function actor(rest, playback, from, full, shape) {
    return new Actor(rest, playback, from, full, shape);
  }
  actor.prepare = prepare;
  return actor;
}

// Evaluate painted weights only at bind time. A seam may assign different
// weights on each side, so UV-dependent rules cache by corner as well.
export function bindInfluences(mesh, influences, fields, graphics, charge, fault, loc, partKey, distanceWeights) {
  const original = mesh[0]?.skin;
  if (!original || mesh.some(part => part.skin !== original)) {
    fault('RG302', 'withWeights() needs one skinned mesh.', loc);
  }
  if (partKey && !mesh.some(part => part.key === partKey)) {
    fault('RG430', 'No mesh part named "' + partKey + '" in withWeights().', loc);
  }
  if (!influences.length || influences.length > original.joints.length) {
    fault('RG302', 'Specify at least one influence and at most one per joint.', loc);
  }
  let uv = false, cost = 0;
  const seen = new Set();
  const rules = influences.map(({ name, program }) => {
    const joint = original.joints.findIndex(entry => entry.name === name);
    if (joint < 0) fault('RG430', 'Unknown joint "' + name + '" in withWeights().', loc);
    if (seen.has(joint)) fault('RG302', 'Duplicate influence for joint "' + name + '".', loc);
    seen.add(joint);
    uv ||= program.code.some(([op]) => op === 'u' || op === 'v');
    cost += program.code.length;
    return [joint, fields.sampler(program)];
  });
  const skin = { ...original, weighted: true };
  const byPoint = new Map();
  const weights = (p, coords) => {
    const key = uv ? p.join() + '/' + coords.join() : p.join();
    if (byPoint.has(key)) return byPoint.get(key);
    charge(Math.ceil(cost / 64), loc);
    const active = [];
    for (const [joint, sample] of rules) {
      const share = sample(coords?.[0] ?? 0, coords?.[1] ?? 0, 0, p).color[0];
      if (share > 0) active.push([joint, share]);
    }
    if (!active.length) fault('RG302', 'No positive joint weight at (' + p.join(', ') + ').', loc,
      ['Cover every rest point with at least one positive influence.']);
    active.sort(([a, x], [b, y]) => y - x || a - b);
    if (active.length > 4) active.length = 4;
    const total = active.reduce((sum, pair) => sum + pair[1], 0);
    for (const pair of active) pair[1] /= total;
    byPoint.set(key, active);
    return active;
  };
  // A take stores explicit weights for every corner once a skin is
  // painted. Keep existing binds unchanged. On first use only, resolve
  // the implicit distance weights of the pieces outside this selection.
  const automatic = new Map();
  const distance = point => {
    const key = point.join();
    if (!automatic.has(key)) {
      charge(Math.ceil(original.joints.length ** 2 / 64), loc);
      automatic.set(key, distanceWeights(original.joints, point, original.blend));
    }
    return automatic.get(key);
  };
  return mesh.map(part => {
    if (partKey && part.key !== partKey) {
      const bind = part.bind ?? graphics.faces(part).map(face => face.points.map(distance));
      return { ...part, skin, bind };
    }
    const bind = graphics.faces(part, uv).map(face => face.points.map((p, i) =>
      weights(p, uv ? (face.primary ?? face.uvs)[i] : undefined)));
    return { ...part, skin, bind };
  });
}
