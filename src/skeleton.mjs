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

// The rotation track of each keyed joint as [times, quaternions]. An interchange file turns between keys along the
// shortest arc, whereas a motion runs each angle linearly, so a span is cut into steps of at most 4°.
export function rotationTracks(joints, motion) {
  const tracks = [];
  joints.forEach(({ name }, joint) => {
    const own = byJoint(motion.keys).get(name);
    if (!own) return;
    const times = [];
    const add = (time, angles) => {
      if (times.at(-1)?.time !== time) times.push({ time, angles });
    };
    add(0, own[0].angles);
    own.forEach((key, index) => {
      const before = own[index - 1];
      if (before) {
        const steps = Math.ceil(Math.max(...key.angles.map((angle, axis) => Math.abs(angle - before.angles[axis]))) / 4);
        for (let step = 1; step < steps; step++) {
          const mix = step / steps;
          add(before.time + (key.time - before.time) * mix, before.angles.map((angle, axis) => angle + (key.angles[axis] - angle) * mix));
        }
      }
      add(key.time, key.angles);
    });
    add(motion.duration, own.at(-1).angles);
    tracks.push({ joint, times: times.map(entry => entry.time), rotations: times.map(entry => quaternion(entry.angles)) });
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
function rotation([pitch, yaw, roll]) {
  const x = pitch * Math.PI / 180, y = yaw * Math.PI / 180, z = roll * Math.PI / 180;
  const sx = Math.sin(x), sy = Math.sin(y), sz = Math.sin(z);
  const cx = Math.cos(x), cy = Math.cos(y), cz = Math.cos(z);
  return [
    cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx,
    sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx,
    -sy, cy * sx, cy * cx,
  ];
}

// The angles of every joint at a time: linear between a joint's keys, held before its first and after its last.
export function sampleMotion(joints, { duration, loop, keys }, time) {
  let at = time;
  if (loop && duration > 0) at = ((time % duration) + duration) % duration;
  else at = Math.min(Math.max(time, 0), duration);
  const tracks = byJoint(keys);
  return joints.map(({ name }) => {
    const own = tracks.get(name);
    if (!own) return [0, 0, 0];
    if (at <= own[0].time) return own[0].angles;
    let lo = 0, hi = own.length - 1;
    if (at > own[hi].time) return own[hi].angles;
    // Lower bound, including exact hits. Preserve the evaluation order
    // of the linear scan at a key so existing frames remain bit-exact.
    while (hi - lo > 1) {
      const middle = (lo + hi) >> 1;
      if (at > own[middle].time) lo = middle;
      else hi = middle;
    }
    const mix = (at - own[lo].time) / (own[hi].time - own[lo].time);
    const a = own[lo].angles, b = own[hi].angles;
    return [a[0] + (b[0] - a[0]) * mix, a[1] + (b[1] - a[1]) * mix, a[2] + (b[2] - a[2]) * mix];
  });
}

// One [3 × 3 rotation, translation] per joint taking rest-pose points to posed points.
export function jointTransforms(joints, angles, blend) {
  const next = blend?.amount > 0 && sampleMotion(joints, blend.clip, blend.seconds);
  const slots = parents(joints);
  const result = [];
  for (let at = 0; at < joints.length; at++) {
    const joint = joints[at];
    // Interpolate local rotations before following the joint's parent.
    // Blending matrices after composition would shrink rotating limbs.
    const r = !next ? rotation(angles[at]) : blend.amount === 1 ? rotation(next[at])
      : rotationMatrix(slerp(quaternion(angles[at]), quaternion(next[at]), blend.amount));
    const p = joint.at;
    // Turn about the joint's own rest position, then follow the parent.
    let turn = r;
    const x = p[0] - (r[0] * p[0] + r[1] * p[1] + r[2] * p[2]);
    const y = p[1] - (r[3] * p[0] + r[4] * p[1] + r[5] * p[2]);
    const z = p[2] - (r[6] * p[0] + r[7] * p[1] + r[8] * p[2]);
    const move = [x, y, z];
    if (slots[at] >= 0) {
      const [pr, pm] = result[slots[at]];
      turn = new Array(9);
      for (let row = 0, i = 0; row < 3; row++, i += 3) {
        const a = pr[i], b = pr[i + 1], c = pr[i + 2];
        for (let j = 0; j < 3; j++) turn[i + j] = a * r[j] + b * r[j + 3] + c * r[j + 6];
        move[row] = a * x + b * y + c * z + pm[row];
      }
    }
    result.push([turn, move]);
  }
  return result;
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
