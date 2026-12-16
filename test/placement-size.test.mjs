import assert from 'node:assert/strict';
import test from 'node:test';
import { applyPlacementPatch, placementRevision, placementSheet, proposePlacement, selectPlacement } from '../src/part-placement.mjs';
import { auditPlacement } from '../src/placement-audit.mjs';
import { controlRevision } from '../src/project-controls.mjs';
import { loadProject } from '../src/project.mjs';
import { templateDirectory } from '../src/templates.mjs';

const pieces = [
  'const A = box(2m, 2m, 2m).namedPart("base")',
  'const B = box(1m, 1m, 1m).place(A, "right").namedPart("arm")',
  'const C = sphere(0.5m, 8).place(B, "front").namedPart("lamp")',
];
const fit = '.fitSize(2m)';
const model = 'const Model = merge([A, B, C])';
const entry = [...pieces, model + fit, 'export Model to "model.glb"', 'video Film { sequence [Model.turntable(1s)] }',
  'export Film to "film.mp4" at 24fps', ''].join('\n');
const option = { keepPartSizes: true };

function load(text, modules = {}) {
  const sources = new Map();
  const overlay = new Map([['main.rg', text], ...Object.entries(modules)]);
  const project = loadProject(templateDirectory('asset'), sources, { overlay });
  const saved = () => project.plan(project.target('Model'));
  const mesh = () => saved().value;
  const { sheetRevision } = placementSheet(project, sources, 'Model');
  const request = { sheetRevision, child: 'lamp', support: 'base', side: 'below' };
  const propose = (change, get = saved) => proposePlacement(project, sources, 'Model', { ...request, ...change }, get);
  const preview = change => {
    const proposal = propose({ ...option, ...change });
    assert.equal(proposal.status, 'proposed', proposal.reason);
    const next = applyPlacementPatch(text, proposal);
    const audit = auditPlacement(mesh(), load(next).mesh(), proposal);
    return { proposal, next, audit };
  };
  return { project, sources, mesh, saved, request, propose, preview };
}

test('change the face, support and fitted size at original offsets, including a model declared first', () => {
  const start = model + '.fitSize(axis = "height", // 🎛 2.000m\r\n  size = (2.000m))';
  const text = [start, ...pieces, 'export Model to "model.glb"'].join('\r\n');
  const { proposal, next, audit } = load(text).preview();
  assert.deepEqual(proposal.fit, { axis: 'height', before: 2, after: 3, declaration: 'Model' });
  assert.deepEqual(proposal.edits.map(e => [e.before, e.after]), [['2.000m', '3m'], ['B', 'A'], ['"front"', '"below"']]);
  assert.equal(next, text.replace('(2.000m)', '(3m)').replace('B, "front"', 'A, "below"'));
  assert.equal(audit.eligible, true, audit.reasons.join(' '));
  assert.deepEqual(audit.moved.map(p => p.key), ['lamp']);
  assert.deepEqual(audit.changed, []);
});

test('English resolves to the same pinned typed move, preserving original revisions for ordinary requests', () => {
  const { project, sources, request, propose, preview } = load(entry);
  const { sheetRevision, child, support, side } = request;
  const english = { sheetRevision, move: 'Put the lamp below the base.', ...option };
  const typed = selectPlacement(project, sources, 'Model', english).request;
  assert.deepEqual(typed, { ...request, ...option });
  const protect = { ...english, preserveTargets: ['Film'] };
  const choice = selectPlacement(project, sources, 'Model', protect);
  assert.deepEqual(choice.request, { ...typed, preserveTargets: ['Film'] });
  assert.equal(propose(choice.request).status, 'declined');
  const old = propose();
  assert.equal(old.revision, controlRevision(project, sources, 'Model', 'riffglass.placement/1',
    [sheetRevision, child, support, side, []]));
  assert.ok(!('fit' in old) && !('keepPartSizes' in old));
  const { proposal, audit } = preview(typed);
  assert.equal(proposal.keepPartSizes, true);
  assert.deepEqual(proposal.affectedTargets, ['Model', 'Film']);
  assert.notEqual(proposal.revision, old.revision);
  assert.equal(placementRevision(project, sources, 'Model', typed), proposal.revision);
  assert.equal(audit.eligible, true);
  for (const keepPartSizes of [false, null, 1, 'true', undefined]) {
    assert.throws(() => propose({ keepPartSizes }), { code: 'RG429' });
    assert.throws(() => selectPlacement(project, sources, 'Model', { ...english, keepPartSizes }), { code: 'RG429' });
  }
});

test('the entire moving branch contributes to the new extent, with unchanged contact checks', () => {
  const text = entry.replace('box(1m, 1m, 1m)', 'box(4m, 1m, 1m)').replace('B, "front"', 'B, "above"').replace(fit, '.fitSize(2.5m)');
  const { proposal, audit } = load(text).preview({ child: 'arm', side: 'above' });
  assert.deepEqual(proposal.followers, ['lamp']);
  assert.equal(proposal.fit.after, 4);
  assert.equal(audit.eligible, true, audit.reasons.join(' '));
  assert.deepEqual(audit.moved.map(p => p.delta), [[-3, 1.5, 0], [-3, 1.5, 0]]);
  assert.equal(load(entry).preview({ side: 'right' }).audit.eligible, false);
});

