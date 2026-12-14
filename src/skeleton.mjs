// Joints, keyed joint rotations and linear-blend skinning of triangle meshes. Angles are degrees, lengths metres, times seconds.
export const jointLimit = 64;
export const jointKeyLimit = 4096;
export const clipLimit = 16;
export const rigJointLimit = 256;
export const rigValueLimit = 1_000_000;

const quaternion = ([pitch, yaw, roll]) => {
  const [sx, sy, sz] = [pitch, yaw, roll].map(angle => Math.sin(angle * Math.PI / 360));
  const [cx, cy, cz] = [pitch, yaw, roll].map(angle => Math.cos(angle * Math.PI / 360));
  // Z · Y · X, matching rotation() below; [x, y, z, w].
  return [
    cz * cy * sx - sz * sy * cx, cz * sy * cx + sz * cy * sx, sz * cy * cx - cz * sy * sx, cz * cy * cx + sz * sy * sx,
  ];
};

// Compiled clips and skeletons are immutable. Keep the index only as
// long as its source is in use. Clips can target different skeletons.
const motionIndices = new WeakMap(), parentIndices = new WeakMap();
function byJoint(keys) {
  let tracks = motionIndices.get(keys);
  if (!tracks) {
    tracks = new Map();
    for (const key of keys) {
      if (!tracks.has(key.joint)) tracks.set(key.joint, []);
      tracks.get(key.joint).push(key);
    }
    motionIndices.set(keys, tracks);
  }
  return tracks;
}
function parents(joints) {
  let slots = parentIndices.get(joints);
  if (!slots) {
    const index = new Map(joints.map((joint, at) => [joint.name, at]));
    slots = joints.map(joint => joint.parent === undefined ? -1 : index.get(joint.parent));
    parentIndices.set(joints, slots);
  }
  return slots;
}

// Authored pitch, yaw and roll advance linearly. A single moving axis
// follows a great circle, but simultaneous turns generally do not. Match
// each side of a corner independently with glTF's incoming/outgoing
// quaternion derivatives. A derivative of sin or cos at half angle is
// the same function shifted by 180 degrees of the original angle.
function tangent(angles, other, seconds) {
  const result = [0, 0, 0, 0];
  if (!other) return result;
  for (let axis = 0; axis < 3; axis++) {
    const delta = other[axis] - angles[axis];
    if (!delta) continue;
    const shifted = angles.slice();
    shifted[axis] += 180;
    const partial = quaternion(shifted);
    const rate = delta * Math.PI / (360 * seconds);
    for (let k = 0; k < 4; k++) result[k] += rate * partial[k];
  }
  return result;
}

function trackError(message) {
  throw Object.assign(new RangeError(message), { code: 'RG308' });
}

// Cubic Hermite error before rounding and normalization is bounded
// by (sum of half angles in radians)^4 / 384. For linear export, the
// leading angular error at midspan is at most (xy + yz + zx)/8 in
// radians. Aim for two microradians and retain the four-degree limit
// for tools that linearly interpolate the quaternion components.
function turnSteps(before, after, cubic, compact) {
  const [x, y, z] = after.map((v, i) => Math.abs(v - before[i]));
  if (cubic) return Math.ceil((x + y + z) / 20);
  if (compact) return Math.ceil((x + y + z) / 120); // Great-circle arcs, always below 180°.
  const compound = Math.sqrt((x * y + y * z + z * x) / (8 * 2e-6)) * Math.PI / 180;
  return Math.ceil(Math.max((x + y + z) / 4, compound));
}

