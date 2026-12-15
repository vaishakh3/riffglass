import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { core, hash } from '../src/project.mjs';
import { compile, reachable } from '../src/compiler.mjs';
import { composeModel } from '../src/model-plan.mjs';
import { briefs, inspectGeometry, taskFor } from '../benchmarks/authoring/transfer/geometry.mjs';
import { judge } from '../benchmarks/authoring/transfer/judge.mjs';
import { revisionErrors, signatures } from '../benchmarks/authoring/transfer/evidence.mjs';
import { signatures as original } from '../benchmarks/authoring/holdout/evidence.mjs';

// Independent, manually sized answers. Use explicit absolute positions in
// metres and scrambled source order. No drafting, auto-placement or fitting.
const reference = {
  t1: [
    ['sphere', '#39ba95', [0.07], [0, -0.3, 0]],
    ['box', '#283457', [0.42, 0.08, 0.42], [0, 0.27, 0]],
    ['cylinder', '#f09732', [0.18, 0.46], [0, 0, 0]],
  ],
  t2: [
    ['box', '#f6bb32', [0.14, 0.09, 0.24], [0.16, -0.195, 0]],
    ['sphere', '#fcf8ee', [0.09], [0, 0, 0.24]],
    ['box', '#9851cb', [0.54, 0.3, 0.3], [0, 0, 0]],
    ['box', '#f6bb32', [0.14, 0.09, 0.24], [-0.16, -0.195, 0]],
  ],
  t3: [
    ['box', '#cd704c', [0.32, 0.12, 0.2], [0.38, 0, 0]],
    ['cylinder', '#ffecaf', [0.08, 0.12], [0.38, -0.12, 0]],
    ['box', '#3b5167', [0.44, 0.58, 0.34], [0, 0, 0]],
  ],
  t4: [
    ['cylinder', '#252838', [0.1, 0.22], [0, 0.36, 0.32]],
    ['box', '#3472bd', [0.56, 0.35, 0.64], [0, 0, -0.32]],
    ['sphere', '#ff982d', [0.08], [0, 0, -0.72]],
    ['box', '#c83553', [0.56, 0.5, 0.64], [0, 0, 0.32]],
  ],
};
function fixture(id, edit = () => {}) {
  const parts = structuredClone(reference[id.slice(0, 2)]).map(([shape, color, size, at], i) =>
    ({ id: 's' + i, shape, color, size, at }));
  if (id === 't1e') parts[0].color = '#73dbea';
  if (id === 't2e') parts[0].color = parts[3].color = '#f65a54';
  edit(parts);
  return { parts };
}
function evaluate(id, edit) {
  const source = composeModel(fixture(id, edit));
  const program = compile('main.rg', () => source);
  const value = name => {
    const { id } = program.exports.get(name);
    return core.createEvaluator([...reachable(program, id)]).evaluate(id);
  };
  const mesh = value('Model');
  return { mesh, errors: inspectGeometry(mesh, taskFor(id)).errors,
    shot: () => ({ timeline: core.timeline(value('Film')), last: 48, fps: core.fraction(24n), width: 320, height: 180 }) };
}

test('the isolated transfer host is byte-identical to the frozen v1 host', () => {
  const load = name => readFileSync(new URL('../benchmarks/authoring/' + name, import.meta.url), 'utf8');
  assert.equal(load('transfer/judge.mjs'), load('holdout/judge.mjs'));
  const v1 = load('holdout/geometry.mjs'), v2 = load('transfer/geometry.mjs');
  const region = (text, start, end) => text.slice(text.indexOf(start), text.indexOf(end));
  assert.equal(region(v1, 'function partInfo', 'const designs'), region(v2, 'function partInfo', 'const edits'));
  assert.equal(region(v1, 'function match', 'export function inspectGeometry'),
    region(v2, 'function match', 'export function inspectGeometry'));
  assert.throws(() => taskFor('h1a'), /Unknown/);
});

