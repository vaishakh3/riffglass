import assert from 'node:assert/strict';
import test from 'node:test';
import { shadowReport } from '../benchmarks/game-shadows-report.mjs';
import { paired } from '../benchmarks/paired-samples.mjs';

const hash = n => n.toString(16).padStart(64, '0');
const adapter = { name: 'SwiftShader', samples: 4 };
function fixture(file) {
  const game = file.split('-')[0];
  const pictures = file.endsWith('-pixels.json'), still = file.endsWith('-still.json');
  const zephyr = game === 'Zephyr', start = pictures ? 1 : zephyr ? 50 : 36;
  const frames = pictures ? (zephyr ? 224 : 252) : 32;
  const hashes = Array.from({ length: frames }, (_, i) => hash(start + (still ? 0 : i)));
  function run(engine, scale) {
    const shadows = still ? 0 : engine === 'candidate' ? 1 : 2;
    const rows = hashes.map((_, i) => [
      pictures || i < 16 ? 0 : 1, pictures ? 0 : scale * (i + 1),
      5 + shadows, 40, shadows, 10 * shadows, +!still, +still, 0, 0, 0,
    ]);
    return { engine, adapter: { ...adapter }, hashes: hashes.slice(), rows };
  }
  const runs = pictures ? [[run('candidate'), run('baseline')]] :
    Array.from({ length: 5 }, (_, i) => [
      run('candidate', 1), run('baseline', 4), run('baseline', 4), run('candidate', i === 2 ? 16 : 4),
    ]);
  const data = {
    game, start, frames: pictures ? 0 : frames, still, pictures, smoke: false, width: 640, height: 360,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'], node: 'v24.1.0', cpu: 'test', browser: '1.2.3.4',
    lock: hash(401), candidate: hash(402), baseline: hash(403), graphics: hash(404), poses: hash(zephyr ? 405 : 406),
    completion: 'gl.readPixels full RGBA8', columns: ['submitMs', 'completeMs', 'calls', 'triangles',
      'shadowCalls', 'shadowTriangles', 'shadowMaps', 'reusedShadowMaps', 'uploads', 'uploadedBytes', 'geometryBytes'],
    runs, failures: [],
  };
  if (!pictures) {
    data.submitMsP50 = { unavailable: 'Below timer resolution' };
    for (const [name, frame, column] of [['submitMsP95', 30, 0], ['completeMsP50', 15, 1], ['completeMsP95', 30, 1]]) {
      const { riffglass, three, ...spread } = paired(runs, run => run.rows[frame][column]);
      data[name] = { candidate: riffglass, baseline: three, ...spread };
    }
  }
  return data;
}

const files = Object.fromEntries(['Zephyr', 'Aphelion'].flatMap(game =>
  ['pixels', 'motion', 'still'].map(mode => {
    const name = game + '-' + mode + '.json';
    return [name, JSON.stringify(fixture(name))];
  })));

test('shadow report preserves session spread, per-run percentiles and unavailable measurements', () => {
  const { games } = shadowReport(file => files[file]);
  assert.equal(games.Zephyr.pixels.framesPerRun, 224);
  assert.equal(games.Aphelion.pixels.framesPerRun, 252);
  const { motion, still } = games.Aphelion;
  assert.equal(motion.runs, 20);
  assert.equal(motion.distinctFrames, 32);
  assert.equal(still.distinctFrames, 1);
  assert.equal(motion.submitMsP50.unavailable, 'Below timer resolution');
  assert.equal(motion.submitMsP95.ratio, 1);
  assert.deepEqual(motion.zeroSubmissions, { candidate: 160, baseline: 160 });
  assert.equal(games.Aphelion.pixels.zeroSubmissions, undefined);
  assert.equal(motion.workPerFrame.shadowTriangles.ratio, 0.5);
  assert.equal(still.workPerFrame.shadowTriangles.ratio, null);
  const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-10);
  for (const [score, frame] of [[motion.completeMsP50, 16], [motion.completeMsP95, 31]]) {
    close(score.baseline, 4 * frame);
    close(score.candidate, 2 * frame * 2 ** 0.2);
    close(score.ratio, 0.5 * 2 ** 0.2);
    assert.deepEqual(score.ratios, [0.5, 0.5, 1, 0.5, 0.5]);
    close(score.interval[0], 0.5);
    close(score.interval[1], 0.5 * 2 ** 0.6);
  }
});

function reject(mode, edit, reason) {
  const file = 'Zephyr-' + mode + '.json';
  const data = JSON.parse(files[file]);
  edit(data, data.runs[0][0]);
  assert.throws(() => shadowReport(name => name === file ? JSON.stringify(data) : files[name]), reason);
}

test('shadow report rejects broken recordings, mixed renderers, drift and relabeled sessions', () => {
  reject('pixels', (d, run) => run.hashes.pop(), /recorded ticks/);
  reject('pixels', d => d.runs[0][1].hashes.reverse(), /RGBA hashes/);
  reject('pixels', d => d.smoke = true, /protocol/);
  reject('pixels', d => d.candidate = d.baseline, /equal/);
  reject('pixels', d => d.failures.push('GL'), /protocol/);
  reject('pixels', (d, run) => run.rows[0][4] = -1, /work counters/);
  reject('motion', d => d.candidate = hash(500), /environment/);
  reject('motion', d => d.runs[3][1].adapter.samples = 2, /adapter/);
  reject('motion', d => d.runs.pop(), /browser sessions/);
  reject('motion', d => d.runs[1].shift(), /renderer order/);
  reject('motion', d => d.runs.flat().forEach(run => run.hashes.reverse()), /RGBA hashes/);
  reject('motion', (d, run) => run.rows[1][1] = 0, /completion time/);
  reject('motion', d => d.completeMsP95.interval[0] = 0, /statistics/);
  reject('motion', d => d.poses = hash(501), /protocol/);
  reject('still', d => d.runs.flat().forEach(run => run.hashes.fill(hash(51))), /RGBA hashes/);
});
