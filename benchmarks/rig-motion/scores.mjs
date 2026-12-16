// Triangle corners are in world metres. Fix the oriented bind correspondence
// once, independently of all animated positions and the ordering of the mesh.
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

function statistics({ values, times, worst }) {
  values.sort();
  const n = values.length;
  const left = values[Math.floor((n - 1) / 2)], right = values[Math.floor(n / 2)];
  return { times, corners: n, medianMm: (left + right) / 2, p95Mm: values[Math.ceil(n * 95 / 100) - 1],
    maxMm: values[n - 1], worst };
}

export function createScorer({ bind, referenceBind, times, clip: { name, period, triangles } }) {
  assert.ok(typeof name === 'string' && name.trim() && Number.isSafeInteger(period) && period >= 2, 'invalid clip');
  assert.ok(Number.isSafeInteger(triangles) && triangles > 0, 'invalid triangle count');
  const corners = triangles * 3;
  const ticks = Array.from(times);
  const regular = Math.ceil(period / 20);
  assert.equal(ticks.length, regular + ((period - 1) % 20 ? 2 : 1), 'missing or extra times');
  ticks.forEach((t, i) => assert.equal(t, i < regular ? 20 * i : i === ticks.length - 1 ? period : period - 1,
    'invalid sample time'));
  const { map, bindMaxMm } = pair(referenceBind, bind, corners);
  const group = t => t === period ? 'endpoint' : t % 40 === 0 ? 'frameStarts' : 'intermediate';
  // Each group gets a contiguous segment. Sorting all distances only after
  // recording the group summaries avoids a second allocation of the data.
  const values = new Float64Array(ticks.length * corners);
  const groups = {};
  let offset = 0;
  for (const key of ['frameStarts', 'intermediate', 'endpoint']) {
    const count = ticks.filter(t => group(t) === key).length;
    const end = offset + count * corners;
    groups[key] = { times: count, values: values.subarray(offset, end), cursor: 0, peak: -1 };
    offset = end;
  }
  let index = 0, opening, referenceOpening, maxMovementMm = 0, referenceMovementMm = 0;
  let endToStartMm, referenceEndToStartMm, peak = -1, worst, result;

  function sample(timeMs, reference, reader) {
    assert.ok(index < ticks.length && timeMs === ticks[index], 'missing, repeated or out-of-order time');
    checkPose(reference, corners);
    checkPose(reader, corners);
    if (!index) {
      opening = reader.slice();
      referenceOpening = reference.slice();
    }
    const bucket = groups[group(timeMs)];
    let max = -1, at, motion = 0, expected = 0;
    for (let i = 0; i < corners; i++) {
      const j = map[i];
      const mm = 1000 * distance(reference, i, reader, j);
      bucket.values[bucket.cursor + i] = mm;
      if (mm > max) { max = mm; at = i; }
      motion = Math.max(motion, 1000 * distance(reader, j, opening, j));
      expected = Math.max(expected, 1000 * distance(reference, i, referenceOpening, i));
    }
    assert.ok([max, motion, expected].every(Number.isFinite), 'nonfinite distance');
    bucket.cursor += corners;
    if (max > bucket.peak) {
      const j = map[at];
      bucket.peak = max;
      bucket.worst = { timeMs, triangle: Math.floor(at / 3), corner: at % 3,
        readerTriangle: Math.floor(j / 3), readerCorner: j % 3,
        reference: xyz(reference, at), reader: xyz(reader, j) };
      if (max > peak) { peak = max; worst = bucket.worst; }
    }
    maxMovementMm = Math.max(maxMovementMm, motion);
    referenceMovementMm = Math.max(referenceMovementMm, expected);
    if (timeMs === period) { endToStartMm = motion; referenceEndToStartMm = expected; }
    index++;
  }

  function finish() {
    if (result) return result;
    assert.equal(index, ticks.length, 'missing sample times');
    const errors = [];
    if (peak > 1) errors.push('Maximum corner error exceeds 1 mm.');
    if (endToStartMm > 1) errors.push('End-to-start displacement exceeds 1 mm.');
    if (maxMovementMm <= 10) errors.push('No corner moved more than 10 mm.');
    const frameStarts = statistics(groups.frameStarts);
    const intermediate = statistics(groups.intermediate);
    const endpoint = statistics(groups.endpoint);
    const all = statistics({ times: ticks.length, values, worst });
    result = { pass: !errors.length, errors, clip: name, period, triangles, times: ticks.length, corners: values.length,
      bindMaxMm, maxMovementMm, endToStartMm, referenceMovementMm, referenceEndToStartMm,
      all, frameStarts, intermediate, endpoint };
    return result;
  }
  return { sample, finish };
}
