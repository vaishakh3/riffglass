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

const held = JSON.parse(read('holdout.json'));
const delivered = held.cases.filter(c => c.mode === 'inventory' && c.status === 'passed');
const delivery = row => 'holdout/' + row.task + '-' + row.seed;

test('the completed held-out report accounts for all 72 slots, including blocked edits', () => {
  assert.equal(sha(read('holdout.json')), '8ea5ae13b939dfd8cdf5b37181f3ef990a1dfe337491dbcd4d4272e33473bc24');
  assert.equal(held.suite, 'holdout');
  assert.ok(held.complete && !held.reference);
  for (const key of ['revision', 'protocol', 'limits', 'versions', 'renderer']) assert.deepEqual(held[key], pilot[key]);
  assert.equal(held.model.sha256, pilot.model.sha256);
  const { groups, firstUserPromptPairs } = summarizeStudy(held);
  assert.deepEqual(firstUserPromptPairs, { identical: 30, different: 0, unavailable: 6 });
  for (const mode of ['inventory', 'review']) {
    const track = groups.filter(g => g.mode === mode);
    assert.deepEqual(track.map(g => [g.variant ?? g.track, g.scheduled, g.blocked, g.firstPass, g.passed, g.calls, g.input, g.output]), [
      ['primary', 12, 0, 0, 0, 24, 18859, 2016],
      ['alternate', 12, 0, 0, 0, 24, 18588, 1682],
      ['revisions', 6, 6, 0, 0, 0, 0, 0],
      ['open', 6, 0, 5, 5, 7, 4721, 423],
    ]);
    const rows = held.cases.filter(c => c.mode === mode);
    const turns = rows.flatMap(r => r.attempts);
    const retries = rows.flatMap(r => r.attempts.slice(1));
    const parents = rows.filter(r => ['h2a', 'h3a'].includes(r.task)).flatMap(r => r.attempts);
    const tokens = list => [sum(list, a => a.input), sum(list, a => a.output)];
    assert.deepEqual(tokens(parents), [9395, 1012]);
    assert.deepEqual(tokens(retries), [20868, 1800]);
    assert.equal(retries.length, 25);
    assert.ok(retries.every(a => !a.check.passed));
    assert.deepEqual([sum(turns, a => a.inferenceMs), sum(turns, a => a.inferenceCpuMs), sum(turns, a => a.check.nodeCpuMs)],
      mode === 'inventory' ? [1474287, 2741848, 117581] : [1515023, 2779926, 118030]);
  }
});

test('both held-out workflows fell back to the same prompts, grammar and answers even on retries', () => {
  const inventory = held.cases.filter(c => c.mode === 'inventory');
  let pairs = 0;
  for (const row of inventory) {
    const other = held.cases.find(r => r.task === row.task && r.seed === row.seed && r.mode === 'review');
    assert.deepEqual([other.status, other.attempts.length], [row.status, row.attempts.length]);
    for (const [index, a] of row.attempts.entries()) {
      const b = other.attempts[index];
      assert.equal(a.metadata.operation, 'fallback');
      assert.ok(a.check.compiled && a.check.evaluated && a.check.motion);
      for (const key of ['promptSha256', 'grammarSha256', 'text', 'metadata', 'plan']) assert.deepEqual(a[key], b[key]);
      for (const key of ['source', 'geometry', 'errors', 'samples', 'glb', 'mp4']) assert.deepEqual(a.check[key], b.check[key]);
      pairs++;
    }
  }
  assert.equal(pairs, 55);
  const simple = inventory.filter(c => c.track === 'simple');
  assert.equal(simple.filter(r => r.attempts[0].text === r.attempts[1].text).length, 16);
  const failures = simple.map(r => r.attempts.at(-1).check.errors[0]);
  assert.equal(failures.filter(error => error.startsWith('Use exactly')).length, 6);
  assert.equal(failures.filter(error => error.startsWith('Required solid parts')).length, 11);
});

test('each open technical delivery retains the three actual boxes and both matching sets of file hashes', () => {
  assert.deepEqual(delivered.map(delivery), ['holdout/x1-43', 'holdout/x1-83', 'holdout/x2-17', 'holdout/x2-43', 'holdout/x2-83']);
  for (const row of delivered) {
    const [{ check }] = row.attempts;
    assert.ok(check.holdout.needsReview);
    assert.deepEqual(check.geometry.parts.map(p => p.shape), ['box', 'box', 'box']);
    assert.deepEqual([check.glb.triangles, check.glb.errors, check.glb.warnings], [36, 0, 0]);
    for (const [type, part] of [['rg', check.source], ['glb', check.glb], ['mp4', check.mp4]]) {
      const file = read(delivery(row) + '.' + type);
      assert.equal(file.length, part.bytes);
      assert.equal(sha(file), part.sha256);
    }
  }
  const pixels = pngPixels(read('holdout/views.png'), 960, 900);
  assert.equal(sha(pixels), '71a0ef96a10277707fa309a3feeea143d0a70f8dfec748ec60eb1150ade6bccf');
});

test('each distinct 1.5B review and open export decodes as reported', { skip: !process.env.RIFFGLASS_MEDIA_TEST }, () => {
  for (const stem of [...pilot.limits.pilot, ...delivered.map(delivery)]) {
    const path = fileURLToPath(new URL(stem + '.mp4', folder));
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

test('both anonymized assessments cover the exact five delivered films and no missing movie', () => {
  const { reviewers, questions } = JSON.parse(read('holdout/review.json'));
  const seen = new Set();
  assert.deepEqual(Object.keys(reviewers), ['cyan', 'orange']);
  for (const scores of Object.values(reviewers)) {
    assert.equal(scores.length, delivered.length);
    for (const row of delivered) {
      const result = scores.find(r => row.task === r.task && row.seed === r.seed);
      assert.match(result.alias, /^[A-Z]{5}$/);
      assert.ok(!seen.has(result.alias));
      seen.add(result.alias);
      assert.equal(result.mp4Sha256, sha(read(delivery(row) + '.mp4')));
      assert.equal(result.answers.length, questions[row.task].length);
      assert.deepEqual(result.answers, [false, false, row.task === 'x2' && row.seed !== 83]);
      assert.ok(result.comment.length);
    }
  }
});
