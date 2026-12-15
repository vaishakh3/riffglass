import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { composeModel } from 'riffglass';
import { briefs, judge, stripFence } from '../benchmarks/authoring/judge.mjs';
import { question, system } from '../benchmarks/authoring/prompts.mjs';
import { hash } from '../src/project.mjs';

// Hand-built checker probes only. These answers never enter a model context.
const probes = {
 "buoy": {
  "parts": [
   {
    "id": "float",
    "shape": "cylinder",
    "size": [0.4, 0.8],
    "at": [0, 0.4, 0],
    "color": "#138a88"
   },
   {
    "id": "collar",
    "shape": "cylinder",
    "size": [0.22, 0.24],
    "at": [0, 0.92, 0],
    "color": "#f7e7bc"
   },
   {
    "id": "cap",
    "shape": "sphere",
    "size": [0.144],
    "at": [0, 1.14, 0],
    "color": "#d84336"
   },
   {
    "id": "tab",
    "shape": "box",
    "size": [0.16, 0.18, 0.12],
    "at": [0.391, 0.47, 0],
    "color": "#f7e7bc"
   }
  ]
 },
 "stool": {
  "parts": [
   {
    "id": "seat",
    "shape": "box",
    "size": [1.2, 0.1, 0.53],
    "at": [0, 0.65, 0],
    "color": "#e7ad37"
   },
   {
    "id": "leg0",
    "shape": "box",
    "size": [0.15, 0.6, 0.438],
    "at": [-0.43, 0.3, 0],
    "color": "#203d73"
   },
   {
    "id": "leg1",
    "shape": "box",
    "size": [0.15, 0.6, 0.438],
    "at": [0.43, 0.3, 0],
    "color": "#203d73"
   }
  ]
 },
 "signal": {
  "parts": [
   {
    "id": "foot",
    "shape": "box",
    "size": [0.72, 0.16, 0.4],
    "at": [0, 0, 0],
    "color": "#172c4d"
   },
   {
    "id": "rod",
    "shape": "box",
    "size": [0.13, 1.9, 0.15],
    "at": [0, 0.97, 0],
    "color": "#bccdd2"
   },
   {
    "id": "arm",
    "shape": "box",
    "size": [1.08, 0.45, 0.24],
    "at": [0.29, 1.74, 0],
    "color": "#f56b31"
   }
  ]
 }
};
function check(t, task, content, deliver = false) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-judge-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const mode = typeof content === 'string' ? 'direct' : 'plan';
  return judge(join(root, 'run'), { task, mode, text: mode === 'direct' ? content : JSON.stringify(content) }, { deliver });
}
test('pilot host preserves the full brief and identical repair policy across two interfaces', () => {
  assert.equal(stripFence('```rg\nconst A = 3\n```'), 'const A = 3');
  assert.equal(stripFence('text ```rg\na\n```'), 'text ```rg\na\n```');
  for (const id of briefs.trials.pilot) {
    const prompt = question(id);
    assert.ok(prompt.includes(briefs.contract));
    for (const mode of ['plan', 'direct']) assert.ok(!system(mode).includes(prompt));
    assert.equal(question(id, { text: 'oops', check: { errors: ['invalid'] } }),
      prompt + '\nYour previous answer failed. Correct it and return the entire file.\nPrevious answer\noops\nChecker feedback\n{"errors":["invalid"]}');
  }
  assert.ok(system('direct').includes('Rotor.turntable(3s)'));
});

test('the common checker accepts every brief, odd-side cylinders and five actual views, without credit for a dry run', async t => {
  for (const [task, probe] of Object.entries(probes)) {
    let text = composeModel(probe);
    if (task === 'buoy') text = text.replace('0.4m, 0.8m)', '0.4m, 0.8m, 13)');
    const result = await check(t, task, text);
    assert.deepEqual(result.errors, []);
    assert.ok(result.compiled && result.evaluated && result.asset && result.motion && !result.passed);
    assert.deepEqual(result.samples.map(r => r.frame), [0, 12, 24, 36, 46]);
    assert.ok(result.samples.every(r => r.coverage >= 0.01 && r.yaw === r.expected));
  }
});

