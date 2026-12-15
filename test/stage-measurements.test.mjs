import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { shoalModules } from '../benchmarks/shoal-engine.mjs';
import { pictureDifference } from '../benchmarks/picture-difference.mjs';
import { decodeStill } from '../src/ingest.mjs';
import test from 'node:test';
import { paired, percentile } from '../benchmarks/paired-samples.mjs';

test('the isolated character benchmark serves every dependency of the stage and evaluator', async t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-shoal-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const gpu of [false, true]) {
    for (const file of shoalModules(gpu)) copyFileSync(new URL('../src/' + file, import.meta.url), join(root, file));
    const entries = gpu ? ['stage-gpu.mjs', 'stage-wgsl.mjs'] : ['core.mjs', 'graphics.mjs', 'stage-gl.mjs'];
    for (const file of entries) await import(pathToFileURL(join(root, file)));
  }
});

for (const scene of ['court', 'school', 'moth']) for (const api of ['gl', 'gpu']) {
  const name = `stage-${scene}-${api}`;
  test(name + ' checks pictures in each browser and reports paired frame times', () => {
    const data = JSON.parse(readFileSync(new URL(`../docs/benchmarks/${name}.json`, import.meta.url)));
    const { blocks, checks, order, pictures, summaries } = data;
    assert.deepEqual(data.failures, []);
    assert.ok(data.passed && !data.smoke);
    assert.deepEqual(data.profile.riffglass, data.profile.three);
    assert.deepEqual(order, ['riffglass', 'three', 'three', 'riffglass']);
    assert.equal(pictures.length, 5);
    assert.equal(blocks.length, 6);
    assert.equal(checks.length, blocks.length);
    // Reported savings come from full precision paired ratios. The displayed
    // times are rounded only after taking that ratio.
    const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
    const report = readFileSync(new URL('../docs/benchmarks/stages.md', import.meta.url), 'utf8');
    const label = { court: 'Courtyard', school: '72 mantas', moth: '72 moths' }[scene]
      + ' · ' + (api === 'gpu' ? 'WebGPU' : 'WebGL2');
    const m = summaries.completeP50;
    const title = 'Check README numbers for ' + label;
    const evidence = 'https://github.com/vaishakh3/riffglass/blob/main/docs/benchmarks/stages.md#completed-frames';
    const value = m.riffglass.toFixed(2) + ' ms';
    const emphasis = m.interval[1] < 1 ? '**' : '';
    const savings = ((1 - m.ratio) * 100).toFixed(1);
    assert.ok(readme.includes(`| [${label}](${evidence}) | ${emphasis}${value}${emphasis} | ${m.three.toFixed(2)} ms | ${savings}% |`), title);
    function columns(row, n) {
      const pair = row.riffglass.toFixed(n) + ' / ' + row.three.toFixed(n);
      const interval = row.interval.map(x => x.toFixed(3)).join('–');
      return `${pair} | ${row.ratio.toFixed(3)} (${interval})`;
    }
    for (const [prefix, digits] of [['complete', 2], ['submit', 3]]) {
      const median = columns(summaries[prefix + 'P50'], digits);
      const p95 = columns(summaries[prefix + 'P95'], digits);
      const line = `| [${label}](${name}.json) | ${median} | ${p95} |`;
      assert.ok(report.includes(line), line);
    }
    // Each published image is Three.js at left, Riffglass at right.
    if (process.env.RIFFGLASS_MEDIA_TEST) {
      const png = readFileSync(new URL(`../docs/benchmarks/${name}.png`, import.meta.url));
      const { width, height, pixels } = decodeStill(png, 2 * data.width);
      assert.deepEqual([width, height], [data.width * 2, data.height]);
      const [left, right] = ['three', 'riffglass'].map((key, column) => {
        const rgba = new Uint8Array(width * height * 2);
        for (let y = 0; y < height; y++) {
          const at = (y * 2 + column) * width * 2;
          rgba.set(pixels.subarray(at, at + width * 2), y * width * 2);
        }
        const expected = pictures[0][key].pixelSHA256;
        if (expected) assert.equal(createHash('sha256').update(rgba).digest('hex'), expected);
        return rgba;
      });
      for (const [key, value] of Object.entries(pictureDifference(left, right))) {
        assert.equal(value, pictures[0][key]);
      }
    }
    assert.equal(blocks.length, 6);
    assert.equal(checks.length, blocks.length);
    const hash = scene === 'court' ? 'png' : 'pixelSHA256';
    const hashes = pictures.map(p => [p.riffglass[hash], p.three[hash]]);
    const digest = createHash('sha256').update(JSON.stringify(hashes)).digest('hex');
    for (const [i, runs] of blocks.entries()) {
      const record = checks[i];
      assert.equal(record.block, i);
      assert.equal(record.sha256, digest);
      assert.ok(record.maxMeanRGB <= 4);
      if (scene !== 'court') assert.ok(data.moves && record.maxPosition < 0.001);
      assert.equal(runs.length, order.length);
      for (const rows of runs) {
        assert.equal(rows.length, 30);
        assert.ok(rows.every(([s, c]) => s > 0 && c >= s));
        assert.deepEqual(rows.map(row => row[2]), runs[0].map(row => row[2]));
      }
    }
    for (const [column, kind] of ['submit', 'complete'].entries()) {
      for (const p of [50, 95, 99]) {
        const actual = paired(blocks, rows => percentile(rows.map(row => row[column]), p / 100));
        const expected = summaries[kind + 'P' + p];
        // The final bits of log/exp can differ between JS implementations.
        const numbers = ({ riffglass, three, ratio, ratios, interval }) => [riffglass, three, ratio, ...ratios, ...interval];
        numbers(actual).forEach((v, i) => assert.ok(Math.abs(v - numbers(expected)[i]) < 1e-9));
      }
    }
  });
}

