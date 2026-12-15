import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import validator from 'gltf-validator';
import { Box3, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { layoutPlan } from '../benchmarks/authoring/layout.mjs';
import { question } from '../benchmarks/authoring/prompts.mjs';
import { pilotSummary } from '../benchmarks/authoring/summarize.mjs';
import { composeModel } from '../src/model-plan.mjs';

const folder = new URL('../docs/release/agent-proof/layout-7/', import.meta.url);
const read = file => readFileSync(new URL(file, folder));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const data = JSON.parse(read('results.json'));
const visibility = JSON.parse(read('visibility.json'));
const { check } = data.cases.at(-1).attempts[0];

test('7B follows the registered count-first schedule, prompts and feedback rule', () => {
  const small = JSON.parse(read('../layout-15.json'));
  assert.equal(sha(read('results.json')), 'a27ebfd823a36823967e6bd248b798478bc3c7ed37f578b52ae6d8faae9fd2bf');
  assert.equal(data.model.sha256, '509287f78cb4d4cf6b3843734733b914b2c158e43e22a7f4bf5e963800894d3c');
  for (const key of ['revision', 'files', 'versions', 'limits', 'renderer', 'prompts', 'grammars']) {
    assert.deepEqual(data[key], small[key]);
  }
  assert.deepEqual([data.humanRepairs, data.liveVision, data.model.threads, data.model.gpuLayers], [0, false, 2, 0]);
  const schedule = trial => trial.cases.map(c => [c.task, c.mode, c.seed, c.attempts[0].promptSha256]);
  assert.deepEqual(schedule(data), schedule(small));
  for (const { task, mode, attempts } of data.cases) {
    for (const [i, answer] of attempts.entries()) {
      assert.equal(sha(question(task, attempts[i - 1])), answer.promptSha256);
      const input = JSON.parse(answer.text);
      assert.equal(input[1], 3);
      assert.ok(input[2].every(row => row[1] === 'one'));
      assert.equal(sha(composeModel(layoutPlan(input, mode))), answer.check.source.sha256);
    }
  }
  const { dimensions, proportions } = pilotSummary(data).modes;
  for (const [row, motion, passed] of [[dimensions, 8, 0], [proportions, 9, 1]]) {
    const expected = { compiled: 9, evaluated: 9, asset: passed, motion, passed };
    assert.deepEqual(row.first, expected);
    assert.deepEqual(row.last, expected);
    assert.equal(row.identicalRetries, 3);
  }
  const totals = m => [m.calls, m.input, m.output, m.trialTokens.median, m.trialMs.median, m.ms.inference.sum, m.ms.inferenceCpu.sum];
  assert.deepEqual(totals(dimensions), [18, 10140, 1368, 1279, 221249, 2151036, 3715441]);
  assert.deepEqual(totals(proportions), [17, 11834, 1125, 1527, 261106, 2344695, 4032737]);
});

test('all inspection results bind to the right response, with five images and six model views', () => {
  assert.equal(visibility.input, sha(read('results.json')));
  assert.equal(sha(read('visibility.json')), '172957a577717e6cedb01227605ee92419fea29e04b5ab281d90fe3cf10c256c');
  assert.equal(visibility.sampled, 175);
  const { rows } = visibility;
  let index = 0;
  for (const { task, seed, mode, attempts } of data.cases) {
    for (const [i, answer] of attempts.entries()) {
      const row = rows[index++];
      assert.deepEqual([row.id, row.task, row.seed, row.mode, row.attempt, row.final],
        [index, task, seed, mode, i + 1, i + 1 === attempts.length]);
      assert.match(row.modelSheet, /^[0-9a-f]{64}$/);
      assert.match(row.filmSheet, /^[0-9a-f]{64}$/);
      assert.deepEqual([row.parts, row.frontMisses, row.sixViewMisses, row.subjectPoses, row.flagged], [3, [], [], 5, 0]);
      assert.equal(row.distinctImages, new Set(answer.check.samples.map(s => s.sha256)).size);
    }
  }
  assert.equal(rows.length, index);
  for (const mode of ['dimensions', 'proportions']) {
    const trials = rows.filter(row => row.final && row.mode === mode);
    const sum = count => trials.reduce((n, row) => n + count(row), 0);
    assert.deepEqual(visibility.totals[mode], {
      final: trials.length, inspected: trials.filter(r => r.parts).length, parts: sum(r => r.parts),
      frontMisses: sum(r => r.frontMisses.length), sixViewMisses: sum(r => r.sixViewMisses.length),
      filmMisses: sum(r => r.filmMisses.length), staticImages: sum(r => Number(r.distinctImages === 1)),
      framesFlagged: sum(r => r.flagged),
    });
  }
  const final = rows.filter(r => r.final);
  assert.deepEqual(final.filter(r => r.filmMisses.length).map(r => [r.id, r.filmMisses]), [[6, ['c']], [8, ['c']], [12, ['c']]]);
  assert.deepEqual(final.filter(r => r.distinctImages === 1).map(r => r.id), [2]);
  for (const [file, id, type] of [
    ['float-static', 2, 'film'], ['float-hidden', 6, 'film'], ['bench', 14, 'model'],
    ['signal', 35, 'model'], ['signal-turn', 35, 'film'],
  ]) assert.equal(sha(read(file + '.png')), rows[id - 1][type + 'Sheet']);
});

test('the recorded pass depends on a rounding difference that reverses after GLB export', async () => {
  assert.ok(check.passed);
  for (const [file, key] of [['signal.rg', 'source'], ['signal.glb', 'glb'], ['signal.mp4', 'mp4']]) {
    const bytes = read(file);
    assert.equal(sha(bytes), check[key].sha256);
    assert.equal(bytes.length, check[key].bytes);
  }
  const [, post, board] = check.geometry.parts;
  assert.equal(board.at[1] - post.at[1], 2 ** -53);
  const bytes = Uint8Array.from(read('signal.glb'));
  const { issues, info } = await validator.validateBytes(bytes);
  assert.deepEqual([issues.numErrors, issues.numWarnings, info.totalTriangleCount], [0, 0, 36]);
  const { scene } = await new GLTFLoader().parseAsync(bytes.buffer, '');
  scene.updateMatrixWorld();
  const bounds = new Map();
  scene.traverse(node => {
    if (!node.isMesh) return;
    // The three materials share a POSITION accessor. Only indexed vertices
    // belong to this part, so a whole-attribute bounding box would be wrong.
    const box = new Box3(), point = new Vector3();
    const { index, attributes } = node.geometry;
    for (const i of index.array) box.expandByPoint(point.fromBufferAttribute(attributes.position, i).applyMatrix4(node.matrixWorld));
    bounds.set('#' + node.material.color.getHexString(), box);
  });
  const [a, b, c] = check.geometry.parts.map(part => bounds.get(part.color));
  assert.equal(a.max.y, b.min.y);
  assert.equal(b.max.x, c.min.x);
  const gap = c.getCenter(new Vector3()).y - b.getCenter(new Vector3()).y;
  assert.ok(gap < 0 && Math.abs(gap) < 1e-7);
});

test('the accepted film decodes as reported', { skip: !process.env.RIFFGLASS_MEDIA_TEST }, () => {
  const path = fileURLToPath(new URL('signal.mp4', folder));
  const { streams: [video, audio] } = JSON.parse(execFileSync('ffprobe', [
    '-v', 'error', '-threads', '1', '-count_frames', '-show_streams', '-of', 'json', path,
  ]));
  const { codec, width, height, frames, rate } = check.mp4;
  assert.deepEqual([video.codec_name, video.width, video.height, Number(video.nb_read_frames), video.avg_frame_rate],
    [codec, width, height, frames, rate + '/1']);
  assert.deepEqual([audio.codec_name, audio.channels, Number(audio.sample_rate) * Number(audio.duration)], ['aac', 2, 96000]);
});
