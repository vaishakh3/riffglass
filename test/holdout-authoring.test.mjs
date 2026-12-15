import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { compile, reachable } from '../src/compiler.mjs';
import { composeModel } from '../src/model-plan.mjs';
import { core, hash, loadProject } from '../src/project.mjs';
import { briefs as pilot, verifyModel } from '../benchmarks/authoring/judge.mjs';
import { judge } from '../benchmarks/authoring/holdout/judge.mjs';
import { briefs, taskFor, inspectGeometry } from '../benchmarks/authoring/holdout/geometry.mjs';
import { signatures, revisionErrors, verifyPaint } from '../benchmarks/authoring/holdout/evidence.mjs';

// Manually dimensioned ground truth in metres. No planner, fitting, relative
// positioning, template, grammar, solver or predicate generates these answers.
// Deliberately shuffled part order with opaque arbitrary IDs.
const box = (id, color, size, at) => ({ id, color, shape: 'box', size, at });
const sphere = (id, color, radius, at) => ({ id, color, shape: 'sphere', size: [radius], at });
const cylinder = (id, color, r, h, at) => ({ id, color, shape: 'cylinder', size: [r, h], at });
const fixtures = {
  h1: { parts: [
    sphere('a', '#ffd24b', 0.1, [0.4, 0, 0]),
    box('b', '#34bf98', [0.6, 0.3, 0.25], [0, 0, 0]),
    sphere('c', '#d73662', 0.1, [-0.4, 0, 0]),
  ] },
  h2: { parts: [
    sphere('f', '#ff7555', 0.3, [0, 0, -0.6]),
    box('e', '#ffeac7', [0.3, 0.7, 0.25], [0.75, 0, 0]),
    box('s', '#582f74', [1.2, 1, 0.6], [0, 0, 0]),
    sphere('k', '#ff7555', 0.3, [0, 0, 0.6]),
  ] },
  h3: { parts: [
    cylinder('n', '#fff0c5', 0.15, 0.25, [0.5, 0.225, 0]),
    cylinder('w', '#fff0c5', 0.15, 0.25, [-0.5, 0.225, 0]),
    box('s', '#2259a3', [1.6, 0.2, 0.65], [0, 0, 0]),
    cylinder('m', '#fff0c5', 0.15, 0.25, [0, 0.225, 0]),
  ] },
  h4: { parts: [
    sphere('b', '#ff872d', 0.3, [0, 1.4, 0]),
    box('s', '#a6b9d4', [1.6, 0.45, 0.7], [1.3, 0, 0]),
    cylinder('p', '#15adab', 0.2, 0.6, [0, 0.8, 0]),
    box('t', '#a6b9d4', [1.6, 0.45, 0.7], [-1.3, 0, 0]),
    box('o', '#19284d', [1, 1, 1], [0, 0, 0]),
  ] },
};
function fixture(id, edit = () => {}) {
  const plan = structuredClone(fixtures[id.slice(0, 2)]);
  if (id === 'h2e') plan.parts[3].color = '#4ebcff';
  if (id === 'h3e') for (const p of plan.parts) if (p.shape === 'cylinder') p.color = '#a165e8';
  edit(plan.parts, plan);
  return plan;
}
function fresh(t) {
  const dir = mkdtempSync(join(tmpdir(), 'riffglass-holdout-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'project');
}
function request(task, content, parent) {
  const direct = typeof content === 'string';
  return { task, mode: direct ? 'direct' : 'plan', text: direct ? content : JSON.stringify(content), parent, requestedAt: Date.now() };
}
function run(t, task, content = fixture(task), parent, deliver = false) {
  return judge(fresh(t), request(task, content, parent), { deliver });
}
function meshAt(path) {
  const project = loadProject(path);
  return project.plan(project.target('Model')).value;
}

test('the holdout has paired independent phrasings, distinct tasks and two linked revisions', () => {
  assert.equal(briefs.simple.length, 8);
  assert.equal(briefs.revisions.length, 2);
  assert.equal(briefs.open.length, 2);
  const ids = [...briefs.simple, ...briefs.revisions, ...briefs.open].map(t => t.id);
  assert.equal(new Set(ids).size, 12);
  assert.ok(!ids.some(id => pilot.trials.pilot.includes(id)));
  for (const design of Object.keys(fixtures)) {
    const pair = briefs.simple.filter(t => t.design === design);
    assert.deepEqual(pair.map(t => t.variant).sort(), ['alternate', 'primary']);
    const palette = text => [...new Set(text.match(/#[a-f0-9]{6}/gi))];
    const [a, b] = pair.map(t => palette(t.brief));
    assert.notDeepEqual(a, b);
    assert.deepEqual(a.sort(), b.sort());
    assert.notEqual(pair[0].brief, pair[1].brief);
    assert.equal(pair[0].brief.split('Overall height')[1], pair[1].brief.split('Overall height')[1]);
  }
  for (const revision of briefs.revisions) assert.equal(taskFor(revision.parent).variant, 'primary');
  assert.throws(() => taskFor('buoy'), /Unknown/);
});

test('host source guards, film inspector and encoded output checks stay in sync with pilot', () => {
  const src = name => readFileSync(new URL('../benchmarks/authoring/' + name, import.meta.url), 'utf8');
  function section(s, from, to) {
    assert.ok(s.indexOf(from) >= 0 && s.indexOf(to, s.indexOf(from)) > s.indexOf(from));
    return s.slice(s.indexOf(from), s.indexOf(to, s.indexOf(from)));
  }
  for (const [from, to] of [
    ['const excluded =', '\n}\n'],
    ['function inspectFilm(', '\n}\n'],
    ['    restrict(source);', '    result.ms.geometry ='],
    ["    stage = 'render';", '    result.passed = true;'],
  ]) assert.equal(section(src('holdout/judge.mjs'), from, to), section(src('judge.mjs'), from, to));
});

test('all eight constrained tasks accept the actual evaluated solids, filmed in five views, without awarding dry runs', async t => {
  for (const { id, variant } of briefs.simple) {
    const input = fixture(id);
    const content = variant === 'primary' ? input : composeModel({ parts: input.parts.toReversed() });
    const result = await run(t, id, content);
    assert.deepEqual(result.errors, [], id + ' ' + result.errors.join(' '));
    assert.ok(result.asset && result.motion && result.evaluated);
    assert.equal(result.samples.length, 5);
    assert.equal(result.passed, false);
    assert.ok(result.holdout.signatures.geometry);
  }
});

function evaluated(content, target = 'Model') {
  const source = typeof content === 'string' ? content : composeModel(content);
  const program = compile('main.rg', () => source);
  const { id } = program.exports.get(target);
  return core.createEvaluator([...reachable(program, id)]).evaluate(id);
}
function evidenceFor(content) {
  const timeline = core.timeline(evaluated(content, 'Film'));
  const errors = [];
  const evidence = signatures(evaluated(content), { timeline, fps: core.fraction(24n), last: 48 }, errors);
  assert.deepEqual(errors, []);
  return evidence;
}
const inspect = (id, edit) => inspectGeometry(evaluated(fixture(id, edit)), taskFor(id)).errors;
function fails(id, edit, error) {
  const errors = inspect(id, edit);
  assert.match(errors.join(' '), error, id + ' errors ' + JSON.stringify(errors));
}

test('geometry is judged in world coordinates, allowing translated or grouped solutions, fitted meshes and odd-sided circular bases', () => {
  for (const id of ['h1a', 'h2a', 'h3a', 'h4a']) {
    assert.deepEqual(inspect(id, parts => {
      for (const p of parts) {
        p.at = p.at.map(v => Number((v + 0.01).toFixed(6)));
        p.color = p.color.toUpperCase();
      }
      parts.reverse();
    }), []);
  }
  const plan = fixture('h3a', (parts, whole) => {
    whole.height = 0.55;
    whole.parts = [parts[2], { ...parts[3], row: { count: 3, gap: 0.2 } }];
  });
  const odd = composeModel(plan).replace('cylinder(0.15m, 0.25m)', 'cylinder(0.15m, 0.25m, 13)');
  assert.match(odd, /0\.25m, 13\)/);
  assert.deepEqual(inspectGeometry(evaluated(odd), taskFor('h3a')).errors, []);
});

test('a correct palette and dimensions cannot disguise crossed assignments, collapsed pairs or reflected grips', () => {
  fails('h1a', p => { [p[0].color, p[2].color] = [p[2].color, p[0].color]; }, /left face/);
  fails('h1b', p => { p[0].at = p[2].at; }, /right face/);
  fails('h2a', p => { p[0].at = p[3].at; }, /rear lens/);
  fails('h2b', p => { p[1].at[0] *= -1; }, /right face/);
  fails('h2a', p => { p[0].at[2] = -0.59; p[0].size[0] = 0.29; }, /equal diameters/);
  fails('h2e', p => { [p[0].color, p[3].color] = [p[3].color, p[0].color]; }, /front lens/);
  fails('h4a', p => { p[1].at = p[3].at; }, /each X face/);
  fails('h4b', p => { p[2].at[0] += 0.01; p[0].at[0] += 0.01; }, /cylinder on the hub/);
  fails('h4a', p => { p[0].at[1] = 1.3; }, /orange sphere/);
});

test('contact, length, height, multiplicity and type boundaries are executable', () => {
  assert.deepEqual(inspect('h1a', p => { p[2].at[0] -= 0.001; }), []);
  fails('h1a', p => { p[2].at[0] -= 0.001001; }, /left face/);
  fails('h1a', p => { p[0].at[2] = 0.001001; }, /right face/);
  fails('h1a', p => { p[1].size[0] = 0.3; }, /wider/);
  fails('h1a', p => { p[1].size[1] = 0.2; }, /shorter/);
  fails('h1a', p => { p[0].color = '#ffd24a'; }, /Required solid/);
  fails('h1a', p => { p[2] = box('c', '#d73662', [0.2, 0.2, 0.2], p[2].at); }, /Required solid/);
  fails('h2a', p => { p.pop(); }, /exactly 4/);
  fails('h2a', p => { p.push({ ...p[0], id: 'excess' }); }, /exactly 4/);
  for (const height of [0.8, 1.2]) assert.deepEqual(inspect('h2a', (_, plan) => { plan.height = height; }), []);
  for (const height of [0.799999, 1.200001]) fails('h2a', (_, plan) => { plan.height = height; }, /Height/);
});

test('all three cylinders must meet the same assignment, gap, support and placement constraints', () => {
  fails('h3a', p => { p[0].at[0] = 0.51; }, /positive gaps/);
  fails('h3a', p => { p[0].at[0] = 0.3; p[1].at[0] = -0.3; }, /positive gaps/);
  fails('h3a', p => { p[0].at[0] = 0.9; p[1].at[0] = -0.9; }, /over the deck/);
  fails('h3b', p => { p[3].at[2] += 0.002; }, /middle button/);
  fails('h3b', p => { p[3].at[1] += 0.002; }, /touching/);
  fails('h3b', p => { p[0].size[0] += 0.002; }, /matching button/);
  fails('h3b', p => { p[2].size[2] = 0.2; }, /deeper/);
  fails('h3e', p => { p[3].color = '#fff0c5'; }, /Required solid/);
});

test('an unsatisfied or untrusted parent cannot start a revision', async t => {
  const dry = await run(t, 'h2a');
  for (const parent of [undefined, dry, { ...dry, passed: true }]) {
    await assert.rejects(run(t, 'h2e', fixture('h2e'), parent), /trusted passing parent/);
  }
});

test('the open track declares its need for review, even when an unrelated object passes objective checks', async t => {
  const example = await run(t, 'x2', fixture('h3a'));
  assert.ok(example.asset && example.motion && example.holdout.needsReview);
  assert.equal(example.passed, false);
  const wrong = await run(t, 'x1', fixture('h3a'));
  assert.equal(wrong.asset, false);
  assert.match(wrong.errors.join(' '), /Height/);
});

test('response text cannot add file dependencies or turn a preview into credit', async t => {
  const source = composeModel(fixtures.h1);
  const invalid = await run(t, 'h1a', 'use "outside.rg"\n' + source);
  assert.equal(invalid.compiled, false);
  assert.equal(invalid.failure.stage, 'source');
  const unsafe = await run(t, 'h1a', ' '.repeat(17_000) + source);
  assert.match(unsafe.errors.join(' '), /16 KiB/);
  const still = await run(t, 'h1a', { ...fixtures.h1, yaw: 0 });
  assert.ok(still.asset && !still.motion && !still.passed);
  assert.match(still.errors.join(' '), /expected yaw/);
});

test('a faster spin aliasing the five sampled views fails the full 48-frame pose check', async t => {
  const source = composeModel(fixtures.h1).replace('yaw = 360deg', 'yaw = 9000deg');
  const alias = await run(t, 'h1a', source);
  assert.equal(alias.samples.length, 5);
  assert.equal(alias.motion, false);
  assert.match(alias.errors.join(' '), /Frame 1 must show/);
});

test('revision evidence tolerates renames and source permutation but rejects changed geometry, finish, camera and backdrop', async t => {
  const folder = fresh(t);
  const base = await judge(folder, request('h2a', fixture('h2a')), { deliver: false });
  assert.deepEqual(base.errors, []);
  const before = base.holdout.signatures;
  const compare = edit => {
    const content = fixture('h2e', edit);
    assert.deepEqual(inspectGeometry(evaluated(content), taskFor('h2e')).errors, []);
    return revisionErrors(before, evidenceFor(content)).join(' ');
  };
  assert.equal(compare(parts => {
    parts.reverse();
    for (const p of parts) p.id += 'renamed';
  }), '');
  assert.match(compare(p => { p[1].size[2] = 0.250001; }), /surface and placement/);
  assert.match(compare(p => { p[0].roughness = 0.5; }), /finishes/);
  for (const settings of [{ elevation: 22 }, { background: '#5f5f5f' }]) {
    const check = await run(t, 'h2a', { ...fixtures.h2, ...settings });
    assert.deepEqual(check.errors, []);
    assert.match(revisionErrors(before, check.holdout.signatures).join(' '), /shot/);
  }
});

const media = { skip: process.env.RIFFGLASS_MEDIA_TEST !== '1' };
test('independent readback detects a crossed paint assignment with the same bounds, counts and palette', media, async t => {
  const folder = fresh(t);
  const example = await judge(folder, request('h1a', fixture('h1a')));
  assert.deepEqual(example.errors, []);
  assert.equal(example.passed, true);
  const bytes = readFileSync(join(folder, 'build/model.glb'));
  const swapped = evaluated(fixture('h1a', p => { [p[2].color, p[0].color] = [p[0].color, p[2].color]; }));
  assert.equal((await verifyModel(bytes, swapped)).errors, 0);
  await assert.rejects(verifyPaint(bytes, swapped), /assigned base colors/);
  assert.equal(await verifyPaint(bytes, meshAt(folder).toReversed()), example.holdout.painted);
});

function cli(t, body) {
  const root = fresh(t);
  const command = fileURLToPath(new URL('../benchmarks/authoring/holdout/judge.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [
    '--max-old-space-size=' + pilot.trials.checkerHeapMiB,
    '--import', new URL('../benchmarks/authoring/measure-process.mjs', import.meta.url).href,
    command, root,
  ], {
    shell: false, timeout: pilot.trials.checkSeconds * 1000, killSignal: 'SIGKILL',
    encoding: 'utf8', maxBuffer: 1024 * 1024, input: JSON.stringify(body),
    env: { ...Object.fromEntries(['PATH', 'SystemRoot', 'WINDIR', 'TEMP', 'TMPDIR', 'TMP']
      .filter(k => process.env[k]).map(k => [k, process.env[k]])), RIFFGLASS_RENDER_WORKERS: '1',
      RIFFGLASS_BENCH_LOG: join(root, '../timing.jsonl') },
  });
  assert.equal(result.status, 0, String(result.error ?? result.stderr));
  const report = JSON.parse(result.stdout);
  assert.deepEqual(report.errors, []);
  assert.ok(report.passed && report.mp4.frames === 48 && report.mp4.samples === 96000);
  assert.equal(report.source.sha256, hash(readFileSync(join(root, 'main.rg'))));
  assert.equal(report.glb.sha256, hash(readFileSync(join(root, 'build/model.glb'))));
  assert.equal(report.mp4.sha256, hash(readFileSync(join(root, 'build/film.mp4'))));
  return report;
}

for (const { id, parent } of briefs.revisions) {
  test('verified CLI delivery binds a revision to its first passing parent for ' + id, media, async t => {
    const base = cli(t, request(parent, fixture(parent)));
    const revision = cli(t, request(id, fixture(id), base));
    assert.deepEqual(revision.holdout.signatures, base.holdout.signatures);
    assert.equal(revision.holdout.preserved, true);
    assert.equal(revision.holdout.parent.source, base.source.sha256);
    for (const file of ['source', 'glb', 'mp4']) assert.notEqual(revision[file].sha256, base[file].sha256);
    await assert.rejects(run(t, id, fixture(id), { ...base, task: 'other' }), /trusted passing parent/);
    const resized = await run(t, id, { ...fixture(id), height: id === 'h2e' ? 1.05 : 0.5 }, base);
    assert.equal(resized.asset, true);
    assert.equal(resized.holdout.preserved, false);
    assert.match(resized.errors.join(' '), /surface and placement/);
  });
}

test('direct source with a fitted model must survive independent GLB and MP4 delivery', media, t => {
  const plan = { ...fixture('h4b'), height: 1.8 };
  const check = cli(t, request('h4b', composeModel(plan)));
  assert.equal(check.mode, 'direct');
  assert.equal(check.holdout.needsReview, false);
  assert.equal(check.geometry.parts.length, 5);
});

test('a grouped row can be repainted without moving or reskinning the evaluated buttons', () => {
  const grouped = fixture('h3e', (parts, whole) => {
    whole.parts = [parts[2], { ...parts[3], row: { count: 3, gap: 0.2 } }];
  });
  const mesh = evaluated(grouped);
  assert.deepEqual(inspectGeometry(mesh, taskFor('h3e')).errors, []);
  assert.deepEqual(evidenceFor(grouped), evidenceFor(fixture('h3a')));
});

test('a rigidly moved or resized copy of an otherwise valid design fails the edit contract', () => {
  const before = evidenceFor(fixture('h2a'));
  const editable = fixture('h2e', parts => {
    for (const p of parts) p.at[1] = 0.01;
  });
  assert.deepEqual(inspectGeometry(evaluated(editable), taskFor('h2e')).errors, []);
  const errors = revisionErrors(before, evidenceFor(editable));
  assert.match(errors.join(' '), /surface and placement/);
});