test('preserve a fit literal when its extent stays fixed and support both other axes', () => {
  const { proposal, next } = load(entry).preview({ side: 'left' });
  assert.equal(proposal.keepPartSizes, true);
  assert.ok(!('fit' in proposal));
  assert.ok(next.includes(fit));
  for (const [axis, initial, final] of [['width', 3, 4], ['depth', 2.5, 2]]) {
    const text = entry.replace(fit, '.fitSize(' + initial + 'm, "' + axis + '")');
    const { proposal, audit } = load(text).preview({ side: 'left' });
    assert.deepEqual(proposal.fit, { axis, before: initial, after: final, declaration: 'Model' });
    assert.equal(audit.eligible, true, audit.reasons.join(' '));
  }
});

test('evaluate only a validated, local literal fit after resolving the requested move', () => {
  const skip = () => assert.fail('The saved mesh was requested too early.');
  const plain = load(entry.replace(fit, '')).propose(option, skip);
  assert.equal(plain.status, 'proposed');
  assert.ok(plain.keepPartSizes && !('fit' in plain));
  const { request, propose, mesh, saved } = load(entry);
  assert.equal(propose({}, skip).status, 'proposed');
  for (const change of [{ child: 'none' }, { support: 'lamp' }, { preserveTargets: ['Film'] }]) {
    assert.equal(propose({ ...option, ...change }, skip).status, 'declined');
  }
  assert.throws(() => propose({ ...option, sheetRevision: '0'.repeat(64) }, skip), { code: 'RG411' });
  let calls = 0;
  assert.equal(propose(option, () => { calls++; return saved(); }).status, 'proposed');
  assert.equal(calls, 1);
  for (const bad of [undefined, [], mesh().slice(1), mesh().map(p => ({ ...p, key: 'arm' }))]) {
    assert.equal(propose(option, () => ({ value: bad })).status, 'declined');
  }
  for (const text of [
    entry.replace(fit, '.fitSize(h)') + 'const h: Length = control(2m, min = 1m, max = 3m, step = 1m)',
    entry.replace(fit, '.fitSize(1m + 1m)'),
    entry.replace(fit, '.fitSize(2m, dim)') + 'const dim = "height"',
  ]) assert.equal(load(text).propose(option, skip).status, 'declined');
  const imports = { 'parts.rg': pieces.map(p => 'pub ' + p).join('\n') };
  const mixed = load(entry.replace(pieces.join('\n'), 'use "parts.rg"'), imports);
  assert.equal(mixed.propose(option, skip).status, 'declined');
  assert.equal(mixed.propose({}, skip).status, 'proposed');
});

test('only the reviewed fit token can be changed outside the child declaration', () => {
  const text = entry.replace(fit, '.fitSize( // 2m\n  2m)');
  const { proposal } = load(text).preview();
  const { edits, fit: info } = proposal;
  const change = edits.at(-1), child = edits.slice(0, -1);
  const invalid = fields => assert.throws(() => applyPlacementPatch(text, { ...proposal, ...fields }), { code: 'RG411' });
  for (const patch of [{ axis: 'depth' }, { before: 1 }, { after: 4 }, { after: Infinity }, { declaration: 'C' }]) {
    invalid({ fit: { ...info, ...patch } });
  }
  for (const patch of [{ offset: text.indexOf('2m') }, { offset: text.indexOf('// 2m') + 3 },
    { before: '2' }, { after: '3m).fitSize(4m' }]) invalid({ edits: [...child, { ...change, ...patch }] });
  invalid({ edits: child });
  invalid({ target: 'Another' });
  invalid({ keepPartSizes: undefined });
  invalid({ edits: edits.toReversed() });
  const { project, sources, request, mesh } = load(text);
  const changed = new Map(sources).set('main.rg', text.replace('  2m)', '  3m)'));
  const { sheetRevision } = placementSheet(project, changed, 'Model');
  assert.throws(() => proposePlacement(project, changed, 'Model', { ...request, sheetRevision, ...option }, mesh), { code: 'RG411' });
});

test('recompile the combined draft even when a placement alone would exceed the scale limits', () => {
  const pair = (dim, side, size) => [
    'const A = box(D, D, D).namedPart("base")', 'const C = box(D, D, D).place(A, "' + side + '").namedPart("lamp")',
    'const Model = merge([A, C]).fitSize(' + size + 'm)', 'export Model to "model.glb"',
  ].join('\n').replaceAll('D', dim + 'm');
  for (const [dim, from, to, size, expected] of [[1, 'left', 'below', 0.0015, 0.003], [0.5, 'above', 'right', 750, 375]]) {
    const text = pair(dim, from, size);
    const { propose, preview } = load(text);
    const draft = applyPlacementPatch(text, propose({ side: to }));
    assert.throws(() => load(draft).mesh(), { code: 'RG302' });
    const { proposal, audit } = preview({ side: to });
    assert.equal(proposal.fit.after, expected);
    assert.equal(audit.eligible, true);
  }
  for (const [dim, from, side, size] of [[0.25, 'above', 'left', 0.001], [1, 'front', 'above', 750]]) {
    assert.equal(load(pair(dim, from, size)).propose({ ...option, side }).status, 'declined');
  }
  const text = pair(1, 'right', 8) + '\n//';
  const full = text.padEnd(256000, 'z');
  const { propose } = load(full);
  assert.equal(propose().status, 'proposed');
  assert.match(propose(option).reason, /256,000/);
});
