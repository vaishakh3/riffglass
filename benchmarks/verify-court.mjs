// Compare two saved runs without Chrome. Recompute timing intervals from
// the individual deliveries. When given output directories, hash the media too.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { order, paired } from './paired-samples.mjs';

export function checkDeliveries(ordered, shuffled) {
  const movie = new Map();
  for (const key of ['sourceSHA256', 'fixtureSHA256', 'moduleSHA256', 'node', 'chromium', 'profile', 'host', 'cpu', 'width', 'height']) {
    assert.deepEqual(ordered[key], shuffled[key], 'Mixed benchmark inputs or hosts (' + key + ')');
  }
  for (const key of ['original', 'decoded', 'ffmpeg', 'movies', 'pictures']) {
    assert.deepEqual(ordered.film[key], shuffled.film[key], 'Request order changed ' + key);
  }
  const frames = Array.from({ length: 240 }, (_, i) => i);
  assert.deepEqual(ordered.film.frames, frames);
  assert.notDeepEqual(shuffled.film.frames, frames);
  assert.deepEqual(shuffled.film.frames.toSorted((a, b) => a - b), frames);
  const { decoded, original } = ordered.film;
  assert.deepEqual([decoded.frames, decoded.fps, decoded.samples, decoded.rate, decoded.channels], [240, 30, 384000, 48000, 2]);
  for (const field of ['audioSHA256', 'drawSHA256']) assert.equal(original.riffglass[field], original.three[field]);
  for (const { rows } of [ordered.film.pictures, ordered.film.movies]) {
    assert.equal(rows.length, frames.length);
    assert.ok(rows.every(row => row[0] >= 0 && row[0] <= 4), 'Picture failed the per-frame RGB gate');
  }
  return [ordered, shuffled].map(({ passed, blocks, film, failures, summaries }, i) => {
    assert.equal(passed, true);
    assert.deepEqual(failures, []);
    assert.ok(blocks.length >= 5);
    assert.equal(film.shuffled, Boolean(i));
    for (const block of blocks) {
      assert.deepEqual(block.map(row => row.name), order);
      for (const row of block) {
        assert.deepEqual(row.samples.map(sample => sample[0]), film.frames);
        if (!movie.has(row.name)) movie.set(row.name, row.sha256);
        assert.equal(row.sha256, movie.get(row.name), 'MP4 changed across runs for ' + row.name);
        assert.ok(Math.abs(row.totalMs - row.prepareMs - row.picturesMs - row.mixAndEncodeMs) < 1e-6);
      }
    }
    const { riffglass, three, ratio, interval: [low, high] } = paired(blocks, row => row.totalMs);
    const summary = summaries.totalMs;
    for (const [n, value] of [summary.riffglass, summary.three, summary.ratio, ...summary.interval].entries()) {
      assert.ok(Math.abs(value - [riffglass, three, ratio, low, high][n]) < 1e-7);
    }
    return { order: i ? 'shuffled' : 'ordered', riffglass, three, ratio, low, high, meetsTimeTarget: high <= 0.90 };
  });
}

function read(path) {
  const media = statSync(path).isDirectory();
  const data = JSON.parse(readFileSync(media ? join(path, 'court.json') : path, 'utf8'));
  if (media) {
    const hash = file => createHash('sha256').update(readFileSync(join(path, file))).digest('hex');
    for (const row of data.blocks[0].slice(0, 2)) {
      assert.ok(order.includes(row.name));
      assert.equal(hash(row.name + '.mp4'), row.sha256);
    }
    assert.equal(hash('court.wav'), data.film.original.riffglass.audioSHA256);
  }
  return data;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [first, second] = process.argv.slice(2);
  assert.ok(first && second, 'Usage: node benchmarks/verify-court.mjs <ordered> <shuffled>');
  console.table(checkDeliveries(read(first), read(second)));
}