function poseReport(name) {
  return JSON.parse(readFileSync(new URL(`../docs/benchmarks/pose-${name}.json`, import.meta.url)));
}

test('the turned shape comparison accounts for every face and both UV seams', () => {
  const row = JSON.parse(readFileSync(new URL('../docs/benchmarks/revolve.json', import.meta.url)));
  assert.deepEqual(row.order, ['current', 'reference', 'reference', 'current']);
  assert.equal(row.blocks.length, 8);
  assert.deepEqual(row.digests.map(item => item.faces), [4096, 1536, 1024, 4096, 1388]);
  for (const model of row.digests) assert.match(model.sha256, /^[\da-f]{64}$/);
  for (const block of row.blocks) for (const [index, run] of block.entries()) {
    assert.equal(run.faces, 12140);
    assert.equal(run.times.length, 48);
    assert.equal(run.times.every(ms => ms > 0), true);
    const previous = row.order[index] === 'reference';
    assert.equal(run.positions, previous ? 45562 : 13639);
    assert.equal(run.coordinates, previous ? 45562 : 13949);
  }
  for (const [name, score] of Object.entries({
    median: run => percentile(run.times, 0.5), p95: run => percentile(run.times, 0.95),
    positions: run => run.positions, coordinates: run => run.coordinates, cpuMs: run => run.cpuMs,
  })) {
    const { riffglass, three, ratio, ratios, interval } = paired(row.blocks, score);
    const saved = row.results[name];
    const actual = [riffglass, three, ratio, ...ratios, ...interval];
    const reported = [saved.current, saved.reference, saved.ratio, ...saved.ratios, ...saved.interval];
    assert.equal(reported.length, actual.length);
    assert.ok(reported.every((v, i) => Math.abs(v - actual[i]) < 1e-9), name);
  }
});

function verifyPoseReport(row, blocks, joints) {
  assert.equal(row.processPerRun, true);
  assert.deepEqual([row.verificationFrames, row.warmupFrames, row.frames], [144, 432, 432]);
  assert.deepEqual([row.actors, row.joints, row.blocks.length], [72, joints, blocks]);
  assert.deepEqual(row.order, ['current', 'reference', 'reference', 'current']);
  for (const key of ['currentSHA256', 'referenceSHA256', 'sourceSHA256', 'paletteSHA256', 'boundsSHA256']) {
    assert.match(row[key], /^[\da-f]{64}$/);
  }
  for (const key of ['msPerFrame', 'cpuPerFrame', 'median', 'p95', 'p99']) {
    const { riffglass, three, ratio, ratios, interval } = paired(row.blocks, run => run[key]);
    const saved = row[key];
    const actual = [riffglass, three, ratio, ...ratios, ...interval];
    const reported = [saved.current, saved.reference, saved.ratio, ...saved.ratios, ...saved.interval];
    assert.equal(reported.length, actual.length);
    assert.ok(reported.every((v, i) => Math.abs(v - actual[i]) < 1e-9), key);
  }
}