test('reject the wrong shape with the right name and color, repeated legs, aliases, and reversed stacking', async t => {
  for (const [task, i, patch, error] of [
    ['signal', 2, { at: [-0.29, 1.74, 0] }, /right/],
    ['signal', 0, { at: [0, 1.4, 0] }, /stack/i],
    ['stool', 2, { at: [-0.42, 0.3, 0] }, /opposite/],
    ['stool', 2, { color: '#203d74' }, /distinct/],
    ['buoy', 2, { id: 'sphere', shape: 'box', size: [0.2, 0.2, 0.2] }, /sphere/],
    ['buoy', 2, { id: 'sphere', shape: 'torus', size: [0.2, 0.1] }, /sphere/],
    ['buoy', 1, { size: [0.6, 0.24] }, /wider/],
    ['buoy', 3, { at: [0, 0.2, 0] }, /Offset/],
  ]) {
    const probe = structuredClone(probes[task]);
    Object.assign(probe.parts[i], patch);
    const result = await check(t, task, probe);
    assert.equal(result.asset, false);
    assert.match(result.errors.join(' '), error);
  }
});

test('colorful images under a moving camera cannot substitute for turning the exported mesh', async t => {
  const start = composeModel(probes.stool);
  for (const [line, reason] of [
    ['Model.turntable(2s, yaw = 0deg)', /yaw/],
    ['Model.turntable(2s, yaw = -360deg)', /yaw/],
    ['Model.turntable(2s, id = "other")', /product/],
    ['part_seat.turntable(2s)', /unchanged/],
    ['Model.turntable(3s)', /48/],
    ['Model.turntable(2s).withView(perspective(point3(0m, 0m, 0.5m), point3(0m, 0m, 0m)))', /edges/],
    ['Model.turntable(2s, yaw = 0deg).withViews([viewKey(0s, perspective(point3(0m, 1m, 3m), point3(0m, 0m, 0m))), viewKey(2s, perspective(point3(2m, 1m, 2m), point3(0m, 0m, 0m)))])', /fixed camera/],
  ]) {
    const result = await check(t, 'stool', start.replace(/const spin =[\s\S]*?\nvideo/, 'const spin = ' + line + '\nvideo'));
    assert.ok(result.asset && result.compiled && !result.motion);
    assert.match(result.errors.join(' '), reason);
  }
});

test('reject dependencies and costly effects before project evaluation, and report syntax errors without editing', async t => {
  for (const source of ['use "elsewhere.rg"', 'input file: Mesh = meshFile("missing.glb")',
    'const A = card("A","B",1s).pathTraced(1000)', ' '.repeat(5) + 'a'.repeat(17000)]) {
    const result = await check(t, 'buoy', source);
    assert.equal(result.compiled, false);
    assert.equal(result.failure.stage, 'source');
  }
  const raw = 'const Figure = sphere(2s)';
  const result = await check(t, 'signal', raw);
  assert.equal(result.failure.context.expected, 'Length');
  assert.equal(result.source.sha256, hash(raw));
});

test('a real glTF validator, Three.js import and decoded two-second 48-frame MP4 are required', {
  skip: process.env.RIFFGLASS_MEDIA_TEST !== '1',
}, async t => {
  const result = await check(t, 'buoy', probes.buoy, true);
  assert.deepEqual(result.errors, []);
  assert.equal(result.glb.errors, 0);
  assert.equal(result.glb.triangles, 732);
  assert.ok(result.mp4.bytes > 1000);
  assert.equal(result.mp4.samples, 96000);
  assert.equal(result.mp4.frames, 48);
  assert.equal(result.mp4.rate, '24');
  assert.ok(result.passed);
});

