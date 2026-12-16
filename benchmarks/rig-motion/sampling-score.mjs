// Keep the original oriented bind match from scores.mjs. It is private there,
// and changing that module would change the registered study's runner.
import { meshBuffers } from '../../src/artifacts.mjs';
import { createShapeMotion } from '../../src/shape-motion.mjs';
import { rigTransforms } from '../../src/skeleton.mjs';
import assert from 'node:assert/strict';

const tolerance = 0.00001;
const cell = x => Math.floor(x / (2 * tolerance));
const key = (x, y, z) => x + ',' + y + ',' + z;
const xyz = (pose, corner) => Array.from(pose.subarray(3 * corner, 3 * corner + 3));
const advance = (i, k) => i - i % 3 + (i + k) % 3;

function checkPose(pose, corners) {
  assert.ok(pose instanceof Float64Array && pose.length === corners * 3, 'wrong pose or corner count');
  for (let i = 0; i < pose.length; i++) if (!Number.isFinite(pose[i])) throw Error('nonfinite coordinate at ' + i);
}

function distance(a, i, b, j) {
  const x = a[3 * i] - b[3 * j], y = a[3 * i + 1] - b[3 * j + 1], z = a[3 * i + 2] - b[3 * j + 2];
  return Math.sqrt(x * x + y * y + z * z);
}

function pair(reference, bind, corners) {
  checkPose(reference, corners);
  checkPose(bind, corners);
  const cells = new Map();
  for (let i = 0; i < corners; i++) {
    const bin = key(cell(bind[3 * i]), cell(bind[3 * i + 1]), cell(bind[3 * i + 2]));
    if (!cells.has(bin)) cells.set(bin, []);
    cells.get(bin).push(i);
  }
  const map = new Uint32Array(corners), used = new Uint8Array(corners / 3);
  let max = 0;
  for (let i = 0; i < corners; i += 3) {
    const x = cell(reference[3 * i]), y = cell(reference[3 * i + 1]), z = cell(reference[3 * i + 2]);
    const reversed = new Set();
    let first = -1;
    // The first reference corner may lie across any cell boundary.
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
      const candidates = cells.get(key(x + a, y + b, z + c));
      if (!candidates) continue;
      for (const j of candidates) {
        if (distance(reference, i, bind, j) > tolerance) continue;
        const p = advance(j, 1), q = advance(j, 2);
        if (distance(reference, i + 1, bind, q) <= tolerance && distance(reference, i + 2, bind, p) <= tolerance) {
          reversed.add(Math.floor(j / 3));
        }
        if (distance(reference, i + 1, bind, p) > tolerance || distance(reference, i + 2, bind, q) > tolerance) continue;
        assert.equal(first, -1, 'ambiguous bind triangle ' + i / 3);
        first = j;
      }
    }
    if (first < 0) throw Error((reversed.size ? 'reversed' : 'unmatched') + ' bind triangle ' + i / 3);
    const face = Math.floor(first / 3);
    assert.ok(!used[face] && !reversed.has(face), 'ambiguous bind triangle ' + i / 3);
    used[face] = 1;
    for (let k = 0; k < 3; k++) {
      map[i + k] = advance(first, k);
      max = Math.max(max, distance(reference, i + k, bind, map[i + k]));
    }
  }
  return { map, bindMaxMm: 1000 * max };
}

// Compute one pose at a time. Use the playback kernels directly on imported
// tracks, with seconds clamped by each channel at its ends. No loop or blend.
const { shapeAmount } = createShapeMotion({});
export function openPose(mesh, target, clip) {
  const { positions, skin, weights, joints, shapes = [], shapeClips = [], groups } = meshBuffers(mesh);
  assert.ok(skin?.rig && mesh.every(p => p.skin === skin), 'Expected one imported skin');
  const rig = skin.joints.map(j => ({ name: j.name, parent: j.parent ?? null }));
  assert.equal(rig.length, target.rig.length);
  for (const joint of target.rig) assert.deepEqual(rig.find(j => j.name === joint.name), joint);
  const selected = skin.clips.filter(c => c.name === clip.name);
  assert.equal(selected.length, 1, 'Missing or duplicate motion');
  const [motion] = selected;
  assert.ok(Math.abs(motion.duration * 1000 - clip.period) <= 0.01, 'Wrong duration');
  assert.deepEqual(shapes.map(s => s.name), target.shapes);
  const tracks = shapeClips.filter(c => c.name === clip.name).flatMap(c => c.tracks);
  assert.deepEqual(tracks.map(t => t.shape), target.shapes);
  assert.ok(tracks.length <= 1, 'Only the open shape is supported');
  const amount = seconds => tracks.length ? shapeAmount(tracks[0], seconds) : 0;
  const indices = groups.flatMap(g => Array.from(g.indices));
  assert.equal(indices.length, clip.triangles * 3);
  const vertices = new Float64Array(positions.length);
  const result = new Float64Array(indices.length * 3);
  function corners(points) {
    for (let n = 0; n < indices.length; n++) {
      const k = indices[n] * 3;
      result[n * 3] = points[k];
      result[n * 3 + 1] = points[k + 1];
      result[n * 3 + 2] = points[k + 2];
    }
    return result;
  }
  function pose(ms) {
    const transforms = rigTransforms(skin, motion, ms / 1000);
    const delta = shapes[0]?.positions, open = amount(ms / 1000);
    for (let i = 0, j = 0; i < positions.length; i += 3, j += 4) {
      let x = positions[i], y = positions[i + 1], z = positions[i + 2];
      if (delta) {
        x += delta[i] * open;
        y += delta[i + 1] * open;
        z += delta[i + 2] * open;
      }
      let a = 0, b = 0, c = 0;
      for (let k = j; k < j + 4; k++) {
        const w = weights[k];
        if (!w) continue;
        const [r, m] = transforms[joints[k]];
        a += w * (r[0] * x + r[1] * y + r[2] * z + m[0]);
        b += w * (r[3] * x + r[4] * y + r[5] * z + m[1]);
        c += w * (r[6] * x + r[7] * y + r[8] * z + m[2]);
      }
      vertices[i] = a;
      vertices[i + 1] = b;
      vertices[i + 2] = c;
    }
    return corners(vertices);
  }
  return { bind: corners(positions).slice(), pose, ...(tracks.length && { openAt500: amount(0.5) }) };
}