test('pose reports retain paired blocks, isolated warmups and exact palette and bounds checks', () => {
  for (const kind of ['moth', 'rig', 'scene', 'slots-moth', 'slots-rig', 'pack-moth', 'pack-rig']) {
    const reports = ['even', 'stagger'].map(mode => poseReport(`${kind}-${mode}`));
    const [even, staggered] = reports;
    assert.deepEqual(reports.map(row => row.phases), ['even', 'staggered']);
    for (const key of ['currentSHA256', 'referenceSHA256', 'sourceSHA256']) assert.equal(even[key], staggered[key]);
    for (const key of ['paletteSHA256', 'boundsSHA256']) assert.notEqual(even[key], staggered[key]);
    for (const row of reports) {
      assert.notEqual(row.currentSHA256, row.referenceSHA256);
      const recent = kind.includes('-');
      verifyPoseReport(row, recent ? 10 : 6, kind.endsWith('moth') ? 0 : 17);
      if (recent) {
        const original = poseReport(kind.split('-')[1] + (row === even ? '-even' : '-stagger'));
        for (const key of ['sourceSHA256', 'paletteSHA256', 'boundsSHA256']) assert.equal(row[key], original[key]);
      }
    }
  }
  const skeleton = poseReport('sampling');
  verifyPoseReport(skeleton, 6, 17);
  assert.notEqual(skeleton.currentSHA256, skeleton.referenceSHA256);
  const control = poseReport('control');
  verifyPoseReport(control, 10, 0);
  assert.equal(control.currentSHA256, control.referenceSHA256);
  const moths = poseReport('slots-moth-stagger');
  for (const key of ['sourceSHA256', 'paletteSHA256', 'boundsSHA256']) assert.equal(control[key], moths[key]);
});


test('geometry payloads fit the recorded vertex counts and use six bytes per triangle', () => {
  const rows = JSON.parse(readFileSync(new URL('../docs/benchmarks/geometry-buffers.json', import.meta.url)));
  assert.deepEqual(rows.map(row => row.film), ['Vesper', 'Counterlight', 'Homewater', 'FirstLight']);
  for (const { instances, meshes, short, triangles, expandedSHA256, previous, current } of rows) {
    assert.ok(instances >= meshes && meshes > 0 && meshes === short);
    assert.match(expandedSHA256, /^[0-9a-f]{64}$/);
    assert.ok(triangles > 0 && current.vertices <= previous.vertices);
    assert.equal(previous.indexBytes, 12 * triangles);
    assert.equal(current.indexBytes, 6 * triangles);
    for (const result of [previous, current]) {
      assert.ok(result.vertexBytes >= 12 * result.vertices && result.vertices > 0);
      assert.equal(result.bytes, result.vertexBytes + result.indexBytes);
    }
    assert.ok(current.bytes < previous.bytes);
  }
});

test('brushed panels retain the emitter control and both complete reference pictures', () => {
  const path = ext => new URL('../docs/benchmarks/brushed.' + ext, import.meta.url);
  const report = JSON.parse(readFileSync(path('json')));
  const { pictures, materials, lights, width, height, three, probePixels, toIntegral } = report;
  const digest = pixels => createHash('sha256').update(pixels).digest('hex');
  assert.equal(pictures.length, 36);
  assert.equal(pictures.length, materials.length * lights.length);
  assert.equal(three.quarterTurns.length * 2, pictures.length);
  assert.equal(three.pointSHA256.length, pictures.length);
  assert.equal(probePixels, pictures.length * width * height / 100);
  assert.equal(toIntegral.coarse.meanRGB, 0);
  for (const key of ['webgl', 'webgpu', 'three']) {
    const mean = pictures.reduce((acc, row) => acc + row.toIntegral[key].meanRGB, 0) / pictures.length;
    assert.ok(Math.abs(mean - toIntegral[key].meanRGB) < 1e-12);
  }
  assert.ok(pictures.every(row => row.gridMaxChange < 0.001));
  for (const [index, { first, panel, point }] of three.quarterTurns.entries()) {
    assert.equal(first, index * 2);
    const [a, b] = materials.slice(first % materials.length, first % materials.length + 2);
    assert.deepEqual(a.slice(0, 3), b.slice(0, 3));
    assert.equal(b[3] - a[3], 90);
    assert.ok(point.meanRGB > 0);
    assert.notEqual(three.pointSHA256[first], three.pointSHA256[first + 1]);
    assert.equal(panel.meanRGB === 0, pictures[first].sha256.three === pictures[first + 1].sha256.three);
    assert.notEqual(pictures[first].sha256.webgl, pictures[first + 1].sha256.webgl);
  }
  const sheet = decodeStill(readFileSync(path('png')), 3 * width);
  assert.equal(sheet.width, 3 * width);
  assert.equal(sheet.height, 2 * height);
  assert.equal(digest(sheet.pixels), report.sheetSHA256);
  const strips = pictures.filter(row => row.wholePicture);
  assert.equal(strips.length, 2);
  for (const [j, row] of strips.entries()) {
    const columns = [0, 1, 2].map(column => Buffer.concat(Array.from({ length: height }, (_, y) => {
      const start = ((j * height + y) * 3 + column) * 4 * width;
      return sheet.pixels.subarray(start, start + 4 * width);
    })));
    const { wholePicture, sha256 } = row;
    assert.deepEqual(columns.map(digest), [wholePicture.sha256, sha256.webgl, sha256.three]);
    for (const [i, api] of ['webgl', 'three'].entries()) {
      assert.deepEqual(pictureDifference(columns[0], columns[i + 1]), wholePicture.toIntegral[api]);
    }
  }
});