test('placement follow-up provides two general schemas without changing a brief or teaching a requested object', async () => {
  const { planGrammar, planPrompt } = await import('../benchmarks/authoring/placement-prompts.mjs');
  for (const relative of [false, true]) {
    const grammar = planGrammar(relative), prompt = planPrompt(relative);
    assert.equal((grammar.match(/^row[a-z] ::=/gm) ?? []).length, briefs.trials.maxParts);
    assert.match(grammar, /^root ::=/);
    assert.equal(grammar.includes('relative ::='), relative);
    assert.equal(prompt.includes('offset'), relative);
    for (const brief of briefs.simple) {
      assert.equal(question(brief.id), brief.brief + '\n' + briefs.contract);
      for (const [, color] of brief.parts) assert.ok(![prompt, grammar].some(text => text.includes(color)));
    }
  }
});

test('the two count-first arms share a grammar for repetitions and allow every row count on each prompt', async () => {
  const { layoutGrammar, layoutModes, layoutPrompt, layoutPlan } = await import('../benchmarks/authoring/layout.mjs');
  assert.deepEqual(layoutModes, ['dimensions', 'proportions']);
  for (const mode of layoutModes) {
    const grammar = layoutGrammar(mode), prompt = layoutPrompt(mode);
    assert.equal((grammar.match(/^row[a-z] ::=/gm) ?? []).length, briefs.trials.maxParts);
    assert.ok(grammar.includes('"24,["'));
    for (const brief of briefs.simple) {
      for (const [shape, color] of brief.parts) {
        assert.ok(![prompt, grammar].some(text => text.includes(color)));
        assert.ok(prompt.includes(shape));
      }
    }
  }
  const p = ['a', 'one', 'box', 'large', '#345678', 'origin'];
  const q = ['b', 'pair', 'cylinder', 'tiny', '#567890', 'above-right a'];
  const plan = layoutPlan([1, 2, [p, q]], 'proportions');
  assert.deepEqual(plan, layoutPlan([1, 2, [
    ['a', 'one', 'box', [10, 10, 10], '#345678', 'origin'],
    ['b', 'pair', 'cylinder', [1, 1], '#567890', 'above-right a'],
  ]], 'dimensions'));
  assert.deepEqual(plan.parts[1].row, { count: 2, gap: 4 });
  assert.deepEqual(plan.parts[1].place, { part: 'a', side: 'above', offset: [0.6, 0, 0] });
  assert.match(composeModel(plan), /\.row\(2, 4m\)/);
  for (const bad of [[1, 2, [p]], [1, 1, [q]], [1, 1, [[...p, 9]]],
    [1, 1, [p.with(2, 'constructor')]], [1, 1, [p.with(3, '__proto__')]],
    [1, 2, [p, q.with(5, 'above b')]], [1, 2, [p, q.with(5, 'left a\n')]]]) {
    assert.throws(() => layoutPlan(bad, 'proportions'));
  }
  assert.throws(() => layoutPlan([1, 1, [p.with(3, [0, 1, 1])]], 'dimensions'));
});

test('both layout arms are scored on the geometry generated by the same model plan lowerer', async t => {
  for (const mode of ['proportions', 'dimensions']) {
    const words = mode === 'proportions';
    const text = JSON.stringify([0.72, 2, [
      ['a', 'one', 'box', words ? 'flat' : [12, 1, 5], '#e7ad37', 'origin'],
      ['b', 'pair', 'box', words ? 'narrow' : [2, 6, 3], '#203d73', 'below a'],
    ]]);
    const dir = mkdtempSync(join(tmpdir(), 'layout-test-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const testRow = value => judge(join(dir, value), { task: 'stool', mode, text: text.replace('below', value) }, { deliver: false });
    const correct = await testRow('below');
    assert.deepEqual(correct.errors, []);
    assert.equal(correct.geometry.parts.length, 3);
    assert.equal(correct.asset, true);
    assert.equal(correct.motion, true);
    assert.equal(correct.passed, false);
    const upsideDown = await testRow('above');
    assert.equal(upsideDown.asset, false);
    assert.ok(upsideDown.errors.some(line => line.includes('below the seat')));
  }
});
