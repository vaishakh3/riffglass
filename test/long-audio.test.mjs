import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, closeSync, mkdtempSync, openSync, readSync, rmSync, statSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
const headerLength = 44;

function withFile(path, flags, action) {
  const file = openSync(path, flags);
  try { return action(file); }
  finally { closeSync(file); }
}

function read(path, start, length) {
  return withFile(path, 'r', file => {
    const buffer = Buffer.alloc(length);
    assert.equal(readSync(file, buffer, 0, length, start), length);
    return buffer;
  });
}

function pcmHash(paths) {
  const hash = createHash('sha256');
  const buffer = Buffer.alloc(1024 * 1024);
  for (const path of paths) {
    withFile(path, 'r', file => {
      let position = headerLength;
      let bytes;
      while ((bytes = readSync(file, buffer, 0, buffer.length, position))) {
        hash.update(buffer.subarray(0, bytes));
        position += bytes;
      }
    });
  }
  return hash.digest('hex');
}

test('delivers 54,000 fractional-rate frames worth of audio and rejoins reordered ranges exactly', {
  skip: process.env.RIFFGLASS_MEDIA_TEST !== '1',
  timeout: 60_000,
}, t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-long-audio-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const run = (...args) => JSON.parse(execFileSync(process.execPath, [cli, ...args, '--project', root, '--json'], { encoding: 'utf8' }));
  run('init', '--template', 'stage');
  run('capture', 'DockingBay', '--input', 'solve.json');
  appendFileSync(join(root, 'main.rg'), `
const syncRate = rate(30000, 1001)
video LongSync {
    let arrival = docking.events<ModuleDocked>().exactlyOne()
    let cue = docking.window(arrival.time, arrival.time + 400ms)
    let duration = seconds(54000, syncRate)
    let cut = card("AUDIO SYNC", "", duration)
        .overlay(cue.retime(3, 2), at = seconds(17493, syncRate) - 100ms, opacity = 0, sound = true)
        .overlay(cue, at = seconds(18000, syncRate), opacity = 0, sound = true)
        .overlay(cue, at = seconds(53989, syncRate), opacity = 0, sound = true)
    sequence [cut]
}
export LongSync to "film/long-sync.mp4" at syncRate
`);
  const rendered = run('render', 'LongSync', '--audio-only');
  assert.equal(rendered.frames, 54_000);
  assert.equal(rendered.rate, '30000/1001');
  assert.equal(rendered.duration, '9009/5');
  assert.equal(rendered.sampleRate, 48_000);
  assert.equal(rendered.sampleFrames, 86_486_400);
  assert.equal(rendered.reusedDelivery, false);
  const master = join(root, rendered.output);
  assert.equal(statSync(master).size, headerLength + 86_486_400 * 4);
  const spans = [[0, 17_493], [17_493, 18_000], [18_000, 35_667], [35_667, 54_000]];
  const sampleAt = frame => Math.floor(frame * 48_000 * 1001 / 30_000);
  const parts = [];
  for (const index of [2, 0, 3, 1]) {
    const [first, last] = spans[index];
    const result = run('render', 'LongSync', '--audio-only', '--range', `${first}:${last}`);
    assert.deepEqual(result.sampleRange, [sampleAt(first), sampleAt(last)]);
    const path = join(root, result.output);
    assert.equal(read(path, 40, 4).readUInt32LE(), result.sampleFrames * 4);
    parts[index] = path;
  }
  assert.equal(pcmHash(parts), pcmHash([master]));
  const splice = sampleAt(18_000);
  assert.equal(splice, 28_828_800);
  assert.ok(read(master, headerLength + (splice - 64) * 4, 64 * 4).every(byte => byte === 0));
  assert.ok(read(master, headerLength + splice * 4, 128 * 4).some(byte => byte !== 0));
  const crossing = sampleAt(17_493);
  assert.ok(read(master, headerLength + (crossing - 1) * 4, 8).some(byte => byte !== 0));
  assert.equal(run('render', 'LongSync', '--audio-only').reusedDelivery, true);

  const smallRange = spans[1].join(':');
  withFile(parts[1], 'r+', file => writeSync(file, Buffer.of(1), 0, 1, headerLength + 500_000));
  assert.equal(run('render', 'LongSync', '--audio-only', '--range', smallRange).reusedDelivery, false);
  assert.equal(pcmHash(parts), pcmHash([master]));
  const last = run('render', 'LongSync', '--frame', '53999', '--size', '64x64');
  assert.equal(last.frame, 53_999);
  assert.ok(statSync(join(root, last.output)).isFile());
});