export function rotationTracks(joints, motion, budget = { values: 0 }) {
  const tracks = [];
  joints.forEach(({ name }, joint) => {
    const own = byJoint(motion.keys).get(name);
    if (!own) return;
    const cubic = motion.gltf === 'compact' && own.some(({ angles }, i) =>
      i > 0 && angles.filter((angle, axis) => angle !== own[i - 1].angles[axis]).length > 1);
    const times = [], knots = [];
    const add = (time, angles) => {
      const rounded = Math.fround(time);
      if (!Number.isFinite(rounded) || (times.length && rounded <= times.at(-1))) {
        trackError(`The rotation keys on ${name} need distinct finite float32 times for GLB export.`);
      }
      budget.values += cubic ? 12 : 4;
      if (budget.values > rigValueLimit) trackError(`GLB animation exceeds ${rigValueLimit} rotation values. Reduce keys or revolutions or use compact export.`);
      times.push(rounded);
      knots.push(angles);
    };
    if (own[0].time > 0) add(0, own[0].angles);
    own.forEach((key, index) => {
      const before = own[index - 1];
      if (before) {
        const steps = turnSteps(before.angles, key.angles, cubic, motion.gltf === 'compact');
        for (let step = 1; step < steps; step++) {
          const mix = step / steps;
          add(before.time + (key.time - before.time) * mix, before.angles.map((angle, axis) => angle + (key.angles[axis] - angle) * mix));
        }
      }
      add(key.time, key.angles);
    });
    if (own.at(-1).time < motion.duration) add(motion.duration, own.at(-1).angles);
    const values = new Float32Array(times.length * (cubic ? 12 : 4));
    for (let i = 0; i < knots.length; i++) {
      const q = quaternion(knots[i]);
      if (!cubic) values.set(q, i * 4);
      else {
        // Use stored times because a glTF player scales the derivative
        // by the actual (float32) difference between adjacent keys.
        values.set(tangent(knots[i], knots[i - 1], times[i - 1] - times[i]), i * 12);
        values.set(q, i * 12 + 4);
        values.set(tangent(knots[i], knots[i + 1], times[i + 1] - times[i]), i * 12 + 8);
      }
    }
    if (!values.every(Number.isFinite)) trackError(`Lengthen the turn on ${name} to keep GLB tangents finite.`);
    tracks.push({ joint, times, values, cubic });
  });
  return tracks;
}

// Reports the first problem with a joint list, or nothing when it is a tree declared parents-first.
export function skeletonProblem(joints, limit = jointLimit) {
  if (!joints.length || joints.length > limit) return `A skeleton has 1–${limit} joints.`;
  const seen = new Set();
  for (const { name, parent, at } of joints) {
    if (!/^[a-z][a-z0-9_-]{0,63}$/.test(name)) return `Joint name "${name}" must be lowercase letters, digits, - or _, starting with a letter.`;
    if (seen.has(name)) return `Joint "${name}" is declared twice.`;
    if (parent !== undefined && !seen.has(parent)) return `Joint "${name}" names parent "${parent}", which is not declared before it.`;
    if (at.some(value => !Number.isFinite(value) || Math.abs(value) > 10000)) return `Joint "${name}" must lie within 10,000m of the origin.`;
    seen.add(name);
  }
}

function distanceToSegment(point, from, to) {
  const along = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  const offset = [point[0] - from[0], point[1] - from[1], point[2] - from[2]];
  const length = along[0] ** 2 + along[1] ** 2 + along[2] ** 2;
  const part = length > 0 ? Math.min(Math.max((offset[0] * along[0] + offset[1] * along[1] + offset[2] * along[2]) / length, 0), 1) : 0;
  return Math.hypot(offset[0] - along[0] * part, offset[1] - along[1] * part, offset[2] - along[2] * part);
}

// A joint owns the bones from itself to each child; a point follows its nearest joint and, within `blend` of a
// tie, shares with the second nearest. Returns up to two [joint index, weight] pairs that sum to 1.
export function weights(joints, point, blend) {
  let first = -1;
  let second = -1;
  let near = Infinity;
  let next = Infinity;
  joints.forEach((joint, index) => {
    let distance = Infinity;
    joints.forEach(child => {
      if (child.parent === joint.name) distance = Math.min(distance, distanceToSegment(point, joint.at, child.at));
    });
    if (distance === Infinity) distance = distanceToSegment(point, joint.at, joint.at);
    if (distance < near) { [second, next] = [first, near]; [first, near] = [index, distance]; }
    else if (distance < next) { [second, next] = [index, distance]; }
  });
  const share = second < 0 || !(blend > 0) ? 0 : Math.max(0, 0.5 * (1 - (next - near) / blend));
  return share > 0 ? [[first, 1 - share], [second, share]] : [[first, 1]];
}

