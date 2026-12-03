// Joints, keyed joint rotations and linear-blend skinning of triangle meshes. Angles are degrees, lengths metres, times seconds.
export const jointLimit = 64;
export const jointKeyLimit = 4096;
export const clipLimit = 16;

const quaternion = ([pitch, yaw, roll]) => {
  const [sx, sy, sz] = [pitch, yaw, roll].map(angle => Math.sin(angle * Math.PI / 360));
  const [cx, cy, cz] = [pitch, yaw, roll].map(angle => Math.cos(angle * Math.PI / 360));
  // Z · Y · X, matching rotation() below; [x, y, z, w].
  return [
    cz * cy * sx - sz * sy * cx, cz * sy * cx + sz * cy * sx, sz * cy * cx - cz * sy * sx, cz * cy * cx + sz * sy * sx,
  ];
};

// The rotation track of each keyed joint as [times, quaternions]. An interchange file turns between keys along the
// shortest arc, whereas a motion runs each angle linearly, so a span is cut into steps of at most 4°.
export function rotationTracks(joints, motion) {
  const tracks = [];
  joints.forEach(({ name }, joint) => {
    const own = motion.keys.filter(key => key.joint === name);
    if (!own.length) return;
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
export function skeletonProblem(joints) {
  if (!joints.length || joints.length > jointLimit) return `A skeleton has 1–${jointLimit} joints.`;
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
  const [sx, sy, sz] = [pitch, yaw, roll].map(angle => Math.sin(angle * Math.PI / 180));
  const [cx, cy, cz] = [pitch, yaw, roll].map(angle => Math.cos(angle * Math.PI / 180));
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
  return joints.map(({ name }) => {
    const own = keys.filter(key => key.joint === name);
    if (!own.length) return [0, 0, 0];
    if (at <= own[0].time) return own[0].angles;
    for (let index = 1; index < own.length; index++) {
      const [before, after] = [own[index - 1], own[index]];
      if (at <= after.time) {
        const mix = (at - before.time) / (after.time - before.time);
        return before.angles.map((angle, axis) => angle + (after.angles[axis] - angle) * mix);
      }
    }
    return own.at(-1).angles;
  });
}

// One [3 × 3 rotation, translation] per joint taking rest-pose points to posed points.
export function jointTransforms(joints, angles) {
  const index = new Map(joints.map((joint, at) => [joint.name, at]));
  const result = [];
  joints.forEach((joint, at) => {
    const r = rotation(angles[at]);
    const p = joint.at;
    // Turn about the joint's own rest position, then follow the parent.
    let turn = r;
    let move = [0, 1, 2].map(row => p[row] - (r[row * 3] * p[0] + r[row * 3 + 1] * p[1] + r[row * 3 + 2] * p[2]));
    if (joint.parent !== undefined) {
      const [pr, pm] = result[index.get(joint.parent)];
      turn = Array.from({ length: 9 }, (_, cell) => {
        const [row, column] = [Math.floor(cell / 3), cell % 3];
        return pr[row * 3] * r[column] + pr[row * 3 + 1] * r[3 + column] + pr[row * 3 + 2] * r[6 + column];
      });
      move = [0, 1, 2].map(row => pr[row * 3] * move[0] + pr[row * 3 + 1] * move[1] + pr[row * 3 + 2] * move[2] + pm[row]);
    }
    result.push([turn, move]);
  });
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
