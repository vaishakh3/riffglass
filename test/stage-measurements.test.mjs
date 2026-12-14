import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pictureDifference } from '../benchmarks/picture-difference.mjs';
import { decodeStill } from '../src/ingest.mjs';
import test from 'node:test';
import { paired, percentile } from '../benchmarks/paired-samples.mjs';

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

test('pose reports retain all six paired runs and independent checks of bounds and palette data', () => {
  for (const kind of ['moth', 'rig']) {
    const reports = ['even', 'stagger'].map(mode =>
      JSON.parse(readFileSync(new URL(`../docs/benchmarks/pose-${kind}-${mode}.json`, import.meta.url))));
    const [even, staggered] = reports;
    assert.deepEqual(reports.map(row => row.phases), ['even', 'staggered']);
    for (const key of ['currentSHA256', 'referenceSHA256', 'sourceSHA256']) assert.equal(even[key], staggered[key]);
    for (const key of ['paletteSHA256', 'boundsSHA256']) {
      assert.notEqual(even[key], staggered[key]);
      for (const row of reports) assert.match(row[key], /^[\da-f]{64}$/);
    }
    for (const row of reports) {
      assert.notEqual(row.currentSHA256, row.referenceSHA256);
      assert.equal(row.joints, kind === 'moth' ? 0 : 17);
      assert.deepEqual([row.frames, row.actors, row.blocks.length], [144, 72, 6]);
      assert.deepEqual(row.order, ['current', 'reference', 'reference', 'current']);
      for (const key of ['msPerFrame', 'cpuPerFrame', 'median', 'p95', 'p99']) {
        const { riffglass, three, ratio, interval } = paired(row.blocks, run => run[key]);
        const saved = row[key];
        for (const [i, value] of [saved.current, saved.reference, saved.ratio, ...saved.interval].entries()) {
          assert.ok(Math.abs(value - [riffglass, three, ratio, ...interval][i]) < 1e-9);
        }
      }
    }
  }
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