// Rotation applied about X, then Y, then Z, as a row-major 3 × 3 matrix.
function rotation(angles, out) {
  const x = angles[0] * Math.PI / 180, y = angles[1] * Math.PI / 180, z = angles[2] * Math.PI / 180;
  const sx = Math.sin(x), sy = Math.sin(y), sz = Math.sin(z);
  const cx = Math.cos(x), cy = Math.cos(y), cz = Math.cos(z);
  out[0] = cz * cy;
  out[1] = cz * sy * sx - sz * cx;
  out[2] = cz * sy * cx + sz * sx;
  out[3] = sz * cy;
  out[4] = sz * sy * sx + cz * cx;
  out[5] = sz * sy * cx - cz * sx;
  out[6] = -sy;
  out[7] = cy * sx;
  out[8] = cy * cx;
  return out;
}

function motionTime({ duration, loop }, time) {
  return loop && duration > 0 ? ((time % duration) + duration) % duration : Math.min(Math.max(time, 0), duration);
}
function anglesAt(track, at, out) {
  if (!track) {
    out[0] = out[1] = out[2] = 0;
    return out;
  }
  if (at <= track[0].time) return track[0].angles;
  let lo = 0, hi = track.length - 1;
  if (at > track[hi].time) return track[hi].angles;
  // Lower bound, including exact hits. Preserve the evaluation order of
  // the linear scan at a key so existing frames remain bit-exact.
  while (hi - lo > 1) {
    const middle = (lo + hi) >> 1;
    if (at > track[middle].time) lo = middle;
    else hi = middle;
  }
  const mix = (at - track[lo].time) / (track[hi].time - track[lo].time);
  const a = track[lo].angles, b = track[hi].angles;
  for (let i = 0; i < 3; i++) out[i] = a[i] + (b[i] - a[i]) * mix;
  return out;
}

// The angles of every joint at a time: linear between a joint's keys, held before its first and after its last.
export function sampleMotion(joints, motion, time) {
  const at = motionTime(motion, time), tracks = byJoint(motion.keys);
  return joints.map(({ name }) => anglesAt(tracks.get(name), at, [0, 0, 0]));
}

// Keep the parent chain in double precision. Each pose owns its rows
// because callers can keep a frame while sampling another one. Only
// the two temporary vectors are reused as we walk the hierarchy.
function composeRows(joints, angles, tracks, seconds, blend) {
  const next = blend?.amount > 0 && sampleMotion(joints, blend.clip, blend.seconds);
  const slots = parents(joints), out = new Float64Array(joints.length * 12);
  const scratch = new Float64Array(3), local = new Float64Array(9);
  for (let at = 0; at < joints.length; at++) {
    const joint = joints[at];
    const value = angles ? angles[at] : anglesAt(tracks[at], seconds, scratch);
    // Interpolate local rotations before following the joint's parent.
    // Blending matrices after composition would shrink rotating limbs.
    const r = !next ? rotation(value, local) : blend.amount === 1 ? rotation(next[at], local)
      : rotationMatrix(slerp(quaternion(value), quaternion(next[at]), blend.amount));
    const p = joint.at;
    // Turn about the joint's own rest position, then follow the parent.
    const x = p[0] - (r[0] * p[0] + r[1] * p[1] + r[2] * p[2]);
    const y = p[1] - (r[3] * p[0] + r[4] * p[1] + r[5] * p[2]);
    const z = p[2] - (r[6] * p[0] + r[7] * p[1] + r[8] * p[2]);
    let i = at * 12, parent = slots[at] * 12;
    if (parent < 0) {
      out[i] = r[0]; out[i + 1] = r[1]; out[i + 2] = r[2]; out[i + 3] = x;
      out[i + 4] = r[3]; out[i + 5] = r[4]; out[i + 6] = r[5]; out[i + 7] = y;
      out[i + 8] = r[6]; out[i + 9] = r[7]; out[i + 10] = r[8]; out[i + 11] = z;
    } else {
      for (let row = 0; row < 3; row++, i += 4, parent += 4) {
        const a = out[parent], b = out[parent + 1], c = out[parent + 2];
        for (let j = 0; j < 3; j++) out[i + j] = a * r[j] + b * r[j + 3] + c * r[j + 6];
        out[i + 3] = a * x + b * y + c * z + out[parent + 3];
      }
    }
  }
  return out;
}

