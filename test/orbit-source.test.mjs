import assert from 'node:assert/strict';
import test from 'node:test';
import { compile } from '../src/compiler.mjs';
import { composeModel } from '../src/model-plan.mjs';
import { orbitSource } from '../src/orbit-source.mjs';

const plan = {
  parts: [{ id: 'dial', shape: 'box', size: [1, 2, 1], at: [0, 0, 0], row: { count: 2 }, color: '#aa6633' }],
  shots: [{ id: 'wide' }, { id: 'read-out', part: 'copy2/dial', start: -15.5, yaw: -42.25, padding: 0.17 }],
};
const source = composeModel(plan);
const request = { shot: 'read-out', part: 'copy2/dial', control: 'main.rg#start_read_out' };
const expected = { start: -15.5, yaw: -42.25, min: -3600, max: 3600, step: 1, aspect: 16 / 9, padding: 0.17 };

function review(text, change = {}, modules = {}, target = 'Film') {
  const sources = new Map([['main.rg', text], ...Object.entries(modules)]);
  const program = compile('main.rg', path => sources.get(path));
  return orbitSource({ program }, sources, target, { ...request, ...change });
}

function refused(result) {
  assert.deepEqual(Object.keys(result), ['reason']);
  assert.ok(result.reason.length);
}

test('read signed degrees, exact limits, padding and aspect from compiled orbit bindings', () => {
  assert.deepEqual(review(source), expected);
  const alternate = composeModel({ ...plan, aspect: 0.75 })
    .replace('yaw = yaw_read_out, start = start_read_out', 'start = start_read_out, yaw = yaw_read_out')
    .replace('-15.5deg, min = -3600deg, max = 3600deg, step = 1deg', '25deg, min = -45deg, max = 60deg, step = 0.5deg')
    .replaceAll('start_read_out', 'heading')
    .replaceAll('shot_read_out', 'closeup')
    .replaceAll('yaw_read_out', 'sweep');
  assert.deepEqual(review(alternate, { control: 'main.rg#heading' }),
    { ...expected, start: 25, min: -45, max: 60, step: 0.5, aspect: 0.75 });
  refused(review(alternate));
  assert.deepEqual(review(source.replace('-42.25deg', '0deg')), { ...expected, yaw: 0 });
  assert.deepEqual(review(source + '\n// start_read_out\nfn echo(start_read_out: Angle) -> Angle { return start_read_out }\n'), expected);
});

test('the specified shot, focus key, actor, export and control must match the compiled call', () => {
  for (const change of [{ shot: 'wide' }, { shot: 'unknown' }, { part: 'dial' }, { part: 'copy1/dial' },
    ...['start_read_out', 'other.rg#start_read_out', 'main.rg#yaw_read_out', 'main.rg#start_wide'].map(control => ({ control }))]) {
    refused(review(source, change));
  }
  for (const target of ['Model', 'Unknown']) refused(review(source, {}, {}, target));
  for (const [from, to, extra = ''] of [
    ['part = "copy2/dial"', 'part = "copy2/dial", id = "other"'],
    ['part = "copy2/dial"', 'part = Key', 'const Key = "copy2/dial"'],
    ['.shot("read-out")', '.shot(Name)', 'const Name = "read-out"'],
    ['.shot("read-out")', '.withCaption("orbit").shot("read-out")'],
    ['.shot("wide")', '.shot("read-out")'],
    ['shot_wide, shot_read_out', 'shot_wide, shot_read_out, shot_read_out'],
    ['shot_wide, shot_read_out', 'shot_wide, Alias', 'const Alias = shot_read_out'],
    ['video Film { sequence', 'video Film { let other = start_read_out\nsequence'],
  ]) refused(review(source.replace(from, to) + extra));
});

test('do not edit an angle used by a second argument, alias, cut, export setting or consumer', () => {
  for (const text of [
    source.replace('yaw = yaw_read_out', 'yaw = start_read_out'),
    source.replace('elevation = elevation_read_out', 'elevation = start_read_out'),
    source.replace('start = start_wide', 'start = start_read_out'),
    source.replace('yaw = yaw_wide', 'yaw = -start_read_out'),
    source + 'const spare = start_read_out',
    source + 'const spare = shot_read_out',
    source + 'video Other { sequence [shot_read_out] }\nexport Other to "other.mp4" at 30fps',
    source.replace('at 24fps', 'at pace(start_read_out)') + 'fn pace(x: Angle) -> Fps { return 24fps }',
    source + 'fn dormant() -> Angle { return start_read_out }',
  ]) refused(review(text));
});

test('select only direct local camera controls and a literal or default aspect', () => {
  for (const text of [
    source.replace('start = start_read_out', 'start = start_read_out + 0deg'),
    source.replace('start = start_read_out', 'start = bearing') + 'const bearing = start_read_out',
    source.replace('yaw = yaw_read_out', 'yaw = -yaw_read_out'),
    source.replace('yaw = yaw_read_out', 'yaw = -42.25deg'),
    source.replace('padding = padding_read_out', 'padding = padding_read_out * 1'),
    source.replace('part = "copy2/dial"', 'part = "copy2/dial", aspect = aspectRatio') + 'const aspectRatio = 1.75',
    source.replace('part = "copy2/dial"', 'part = "copy2/dial", aspect = 0.01'),
  ]) refused(review(text));
  for (const name of ['start_read_out', 'yaw_read_out']) {
    const line = source.split('\n').find(row => row.startsWith('const ' + name + ':'));
    const control = name.startsWith('start') ? 'angles.rg#' + name : request.control;
    refused(review(source.replace(line, 'use "angles.rg"'), { control }, { 'angles.rg': 'pub ' + line }));
  }
});

test('refuse stale or ambiguous source for the token being edited', () => {
  const project = { program: compile('main.rg', () => source) };
  for (const sources of [new Map(), new Map([['main.rg', source.replace('-15.5deg', '120.5deg')]]),
    new Map([['main.rg', source], ['copy.rg', source]])]) {
    refused(orbitSource(project, sources, 'Film', request));
  }
});
