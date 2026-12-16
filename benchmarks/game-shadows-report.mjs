// node benchmarks/game-shadows-report.mjs INPUT_DIR OUT.json
// Verify the six files from game-shadows.md without running either renderer.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { paired, percentile } from './paired-samples.mjs';

const games = { Zephyr: { start: 50, ticks: 224 }, Aphelion: { start: 36, ticks: 252 } };
const columns = ['submitMs', 'completeMs', 'calls', 'triangles', 'shadowCalls', 'shadowTriangles',
  'shadowMaps', 'reusedShadowMaps', 'uploads', 'uploadedBytes', 'geometryBytes'];
const settings = {
  width: 640, height: 360, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  completion: 'gl.readPixels full RGBA8',
};
const digest = /^[0-9a-f]{64}$/;
const engines = ['candidate', 'baseline'];

function timings(runs) {
  const scores = {};
  for (const index of [0, 1]) for (const q of [0.5, 0.95]) {
    const name = columns[index] + 'P' + q * 100;
    const perRun = run => percentile(run.rows.map(row => row[index]), q);
    if (index === 0 && runs.flat().some(run => perRun(run) === 0)) {
      scores[name] = { unavailable: 'Below timer resolution' };
    } else {
      const { riffglass, three, ...spread } = paired(runs, perRun);
      scores[name] = { candidate: riffglass, baseline: three, ...spread };
    }
  }
  return scores;
}

// Ratios compare arithmetic means across equally long runs. An idle baseline has no ratio.
function work(runs, pictures) {
  const groups = engines.map(engine => runs.flat().filter(run => run.engine === engine).flatMap(run => run.rows));
  const workPerFrame = {};
  for (const [index, name] of columns.entries()) {
    if (index < 2) continue;
    const [candidate, baseline] = groups.map(rows => rows.reduce((sum, row) => sum + row[index], 0) / rows.length);
    workPerFrame[name] = { candidate, baseline, ratio: baseline ? candidate / baseline : null };
  }
  if (pictures) return { workPerFrame };
  const [candidate, baseline] = groups.map(rows => rows.filter(row => row[0] === 0).length);
  return { workPerFrame, zeroSubmissions: { candidate, baseline } };
}

function verifyRuns(runs, adapter, hashes, pictures, still) {
  const order = pictures ? engines : ['candidate', 'baseline', 'baseline', 'candidate'];
  assert.equal(runs.length, pictures ? 1 : 5, 'browser sessions');
  const distinct = new Set(hashes).size;
  assert.ok(still ? distinct === 1 : distinct > 1, 'unexpected motion');
  for (const block of runs) {
    assert.deepEqual(block.map(run => run.engine), order, 'renderer order');
    for (const run of block) {
      assert.deepEqual(run.adapter, adapter, 'adapter');
      assert.deepEqual(run.hashes, hashes, 'RGBA hashes');
      assert.equal(run.rows.length, hashes.length, 'frame count');
      for (const row of run.rows) {
        assert.equal(row.length, columns.length, 'frame columns');
        const [submit, complete, calls, triangles, shadowCalls, , maps, reused] = row;
        assert.ok(Number.isFinite(submit) && submit >= 0 && Number.isFinite(complete) && complete >= submit);
        assert.ok(pictures ? complete === 0 : complete > 0, 'completion time');
        assert.ok(row.slice(2).every(v => Number.isSafeInteger(v) && v >= 0), 'work counters');
        assert.ok(calls >= shadowCalls && triangles > 0 && maps + reused === 1, 'sun map counters');
      }
    }
  }
  return distinct;
}

export function shadowReport(read) {
  const report = { format: 'riffglass.game-shadows/1', settings, environment: null, games: {} };
  for (const [game, { start, ticks }] of Object.entries(games)) {
    const summary = report.games[game] = {};
    let pixels;
    for (const mode of ['pixels', 'motion', 'still']) {
      const file = game + '-' + mode + '.json';
      const bytes = read(file);
      try {
        const { runs, ...header } = JSON.parse(bytes);
        const { node, cpu, browser, candidate, baseline, graphics, lock, poses } = header;
        const adapter = runs[0][0].adapter;
        const identity = { node, cpu, browser, candidate, baseline, graphics, lock };
        if (!report.environment) {
          assert.match(node, /^v24\.\d+\.\d+$/);
          assert.match(cpu, /\S/);
          assert.match(browser, /^\d+\.\d+\.\d+\.\d+$/);
          assert.match(adapter.name, /SwiftShader/);
          assert.equal(adapter.samples, 4);
          for (const hash of [candidate, baseline, graphics, lock]) assert.match(hash, digest);
          assert.notEqual(candidate, baseline);
          report.environment = { ...identity, adapter };
        }
        assert.deepEqual({ ...identity, adapter }, report.environment, 'environment or renderer mismatch');
        const pictures = mode === 'pixels', still = mode === 'still';
        if (pictures) {
          assert.match(poses, digest);
          summary.poses = poses;
          pixels = runs[0][0].hashes;
          assert.equal(pixels.length, ticks, 'recorded ticks');
          for (const hash of pixels) assert.match(hash, digest);
        }
        const hashes = pictures ? pixels : Array.from({ length: 32 }, (_, i) => pixels[start - 1 + (still ? 0 : i)]);
        const distinctFrames = verifyRuns(runs, adapter, hashes, pictures, still);
        const scores = pictures ? {} : timings(runs);
        const expected = {
          game, start: pictures ? 1 : start, frames: pictures ? 0 : 32, still, pictures, smoke: false,
          ...settings, columns, failures: [], poses: summary.poses, ...identity, ...scores,
        };
        assert.deepEqual(header, expected, 'protocol or declared statistics mismatch');
        summary[mode] = {
          file, sha256: createHash('sha256').update(bytes).digest('hex'), start: header.start,
          framesPerRun: hashes.length, distinctFrames, sessions: runs.length, runs: runs.flat().length,
          ...scores, ...work(runs, pictures),
        };
      } catch (error) {
        throw new Error(file + ' — ' + error.message, { cause: error });
      }
    }
  }
  assert.notEqual(report.games.Zephyr.poses, report.games.Aphelion.poses, 'duplicate pose recording');
  return report;
}

if (import.meta.main) {
  const [dir, out] = process.argv.slice(2);
  if (process.argv.length !== 4) throw new Error('Use INPUT_DIR OUT.json.');
  const report = shadowReport(file => readFileSync(join(dir, file)));
  writeFileSync(out, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
}