// Actors at different phases can visit the very same point in a clip.
// Keep only the double-precision transforms, without retaining meshes,
// sampled vertices or even the asset itself. Each core shares a
// FIFO of at most 512 samples and 512 KiB of matrix data across rigs.
export function createMotionSampler() {
  const rigs = new WeakMap(), history = new Array(512);
  let bytes = 0, start = 0, count = 0;
  return (joints, clip, time, blend) => {
    let clips = rigs.get(joints);
    if (!clips) rigs.set(joints, clips = new WeakMap());
    let entry = clips.get(clip);
    if (!entry) {
      const named = byJoint(clip.keys);
      const tracks = joints.map(joint => named.get(joint.name));
      clips.set(clip, entry = { tracks, samples: new Map() });
    }
    const { tracks, samples } = entry;
    // Use exactly the wrapped or clamped time consumed by interpolation.
    // A fade depends on two independent clocks and an amount. Bypass
    // this table for blends rather than rounding any of these inputs.
    const at = motionTime(clip, time);
    if (blend) return composeRows(joints, undefined, tracks, at, blend);
    const cached = samples.get(at);
    if (cached) return cached;
    const rows = composeRows(joints, undefined, tracks, at);
    if (rows.byteLength > 512 * 1024) return rows;
    while (count === history.length || bytes + rows.byteLength > 512 * 1024) {
      const old = history[start];
      old.samples.delete(old.at);
      bytes -= old.size;
      history[start] = undefined;
      start = (start + 1) % history.length;
      count--;
    }
    samples.set(at, rows);
    history[(start + count) % history.length] = { samples, at, size: rows.byteLength };
    count++;
    bytes += rows.byteLength;
    return rows;
  };
}

// Software skinning uses one [3 × 3 rotation, translation] per joint.
export function rowTransforms(rows) {
  const result = [];
  for (let i = 0; i < rows.length; i += 12) {
    result.push([[rows[i], rows[i + 1], rows[i + 2], rows[i + 4], rows[i + 5], rows[i + 6],
      rows[i + 8], rows[i + 9], rows[i + 10]], [rows[i + 3], rows[i + 7], rows[i + 11]]]);
  }
  return result;
}
export function jointTransforms(joints, angles, blend) {
  return rowTransforms(composeRows(joints, angles, undefined, 0, blend));
}

export function skinPoint(point, influence, transforms) {
  const out = [0, 0, 0];
  for (const [joint, weight] of influence) {
    const [r, m] = transforms[joint];
    for (let row = 0; row < 3; row++) {
      out[row] += weight * (r[row * 3] * point[0] + r[row * 3 + 1] * point[1] + r[row * 3 + 2] * point[2] + m[row]);
    }
  }
  return out;
}

// An imported rig keeps what a model file says instead of the authored joint angles: per joint a rest
// [translation ×3, quaternion ×4, scale ×3], a fixed transform `before` it (ancestors that are not joints) and an
// inverse bind transform, the last two as row-major 3 × 4. Its clips hold tracks of translation, rotation or scale keys.
const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const trackWidth = { translation: 3, rotation: 4, scale: 3 };
const trackOffset = { translation: 0, rotation: 3, scale: 7 };