test('alternate descriptions shuffle the same distinct swatches, every manual fixture passes, order is arbitrary', () => {
  const ids = [...briefs.simple, ...briefs.revisions].map(r => r.id);
  assert.equal(new Set(ids).size, 10);
  for (const design of Object.keys(reference)) {
    const pair = briefs.simple.filter(t => t.design === design);
    assert.deepEqual(pair.map(t => t.variant), ['primary', 'alternate']);
    const [a, b] = pair.map(t => t.brief.match(/#[a-f0-9]{6}/g));
    assert.notDeepEqual(a, b);
    assert.deepEqual(a.sort(), b.sort());
    for (const { id } of pair) {
      assert.deepEqual(evaluate(id).errors, []);
      assert.deepEqual(evaluate(id, p => p.reverse()).errors, []);
    }
  }
});

test('reject incorrect contacts, wrong anchors, crossed arrangements and near misses', () => {
  const miss = (id, edit, pattern) => assert.match(evaluate(id, edit).errors.join(' '), pattern);
  assert.deepEqual(evaluate('t1a', p => { p[0].at[1] = -0.301; }).errors, []);
  miss('t1a', p => { p[0].at[1] = -0.301001; }, /pendant/);
  miss('t1b', p => { p[2].size[0] = 0.23; }, /diameter/);
  miss('t1b', p => { p[1].at[0] = 0.02; }, /cap/);
  miss('t2a', p => { p[3].at = p[0].at; }, /gap/);
  miss('t2a', p => { p[0].size[2] = 0.25; }, /dimensions/);
  miss('t2b', p => { p[0].at[0] = 0.29; p[3].at[0] = -0.29; }, /beneath/);
  miss('t2b', p => { p[1].at[2] = -0.24; }, /eye/);
  miss('t3a', p => { p[1].at = [0, -0.35, 0]; }, /underside/);
  miss('t3b', p => { p[1].size[0] = 0.16; }, /diameter/);
  miss('t3b', p => { p[2].size[1] = 0.700001; }, /Height/);
  miss('t4a', p => { p[0].at = [0, 0.285, -0.32]; }, /stack/);
  miss('t4b', p => { [p[1].color, p[3].color] = [p[3].color, p[1].color]; }, /wagon/);
  miss('t4a', p => { p[2].at[2] = 0.72; }, /lamp/);
  miss('t4b', p => { p.pop(); }, /exactly/);
  miss('t1e', p => { p[1].color = '#73dbea'; }, /Required/);
  miss('t2e', p => { p[0].color = '#f6bb32'; }, /Required/);
});

test('sample part visibility at the real camera poses, with the same signature and revision contracts', () => {
  const identities = new Map();
  for (const { id } of [...briefs.simple.filter(t => t.variant === 'primary'), ...briefs.revisions]) {
    const { mesh, shot, errors } = evaluate(id);
    const prepared = shot();
    const { visibility, ...evidence } = signatures(mesh, prepared, errors);
    assert.deepEqual(errors, []);
    assert.deepEqual(evidence, original(mesh, prepared, []));
    assert.deepEqual(visibility.missed, [], id + ' missing parts ' + visibility.missed);
    assert.deepEqual(visibility.samples.map(s => s.frame), [0, 12, 24, 36, 46]);
    assert.ok(visibility.samples.every(s => s.hits.length === mesh.length && s.hits.some(n => n > 0)));
    identities.set(id, evidence);
  }
  for (const { id, parent } of briefs.revisions) {
    assert.deepEqual(revisionErrors(identities.get(parent), identities.get(id)), []);
  }
  const { mesh, shot, errors } = evaluate('t1e', p => { p[1].size[0] = 0.43; });
  assert.deepEqual(errors, []);
  assert.match(revisionErrors(identities.get('t1a'), signatures(mesh, shot(), errors)).join(' '), /placement/);
});

function run(t, task, parent, deliver = false) {
  const dir = mkdtempSync(join(tmpdir(), 'riffglass-transfer-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'project');
  const text = JSON.stringify(fixture(task));
  return judge(path, { task, parent, mode: 'plan', text }, { deliver }).then(result => ({ path, result }));
}

test('the new host runs a dry preview and rejects unverified revision parents', async t => {
  const { result } = await run(t, 't1a');
  assert.deepEqual(result.errors, []);
  assert.ok(result.asset && result.evaluated && result.motion && !result.passed);
  await assert.rejects(run(t, 't1e', result), /trusted passing parent/);
});

test('opt-in delivery reopens six original source, GLB and MP4 sets, including both edit chains', {
  skip: process.env.RIFFGLASS_MEDIA_TEST !== '1',
}, async t => {
  const passed = new Map(), rows = [];
  for (const { id, parent } of [...briefs.simple.filter(t => t.variant === 'primary'), ...briefs.revisions]) {
    const { path, result } = await run(t, id, passed.get(parent), true);
    assert.deepEqual(result.errors, []);
    assert.equal(result.passed, true);
    assert.equal(result.glb.errors, 0);
    assert.equal(result.mp4.frames, 48);
    assert.equal(result.mp4.samples, 96000);
    assert.deepEqual(result.holdout.signatures.visibility.missed, []);
    for (const [type, file] of [['source', 'main.rg'], ['glb', 'build/model.glb'], ['mp4', 'build/film.mp4']]) {
      assert.equal(hash(readFileSync(join(path, file))), result[type].sha256);
      if (parent) assert.notEqual(result[type].sha256, passed.get(parent)[type].sha256);
    }
    if (parent) assert.equal(result.holdout.preserved, true);
    passed.set(id, result);
    const { source, glb, mp4, holdout } = result;
    rows.push({
      id, parent, source, glb,
      film: { sha256: mp4.sha256, bytes: mp4.bytes, frames: mp4.frames, rate: mp4.rate,
        width: mp4.width, height: mp4.height, samples: mp4.samples, comparedSamples: mp4.comparedSamples,
        frameDigest: mp4.frameDigest, meanSSIM: mp4.meanSSIM },
      painted: holdout.painted, signatures: holdout.signatures, preserved: holdout.preserved,
    });
  }
  if (process.env.RIFFGLASS_TRANSFER_REPORT) {
    const report = { schema: 'riffglass.transferFixtures/1', node: process.version, trials: rows };
    writeFileSync(process.env.RIFFGLASS_TRANSFER_REPORT, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
    assert.deepEqual(JSON.parse(readFileSync(process.env.RIFFGLASS_TRANSFER_REPORT)), JSON.parse(JSON.stringify(report)));
  }
});
