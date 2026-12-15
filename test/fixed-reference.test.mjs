import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { summarizeStudy } from '../benchmarks/authoring/study-summary.mjs';
import { pngPixels } from '../src/png-input.mjs';

const folder = new URL('../docs/release/agent-proof/fixed/', import.meta.url);
const read = name => readFileSync(new URL(name, folder));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const pilot = JSON.parse(read('pilot.json'));
const held = JSON.parse(read('holdout.json'));
const revision = '96eb152ee1257913542ef200b6f427f44bb42815';

test('the frozen reference made one deterministic proposal per available task and no model calls', () => {
  // Pin the archived reports without pinning the current planner implementation.
  assert.equal(sha(read('pilot.json')), 'ecbe60ad0d1924bd825bf07d971d9168de3950404ce661a85ea48e639f74c46d');
  assert.equal(sha(read('holdout.json')), 'd58c642e6fee97b74898f5d1930772636edd9009b7b3133caf69b491ccae18f4');
  assert.deepEqual(pilot.protocol, held.protocol);
  assert.deepEqual(pilot.versions, held.versions);
  for (const [file, hash] of Object.entries(pilot.files)) assert.equal(held.files[file], hash);
  for (const report of [pilot, held]) {
    assert.equal(report.revision, revision);
    assert.equal(report.protocol.id, 'riffglass-fixed-inventory/1');
    assert.ok(report.complete && report.reference);
    assert.deepEqual([report.model, report.humanRepairs, report.liveVision], [null, 0, false]);
    assert.ok(report.schedule.every(row => row.mode === 'reference' && row.seed === 17));
    const { totals, groups } = summarizeStudy(report);
    assert.deepEqual([totals.calls, totals.input, totals.output, totals.repairs, totals.pending], [0, 0, 0, 0, 0]);
    assert.deepEqual(groups.map(g => [g.track, g.variant, g.scheduled, g.attempted, g.firstPass, g.passed, g.blocked]),
      report === pilot ? [['simple', undefined, 3, 3, 3, 3, 0]] : [
        ['simple', 'primary', 4, 4, 0, 0, 0],
        ['simple', 'alternate', 4, 4, 0, 0, 0],
        ['revisions', undefined, 2, 0, 0, 0, 2],
        ['open', undefined, 2, 2, 0, 0, 0],
      ]);
  }
});

test('the held-out reader stopped before any scene or paint revision', () => {
  const reasons = {
    'Give one unambiguous count for the repeated pieces.': ['h1a', 'h1b', 'h2a', 'h4b'],
    'Give this part an unambiguous #RRGGBB swatch.': ['h2b', 'h3a', 'h3b', 'h4a'],
    'Name at least one primitive and its #RRGGBB swatch.': ['x1', 'x2'],
  };
  const failures = held.cases.filter(row => row.status === 'failed');
  for (const [reason, tasks] of Object.entries(reasons)) {
    assert.deepEqual(failures.filter(row => row.attempts[0].check.failure.reason === reason).map(row => row.task), tasks);
  }
  for (const row of failures) {
    const [{ plan, check }] = row.attempts;
    assert.equal(plan, null);
    assert.equal(check.failure.stage, 'lower');
    assert.equal(row.firstSceneMs, undefined);
    assert.ok(!check.evaluated && !check.source && !check.glb && !check.mp4);
  }
  const blocked = held.cases.filter(row => row.status === 'blocked');
  assert.deepEqual(blocked.map(row => [row.task, row.parent, row.attempts]), [['h2e', 'h2a', []], ['h3e', 'h3a', []]]);
});

test('the three development deliveries match the checker and original frame sheet', () => {
  assert.deepEqual(pilot.cases.map(row => row.task), ['buoy', 'stool', 'signal']);
  for (const row of pilot.cases) {
    const { check } = row.attempts[0];
    for (const [extension, part] of [['rg', check.source], ['glb', check.glb], ['mp4', check.mp4]]) {
      const bytes = read(row.task + '.' + extension);
      assert.equal(bytes.length, part.bytes);
      assert.equal(sha(bytes), part.sha256);
    }
    assert.equal(check.glb.triangles, check.geometry.triangles);
    assert.deepEqual([check.glb.errors, check.glb.warnings, check.mp4.warnings], [0, 0, []]);
    assert.deepEqual(check.samples.map(s => s.frame), [0, 12, 24, 36, 46]);
    assert.ok(check.samples.every(s => s.yaw === s.expected && !s.flags.length));
  }
  // All 15 original tiles were checked against the report before assembly.
  // Compare pixels to avoid depending on a particular zlib encoder.
  const rgba = pngPixels(read('views.png'), 5 * 320, 3 * 180);
  assert.equal(sha(rgba), 'cd8b00216df9f459052cedea7da19a260e3ccc2e61be97d9d73434d88e4c8fea');
});

test('each fixed reference film decodes at the reported rate with stereo sound', { skip: !process.env.RIFFGLASS_MEDIA_TEST }, () => {
  for (const { task } of pilot.cases) {
    const film = fileURLToPath(new URL(task + '.mp4', folder));
    const { streams } = JSON.parse(execFileSync('ffprobe', [
      '-v', 'error', '-threads', '1', '-count_frames', '-show_streams', '-of', 'json', film,
    ]));
    const [video, audio] = streams;
    assert.equal(streams.length, 2);
    assert.deepEqual([video.codec_name, video.width, video.height, video.nb_read_frames, video.avg_frame_rate],
      ['h264', 320, 180, '48', '24/1']);
    assert.deepEqual([audio.codec_name, audio.sample_rate, audio.channels], ['aac', '48000', 2]);
    assert.equal(Number(video.duration), 2);
    assert.equal(Number(audio.duration), 2);
  }
});
