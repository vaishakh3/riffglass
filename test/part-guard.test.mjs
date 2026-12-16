import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openProject } from 'riffglass';
import { initializeProject } from '../src/templates.mjs';

const controls = [
  'const a: Length = control(0.1m, min = 0.05m, max = 0.25m, step = 0.01m)',
  'const b: Length = control(0.1m, min = 0.05m, max = 0.25m, step = 0.01m)',
  'const ink: String = control("#aa23BC")',
];
// Names deliberately disagree with position. Both controls start at the same value.
const twins = [
  'const First = cylinder(a, 0.2m).at(0.3m, -0.4m, 0.5m).paint(ink).namedPart("left")',
  'const Last = cylinder(b, 0.2m).at(-0.3m, 0.4m, -0.5m).paint("#AA23bc").namedPart("right")',
  'export First to "other.glb"',
];
function setup(t, pieces = twins, members = 'First, Last') {
  const root = mkdtempSync(join(tmpdir(), 'rg-part-guard-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  const entry = join(root, 'main.rg');
  const source = [...controls, ...pieces, 'const Model = merge([' + members + '])', 'export Model to "model.glb"', ''].join('\n');
  writeFileSync(entry, source);
  const project = openProject(root);
  const sheet = project.partSheet('Model', { spatial: true });
  const request = (part, requirePart) => ({ sheetRevision: sheet.sheetRevision, part, requirePart });
  const propose = input => project.proposeControl('Model', input);
  return { sheet, request, propose, project, entry, source, root };
}
const edit = key => [key, 'diameter', 'by', '+20mm'];
const rightmost = { shape: 'cylinder', paint: '#AA23BC', extreme: 'rightmost' };
function refused(result) {
  assert.equal(result.status, 'declined');
  assert.ok(result.reason);
  assert.deepEqual(result.candidates, []);
  assert.ok(!Object.hasOwn(result, 'revision'));
}

test('the unique extreme depends on the saved local origins, independent of keys, order and caller rows', t => {
  for (const members of ['First, Last', 'Last, First']) {
    const { sheet, request, propose } = setup(t, twins, members);
    sheet.spatial.rows[0][2].fill(900);
    sheet.spatial.rows.pop();
    sheet.rows.length = 0;
    for (const [positive, negative] of [['rightmost', 'leftmost'], ['lowest', 'highest'], ['frontmost', 'backmost']]) {
      for (const [extreme, yes, no] of [[positive, 'left', 'right'], [negative, 'right', 'left']]) {
        const rule = { ...rightmost, extreme };
        const expected = propose({ sheetRevision: sheet.sheetRevision, part: edit(yes) });
        assert.equal(expected.value, 0.11);
        assert.deepEqual(propose(request(edit(yes), rule)), expected);
        refused(propose(request(edit(no), rule)));
      }
    }
  }
});

test('match the current paint, including absent paint, and require enough evidence to distinguish twins', t => {
  const { request, propose } = setup(t, [twins[0], 'const Last = sphere(b).namedPart("ball")']);
  const repaint = ['left', 'color', '#224466'];
  assert.equal(propose(request(repaint, { paint: '#AA23bC' })).value, '#224466');
  assert.equal(propose(request(edit('ball'), { paint: null })).value, 0.11);
  assert.equal(propose(request(edit('ball'), { shape: 'sphere' })).value, 0.11);
  assert.equal(propose(request(edit('left'), { extreme: 'rightmost' })).value, 0.11);
  for (const rule of [{ paint: null }, { paint: '#224466' }, { shape: 'sphere' }, rightmost]) {
    refused(propose(request(repaint, rule)));
  }
  const pair = setup(t);
  for (const rule of [{ paint: '#aa23bc' }, { shape: 'cylinder' }, { paint: '#aa23bc', shape: 'cylinder' }]) {
    refused(pair.propose(pair.request(edit('left'), rule)));
  }
});

test('fixed pieces can win, tie or fall outside a filter, with rounding allowance at one nanometre', t => {
  for (const [x, ok] of [
    ['0.4', false], ['0.3', false], ['0.2999999999', false], ['0.299999999', false],
    ['0.299999998', true], ['-0.3', true],
  ]) {
    const fixed = 'const Fixed = cylinder(0.2m, 0.3m).paint("#aa23bc").at(' + x + 'm, 0m, 0m).namedPart("fixed")';
    const { propose, request } = setup(t, [...twins, fixed], 'Fixed, Last, First');
    const choice = propose(request(edit('left'), rightmost));
    if (ok) assert.equal(choice.status, 'proposed');
    else refused(choice);
  }
  for (const shape of ['sphere(0.2m).paint("#aa23bc")', 'cylinder(0.2m, 0.3m).paint("#111111")']) {
    const fixed = 'const Fixed = ' + shape + '.at(1m, 0m, 0m).namedPart("fixed")';
    const { propose, request } = setup(t, [...twins, fixed], 'First, Fixed, Last');
    refused(propose(request(edit('left'), { extreme: 'rightmost' })));
    assert.equal(propose(request(edit('left'), rightmost)).status, 'proposed');
  }
});

test('no partial match when a sibling or transform prevents complete spatial rows', t => {
  for (const piece of [
    'torus(1m, 0.2m).namedPart("ring")', 'box(1m, 1m, 1m)',
    'sphere(1m).namedPart("extra").at(0.4m + 0.2m, 0m, 0m)',
    'sphere(1m).namedPart("extra").rotate(30deg, 0deg, 0deg)',
    'sphere(1m).namedPart("extra").fitSize(0.4m)',
  ]) {
    const { propose, request, sheet } = setup(t, twins, 'First, Last, ' + piece);
    assert.ok(sheet.spatial.reason);
    const result = propose(request(edit('left'), rightmost));
    refused(result);
    if (sheet.rows.length) {
      assert.equal(propose({ sheetRevision: sheet.sheetRevision, part: edit('left') }).status, 'proposed');
      assert.match(result.reason, /Cannot check requirePart/);
    }
  }
});

test('no patch or preview for a mismatch, stale or preserved input, or explicit refusal', t => {
  const { propose, request, project, entry, source, root } = setup(t);
  const wrong = request(edit('right'), rightmost);
  const right = request(edit('left'), rightmost);
  assert.deepEqual(project.previewControl('Model', wrong), propose(wrong));
  refused(propose(wrong));
  refused(propose(request(['right', 'radius', 'bad'], rightmost)));
  refused(propose(request(null, rightmost)));
  assert.equal(propose({ ...right, preserveTargets: ['First'] }).status, 'declined');
  assert.equal(propose(request(['left', 'radius', '1m'], rightmost)).status, 'declined');
  assert.equal(readFileSync(entry, 'utf8'), source);
  writeFileSync(entry, source.replace('0.3m, -0.4m', '-0.8m, -0.4m'));
  assert.throws(() => openProject(root).proposeControl('Model', right), { code: 'RG411' });
  assert.throws(() => project.previewControl('Model', right), { code: 'RG411' });
});

test('invalid requirements fail before getters, proxies, mixed request kinds or silent omission', t => {
  const { request, propose, project } = setup(t);
  const fail = () => assert.fail('must not access untrusted data');
  const bad = input => assert.throws(() => propose(input), { code: 'RG429' });
  for (const rule of [
    undefined, null, 'rightmost', [], {}, Object.create(rightmost), { ...rightmost, key: 'left' },
    { shape: 'torus' }, { paint: '#123' }, { paint: undefined }, { paint: { toString: fail } },
    { extreme: 'right' }, { shape: null }, { paint: '#abcdef', extreme: null },
    { ...rightmost, [Symbol()]: 42 }, Object.defineProperty({}, 'shape', { value: 'box' }),
    Object.defineProperty({}, 'shape', { get: fail }), new Proxy(rightmost, { get: fail, ownKeys: fail }),
  ]) bad(request(edit('left'), rule));
  bad(request(null, {}));
  bad(request(['right', 'diameter', 'incorrect', '20mm'], rightmost));
  bad(Object.defineProperty(request(edit('left'), rightmost), 'requirePart', { get: fail }));
  bad({ sheetRevision: project.controlSheet('Model').sheetRevision, selection: ['main.rg#a', 0.11], requirePart: rightmost });
});
