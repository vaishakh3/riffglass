import assert from 'node:assert/strict';
import test from 'node:test';
import { score } from '../benchmarks/shot-reuse/run.mjs';
import { hash } from '../src/project.mjs';

const range = (n, start = 0) => Array.from({ length: n }, (_, i) => i + start);

function example() {
  function row(version, ids, draws) {
    const png = ids.map(i => hash('png' + i)), frames = ids.length;
    const samples = frames * 6000;
    return {
      source: hash('source' + version), fingerprint: hash('code' + version),
      glbs: [hash('original'), hash('editable')], frames, reusedDelivery: false,
      draws, reusedFrames: frames - draws.length, camera: ids.map(i => hash('camera' + i)),
      png, frameDigest: hash(png.join('')), movie: hash('movie' + version),
      decoded: ids.map(i => hash('video' + i)), wav: hash('audio' + samples),
      samples: [samples, samples], meanSSIM: 0.99, minSSIM: 0.96,
    };
  }
  const first = row(1, range(24), range(24));
  const angle = row(2, [...range(8), ...range(8, 40), ...range(8, 16)], range(8, 8));
  // Four matching phases within the retimed middle cut. Reuse only the two outer cuts.
  const duration = row(3, [...range(8), 40, 60, 61, 42, 62, 63, 44, 64, 65, 46, 66, 67, ...range(8, 16)], range(12, 8));
  const cold = row => ({ ...structuredClone(row), draws: null, reusedFrames: 0 });
  return { first, repeat: { ...structuredClone(first), draws: [], reusedFrames: 24, reusedDelivery: true },
    angle, duration, coldAngle: cold(angle), coldDuration: cold(duration) };
}

test('matching stored pictures and actual avoided draws are independent', () => {
  const rows = example();
  const summary = score(rows);
  assert.equal(summary.reuseGoal, true);
  assert.deepEqual(summary.angle.hits, [...range(8), ...range(8, 16)]);
  assert.deepEqual(summary.duration.hits, [...range(8), ...range(8, 20)]);
  assert.equal(summary.duration.pngMatches, 20);
  assert.equal(summary.duration.sameIndexMatches, 9);
  assert.equal(summary.duration.protectedHits, 16);
  rows.angle.draws = range(24);
  rows.angle.reusedFrames = 0;
  rows.duration.draws = range(28);
  rows.duration.reusedFrames = 0;
  const misses = score(rows);
  assert.equal(misses.reuseGoal, false);
  assert.equal(misses.angle.pngMatches, 16);
  assert.equal(misses.duration.pngMatches, 20);
  assert.equal(misses.duration.hits.length, 0);
});

test('retimed phase hits cannot substitute for the shifted last cut', () => {
  const rows = example();
  const other = rows.duration;
  other.draws = other.draws.filter(i => i % 3 !== 2);
  other.reusedFrames = 20;
  assert.equal(score(rows).duration.passed, true);
  other.draws.push(20);
  other.reusedFrames--;
  assert.equal(score(rows).duration.passed, false);
});

test('a missing or spurious draw, old movie or altered cold output invalidates the measurement', () => {
  for (const tamper of [
    r => { r.angle.reusedFrames++; },
    r => { r.angle.draws[0] = 0; },
    r => { r.angle.draws[0] = 9; },
    r => { r.repeat.reusedDelivery = false; },
    r => { r.duration.reusedDelivery = true; },
    r => { r.coldDuration.reusedFrames = 1; },
    r => { r.coldAngle.glbs[0] = hash('replaced'); },
    r => { r.coldDuration.samples[0]--; },
    r => { r.coldAngle.decoded[5] = hash('decode'); },
    r => { r.coldDuration.wav = hash('old mix'); },
    r => { r.coldAngle.png.reverse(); },
    r => { r.coldDuration.minSSIM = 0.84; },
    r => { r.coldAngle.camera[7] = hash('eye'); },
    r => { r.repeat.movie = hash('another encode'); },
    r => { delete r.coldAngle; },
  ]) {
    const rows = example();
    tamper(rows);
    assert.throws(() => score(rows), assert.AssertionError, String(tamper));
  }
});

test('a matching cold rerender does not excuse damage to an unrelated shot', () => {
  const rows = example();
  for (const row of [rows.angle, rows.coldAngle]) {
    row.png[17] = hash('corrupt');
    row.frameDigest = hash(row.png.join(''));
  }
  assert.throws(() => score(rows), /Unrelated cut changed/);
});

test('cross-edit H.264 bytes can differ independently from exact source PNG reuse', () => {
  const rows = example();
  rows.angle.decoded[0] = rows.coldAngle.decoded[0] = hash('changed prediction');
  rows.coldAngle.movie = hash('different container bytes');
  const result = score(rows);
  assert.equal(result.reuseGoal, true);
  assert.equal(result.angle.decodedOuterMatches, 15);
  assert.deepEqual(result.coldMovieBytesMatch, [false, true]);
});
