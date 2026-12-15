import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { summarizeStudy } from '../benchmarks/authoring/study-summary.mjs';
import { pngPixels } from '../src/png-input.mjs';

const folder = new URL('../docs/release/agent-proof/fixed-15/', import.meta.url);
const read = name => readFileSync(new URL(name, folder));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const pilot = JSON.parse(read('pilot.json'));
const reference = JSON.parse(read('../fixed/pilot.json'));
const sum = (rows, value) => rows.reduce((n, row) => n + value(row), 0);
const median = values => values.toSorted((a, b) => a - b)[(values.length - 1) / 2];

test('the 1.5B development report preserves the frozen reference inputs and registers distinct prompt pairs', () => {
  assert.equal(sha(read('pilot.json')), '1717fe7341cabcbeda448591134924909b3c6927802700c87b565d62bfe7ff2b');
  assert.ok(pilot.complete && !pilot.reference);
  assert.equal(pilot.protocol.id, 'riffglass-fixed-inventory/1');
  assert.equal(pilot.model.sha256, 'cc324af070c2ecbfd324a30884d2f951a7ff756aba85cb811a6ec436933bb046');
  assert.equal(pilot.model.binding, '3.22.4');
  for (const key of ['revision', 'suite', 'files', 'limits', 'versions', 'renderer']) assert.deepEqual(pilot[key], reference[key]);
  assert.deepEqual([pilot.liveVision, pilot.humanRepairs, pilot.model.threads, pilot.model.gpuLayers], [false, 0, 2, 0]);
  const { groups, firstUserPromptPairs } = summarizeStudy(pilot);
  assert.deepEqual(firstUserPromptPairs, { identical: 0, different: 9, unavailable: 0 });
  assert.deepEqual(groups.map(g => [g.mode, g.scheduled, g.firstPass, g.passed, g.repairs, g.calls, g.input, g.output]), [
    ['inventory', 9, 0, 0, 9, 18, 10739, 313], ['review', 9, 9, 9, 0, 9, 5496, 18],
  ]);
});

test('review accepted all drafts verbatim and inventory repeated every failed layout', () => {
  const inventory = plan => plan.parts.map(p => [p.id, p.shape, p.color, p.row?.count ?? 1]);
  for (const { task, mode, attempts } of pilot.cases) {
    const draft = reference.cases.find(r => r.task === task).attempts[0];
    const [first, second] = attempts;
    for (const { check, plan } of attempts) {
      assert.ok(check.compiled && check.evaluated && check.motion);
      assert.deepEqual(inventory(plan), inventory(draft.plan));
      assert.equal(plan.height, draft.plan.height);
    }
    if (mode === 'inventory') {
      assert.equal(first.text, second.text);
      assert.notEqual(first.promptSha256, second.promptSha256);
      for (const a of attempts) {
        assert.deepEqual(a.metadata, { operation: 'layout', identical: false, changed: draft.plan.parts.length });
        assert.ok(!a.check.asset && !a.check.passed);
        assert.ok(a.check.geometry.parts.every(p => p.at[1] === 0));
      }
    } else {
      assert.equal(attempts.length, 1);
      assert.equal(first.text, '[]');
      assert.deepEqual(first.metadata, { operation: 'accepted', identical: true });
      assert.deepEqual(first.plan, draft.plan);
      const { check } = first;
      assert.ok(check.passed);
      assert.deepEqual(check.samples, draft.check.samples);
      assert.equal(check.mp4.frameDigest, draft.check.mp4.frameDigest);
      assert.notEqual(check.mp4.sha256, draft.check.mp4.sha256);
      assert.equal(sha(read('../fixed/' + task + '.rg')), check.source.sha256);
      assert.equal(sha(read('../fixed/' + task + '.glb')), check.glb.sha256);
      assert.equal(sha(read(task + '.mp4')), check.mp4.sha256);
    }
  }
  const pixels = pngPixels(read('pilot-views.png'), 960, 720);
  assert.equal(sha(pixels), '86c51bdf46d18df2bbce91932e2eb4869505f4312b8d1591599a2e6888fe0682');
});

test('trial elapsed time already includes the first attempt, while CPU and tokens add across calls', () => {
  const cost = mode => {
    const rows = pilot.cases.filter(c => c.mode === mode);
    const turns = rows.flatMap(r => r.attempts);
    return [
      sum(rows, r => r.attempts[0].input), sum(rows, r => r.attempts[0].output),
      median(rows.map(r => sum(r.attempts, a => a.input + a.output))),
      median(rows.map(r => r.firstSceneMs)), median(rows.map(r => r.attempts.at(-1).elapsedMs)),
      sum(turns, a => a.inferenceMs), sum(turns, a => a.inferenceCpuMs), sum(turns, a => a.check.nodeCpuMs),
    ];
  };
  assert.deepEqual(cost('inventory'), [5121, 160, 1232, 22862, 49060, 403999, 666174, 34983]);
  assert.deepEqual(cost('review'), [5496, 18, 611, 22238, 25662, 187012, 319106, 43434]);
});

test('each distinct 1.5B review export decodes as reported', { skip: !process.env.RIFFGLASS_MEDIA_TEST }, () => {
  for (const task of pilot.limits.pilot) {
    const path = fileURLToPath(new URL(task + '.mp4', folder));
    const { streams } = JSON.parse(execFileSync('ffprobe', [
      '-v', 'error', '-threads', '1', '-count_frames', '-show_streams', '-of', 'json', path,
    ]));
    const [video, audio] = streams;
    assert.equal(streams.length, 2);
    assert.deepEqual([video.codec_name, video.width, video.height, video.nb_read_frames, video.avg_frame_rate],
      ['h264', 320, 180, '48', '24/1']);
    assert.deepEqual([audio.codec_name, audio.channels, Number(audio.sample_rate) * Number(audio.duration)], ['aac', 2, 96000]);
  }
});
