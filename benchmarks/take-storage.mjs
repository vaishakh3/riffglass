// Run on existing files only. No project mutation, rendering or game execution.
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import { hash, maximumTake } from '../src/project.mjs';
import { packTakeStorage, unpackTakeStorage } from '../src/take-storage.mjs';

function measure(path) {
  const stat = statSync(path);
  assert.ok(stat.isFile() && stat.size <= maximumTake, 'Expected a regular take file up to 32 MiB');
  const source = readFileSync(path);
  const gzip = gzipSync(source, { level: 6 }).length;
  const brotli = brotliCompressSync(source, { params: {
    [constants.BROTLI_PARAM_QUALITY]: 4, [constants.BROTLI_PARAM_LGWIN]: 22,
  } }).length;
  const start = performance.now();
  const stored = packTakeStorage(source);
  const split = performance.now();
  const restored = unpackTakeStorage(stored);
  const end = performance.now();
  assert.ok(restored.equals(source), 'Restored take differs from original');
  assert.ok(packTakeStorage(restored).equals(stored), 'Repacking changed the archive');
  const { game, format, endTick } = JSON.parse(source);
  return {
    file: basename(path), game, format, ticks: endTick,
    bytes: { source: source.length, gzip, brotli, rgta: stored.length },
    savedPercent: Number((100 * (1 - stored.length / source.length)).toFixed(2)),
    sha256: { source: hash(source), rgta: hash(stored), restored: hash(restored) },
    elapsedMs: { pack: Math.round(split - start), unpack: Math.round(end - split) },
  };
}

const inputs = process.argv.slice(2);
if (!inputs.length) {
  console.error('Usage: node benchmarks/take-storage.mjs FILE.take [FILE.take ...]');
  process.exitCode = 2;
} else {
  const results = inputs.map(measure);
  console.log(JSON.stringify({
    format: 'riffglass.take-storage-benchmark/1',
    node: process.version, brotli: process.versions.brotli, platform: process.platform, arch: process.arch,
    results,
  }, null, 2));
}