function bucket() {
  return { times: 0, corners: 0, over1mm: 0, sumSquares: 0, maxMm: -1 };
}

// Include index repeats. Keep only opening poses and one current pose per file.
export function compare(clip, times, reference, reader) {
  assert.ok(times[0] === 0 && times.at(-1) === clip.period &&
    times.every((t, i) => Number.isFinite(t) && (!i || t > times[i - 1])), 'Invalid clock');
  const original = new Set(clip.times), present = new Set(times);
  assert.ok(clip.times.every(t => present.has(t)), 'Missing original samples');
  for (let t = 0; t <= clip.period; t += 5) assert.ok(present.has(t), 'Missing 5 ms sample');
  const count = clip.triangles * 3;
  const { map, bindMaxMm } = pair(reference.bind, reader.bind, count);
  const sets = { all: bucket(), original: bucket(), extra: bucket(),
    frameStarts: bucket(), intermediate: bucket(), endpoint: bucket() };
  const movement = { native: 0, returned: 0 }, closure = {};
  let startA, startB;
  const peaks = {};
  for (const timeMs of times) {
    const a = reference.pose(timeMs), b = reader.pose(timeMs);
    checkPose(a, count);
    checkPose(b, count);
    if (!timeMs) { startA = a.slice(); startB = b.slice(); }
    let sum = 0, over = 0, max = -1, at, moveA = 0, moveB = 0;
    for (let i = 0; i < count; i++) {
      const j = map[i], mm = 1000 * distance(a, i, b, j);
      sum += mm * mm;
      if (mm > 1) over++;
      if (mm > max) { max = mm; at = i; }
      moveA = Math.max(moveA, distance(a, i, startA, i) * 1000);
      moveB = Math.max(moveB, distance(b, j, startB, j) * 1000);
    }
    assert.ok([sum, moveA, moveB].every(Number.isFinite), 'Invalid distance');
    movement.native = Math.max(movement.native, moveA);
    movement.returned = Math.max(movement.returned, moveB);
    if (timeMs === clip.period) Object.assign(closure, { native: moveA, returned: moveB });
    if (timeMs === clip.period - 1 || (clip.name === 'cruise' && timeMs === 2100) ||
        (reference.openAt500 !== undefined && timeMs === 500)) peaks[timeMs] = max;
    const phase = timeMs === clip.period ? sets.endpoint : timeMs % 40 ? sets.intermediate : sets.frameStarts;
    for (const set of [sets.all, original.has(timeMs) ? sets.original : sets.extra, phase]) {
      set.times++;
      set.corners += count;
      set.over1mm += over;
      set.sumSquares += sum;
      if (max <= set.maxMm) continue;
      const j = map[at];
      set.maxMm = max;
      set.worst = { timeMs, triangle: Math.floor(at / 3), corner: at % 3,
        readerTriangle: Math.floor(j / 3), readerCorner: j % 3, native: xyz(a, at), returned: xyz(b, j) };
    }
  }
  for (const set of Object.values(sets)) {
    assert.ok(set.corners, 'Empty sample group');
    set.rmsMm = Math.sqrt(set.sumSquares / set.corners);
    delete set.sumSquares;
  }
  const errors = [], openAt500 = {};
  if (sets.all.maxMm > 1) errors.push('Maximum corner error exceeds 1 mm');
  for (const [label, data] of [['native', reference], ['returned', reader]]) {
    if (closure[label] > 1) errors.push(label + ' end-to-start displacement exceeds 1 mm');
    if (movement[label] <= 10) errors.push(label + ' motion never exceeds 10 mm');
    if (data.openAt500 !== undefined) {
      openAt500[label] = data.openAt500;
      if (!(Math.abs(data.openAt500 - 0.8) <= 0.001)) errors.push(label + ' open is outside 0.8 ± 0.001');
    }
  }
  return { ...sets, bindMaxMm, movementMm: movement, endToStartMm: closure,
    selectedMaxMm: peaks, openAt500, errors };
}