export function compose(a, b) {
  const out = new Array(12);
  for (let row = 0; row < 3; row++) {
    for (let column = 0; column < 4; column++) {
      out[row * 4 + column] = a[row * 4] * b[column] + a[row * 4 + 1] * b[4 + column] + a[row * 4 + 2] * b[8 + column] + (column === 3 ? a[row * 4 + 3] : 0);
    }
  }
  return out;
}

export function invert(m) {
  const [a, b, c, , d, e, f, , g, h, i] = m;
  const determinant = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (!(Math.abs(determinant) > 1e-30)) return undefined;
  const r = [e * i - f * h, c * h - b * i, b * f - c * e, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d]
    .map(value => value / determinant);
  return [0, 1, 2].flatMap(row => [r[row * 3], r[row * 3 + 1], r[row * 3 + 2], -(r[row * 3] * m[3] + r[row * 3 + 1] * m[7] + r[row * 3 + 2] * m[11])]);
}

function rotationMatrix([x, y, z, w]) {
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
  ];
}

function fromRest([tx, ty, tz, x, y, z, w, sx, sy, sz]) {
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y - z * w) * sy, 2 * (x * z + y * w) * sz, tx,
    2 * (x * y + z * w) * sx, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z - x * w) * sz, ty,
    2 * (x * z - y * w) * sx, 2 * (y * z + x * w) * sy, (1 - 2 * (x * x + y * y)) * sz, tz,
  ];
}

function sampleTrack({ path, step, cubic, times, values }, time) {
  const width = trackWidth[path];
  const key = index => {
    const offset = (cubic ? 3 * index + 1 : index) * width;
    return values.slice(offset, offset + width);
  };
  if (time <= times[0]) return key(0);
  if (time >= times.at(-1)) return key(times.length - 1);
  let low = 0;
  let high = times.length - 1;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (times[middle] <= time) low = middle; else high = middle;
  }
  const before = key(low);
  if (step || times[high] === times[low]) return before;
  const after = key(high);
  const span = times[high] - times[low];
  const mix = (time - times[low]) / span;
  if (cubic) {
    // glTF stores derivatives per second. Cubic rotations interpolate
    // all four components as written, including their signs, then normalize.
    const a = mix * mix * (3 - 2 * mix);
    const left = span * mix * (1 - mix) ** 2, right = span * mix * mix * (mix - 1);
    const out = (3 * low + 2) * width, incoming = 3 * high * width;
    const value = before.map((v, i) => v * (1 - a) + after[i] * a + left * values[out + i] + right * values[incoming + i]);
    if (path !== 'rotation') return value;
    const length = Math.hypot(...value);
    return length ? value.map(v => v / length) : [0, 0, 0, 1];
  }
  if (path !== 'rotation') return before.map((value, axis) => value + (after[axis] - value) * mix);
  return slerp(before, after, mix);
}

// Shortest-arc spherical interpolation shared by skinned animation and stage rotations.
export function slerp(before, after, mix) {
  let cosine = before[0] * after[0] + before[1] * after[1] + before[2] * after[2] + before[3] * after[3];
  const sign = cosine < 0 ? -1 : 1;
  cosine *= sign;
  let [from, to] = [1 - mix, mix];
  if (cosine < 0.9995) {
    const angle = Math.acos(cosine);
    from = Math.sin((1 - mix) * angle) / Math.sin(angle);
    to = Math.sin(mix * angle) / Math.sin(angle);
  }
  const out = before.map((value, axis) => value * from + after[axis] * sign * to);
  const length = Math.hypot(...out) || 1;
  return out.map(value => value / length);
}

// Sample local channels before skinning so an exported scene keeps
// independently editable joints. Fixed ancestors are separate glTF nodes.
export function jointChannels({ joints, rig, clips }, { clip, seconds, blend }) {
  if (rig) {
    const local = sampleRig(rig, clip, seconds, blend);
    // Every exported sample needs the same channel order, including
    // transitions between two clips that key different sets of joints.
    const active = new Set();
    for (const action of clips) for (const { joint, path } of action.tracks) active.add(10 * joint + trackOffset[path]);
    const channels = [];
    local.forEach((rest, joint) => {
      for (const [path, offset] of Object.entries(trackOffset)) {
        if (active.has(10 * joint + offset)) channels.push({ joint, path, value: rest.slice(offset, offset + trackWidth[path]) });
      }
    });
    return channels;
  }
  const next = blend?.amount > 0 && sampleMotion(joints, blend.clip, blend.seconds);
  return sampleMotion(joints, clip, seconds).map((angles, joint) => ({
    joint, path: 'rotation', value: !next ? quaternion(angles) : blend.amount === 1 ? quaternion(next[joint])
      : slerp(quaternion(angles), quaternion(next[joint]), blend.amount),
  }));
}

function sampleRig(rig, clip, time, blend) {
  if (blend?.amount === 1) return sampleRig(rig, blend.clip, blend.seconds);
  const local = rig.rest.map(rest => rest.slice());
  for (const track of clip?.tracks ?? []) {
    const value = sampleTrack(track, time);
    for (let part = 0; part < value.length; part++) local[track.joint][trackOffset[track.path] + part] = value[part];
  }
  if (blend?.amount > 0) {
    const next = sampleRig(rig, blend.clip, blend.seconds);
    local.forEach((a, joint) => {
      const b = next[joint];
      for (const axis of [0, 1, 2, 7, 8, 9]) a[axis] += (b[axis] - a[axis]) * blend.amount;
      a.splice(3, 4, ...slerp(a.slice(3, 7), b.slice(3, 7), blend.amount));
    });
  }
  return local;
}

// The [3 × 3 rotation, translation] of every rig joint at a time in a clip, or its rest pose.
export function rigTransforms({ joints, rig }, clip, time, blend) {
  const local = sampleRig(rig, clip, time, blend);
  const slots = parents(joints);
  const world = [];
  joints.forEach((joint, at) => {
    let matrix = compose(rig.before[at] ?? identity, fromRest(local[at]));
    if (slots[at] >= 0) matrix = compose(world[slots[at]], matrix);
    world.push(matrix);
  });
  return world.map((matrix, at) => {
    const m = compose(matrix, rig.inverse[at]);
    return [[m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]], [m[3], m[7], m[11]]];
  });
}

// Reports the first problem with an imported rig and its clips, or nothing.
export function rigProblem({ joints, rig, clips }) {
  const finite = (list, length) => Array.isArray(list) && list.length === length && list.every(Number.isFinite);
  const count = joints.length;
  if (!rig || ![rig.rest, rig.before, rig.inverse].every(list => Array.isArray(list) && list.length === count)) return 'The rig does not match its joints.';
  if (!rig.rest.every(rest => finite(rest, 10)) || !rig.inverse.every(matrix => finite(matrix, 12)) ||
      !rig.before.every(matrix => matrix === null || finite(matrix, 12))) return 'The rig has an invalid transform.';
  let total = 0;
  for (const clip of clips) {
    if (!Array.isArray(clip.tracks) || clip.tracks.length > count * 3) return 'A clip has invalid tracks.';
    for (const track of clip.tracks) {
      const width = trackWidth[track?.path];
      if (!width || !Number.isInteger(track.joint) || track.joint < 0 || track.joint >= count || typeof track.step !== 'boolean' ||
          !Array.isArray(track.times) || !track.times.length || (track.cubic !== undefined && typeof track.cubic !== 'boolean') ||
          (track.cubic && (track.step || track.times.length < 2)) || !finite(track.values, track.times.length * width * (track.cubic ? 3 : 1)) ||
          !track.times.every((time, at) => Number.isFinite(time) && time >= 0 && (at === 0 || (track.cubic
            ? time > track.times[at - 1] : time >= track.times[at - 1])))) return 'A clip has an invalid track.';
      if ((total += track.values.length) > rigValueLimit) return `The clips of a rig hold up to ${rigValueLimit} key values.`;
    }
  }
}
