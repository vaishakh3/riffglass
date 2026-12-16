import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openProject } from 'riffglass';
import { spliceSource } from '../src/mcp/source-edit.mjs';
import { initializeProject } from '../src/templates.mjs';

const pictures = { size: '256x200', views: ['front', 'quarter'] };
const twin = { shape: 'cylinder', paint: '#aa11BC', count: 2, change: ['diameter', 'by', '+2cm'] };
const a = 'const a: Length = control(0.1m, min = 0.05m, max = 0.25m, step = 0.01m)';
const b = 'const b: Length = control(0.2m, min = 0.05m, max = 0.25m, step = 0.01m)';
const left = 'const A = cylinder(a, 0.2m).at(-0.3m, 0m, 0m).paint("#aa11bc").namedPart("left")';
const right = 'const B = cylinder(b, 0.2m).at(0.3m, 0m, 0m).paint("#AA11BC").namedPart("right")';
const source = ['// Dials 🎛', a, b, left, right, 'const Model = merge([B, A])', 'export Model to "pair.glb"',
  'export A to "one.glb"', 'export B to "two.glb"', ''].join('\r\n');

function setup(t, text = source, target = 'Model', extra = {}) {
  const root = mkdtempSync(join(tmpdir(), 'rg-set-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  initializeProject(root, 'asset');
  const path = join(root, 'main.rg');
  writeFileSync(path, text);
  for (const [name, contents] of Object.entries(extra)) writeFileSync(join(root, name), contents);
  const project = openProject(root);
  const sheet = project.partSheet(target, { spatial: true });
  const input = { sheetRevision: sheet.sheetRevision, ...twin };
  const preview = (changes, options = { size: '80x80', views: ['front'] }) =>
    project.previewPartSet(target, { ...input, ...changes }, options);
  return { root, path, project, sheet, input, preview };
}

function declined(result) {
  assert.equal(result.status, 'declined');
  assert.ok(result.reason);
  assert.deepEqual(Object.keys(result).sort(), ['reason', 'status', 'target']);
}

function replacement(source, { path, expectedSha256: sha256, edits }) {
  const [first, ...also] = edits.map(({ declaration, before: find, after: text }) => ({ declaration, find, text }));
  return spliceSource({ text: source, sha256 }, { mode: 'replace', path, ...first, also });
}

// The original single-tuple experiment still requires refusal. These are new
// host-supplied requests. Check both members against a separately compiled edit.
const { models } = JSON.parse(readFileSync(new URL('../docs/release/agent-proof/space/bundle.json', import.meta.url)));
for (const [target, paint, change, locked, parts, before, after] of [
  ['FieldStereo', '#19344c', ['color', '#8743c5'], 'Orrin', ['calvo', 'zefin'], '"#19344c"', '"#8743c5"'],
  ['AtlasOven', '#23344d', ['height', '390mm'], 'Pando', ['firaq', 'yelto'], '0.44m', '0.39m'],
]) test(target + ' matches an independent two-literal edit and both rendered views', t => {
  const { source } = models.find(m => m.target === target);
  const { preview, project, path } = setup(t, source, target);
  const request = { shape: 'box', paint, count: 2, change };
  const result = preview(request, { compare: true, ...pictures });
  assert.equal(result.status, 'proposed');
  assert.deepEqual(result.edits.map(e => e.part).sort(), parts);
  assert.deepEqual(new Set(result.affectedTargets), new Set([target, locked]));
  const expected = source.replaceAll('control(' + before, 'control(' + after);
  assert.equal(replacement(source, result), expected);
  assert.deepEqual(result.comparison.saved, project.inspect(target, pictures));
  assert.ok(result.comparison.changedPixels.every(n => n > 0));
  const edited = setup(t, expected, target).project;
  assert.deepEqual(result.inspection, edited.inspect(target, pictures));
  declined(preview({ ...request, preserveTargets: [locked] }));
  assert.equal(readFileSync(path, 'utf8'), source);
});

test('each delta uses its own saved radius, regardless of part order, stale caller rows or token length', t => {
  const { preview, path, sheet } = setup(t);
  sheet.rows.length = 0;
  sheet.spatial.rows.pop();
  const result = preview();
  assert.equal(result.status, 'proposed');
  assert.deepEqual(result.edits.map(e => [e.part, e.field, e.value]), [['left', 'radius', 0.11], ['right', 'radius', 0.21]]);
  assert.deepEqual(new Set(result.affectedTargets), new Set(['Model', 'A', 'B']));
  assert.ok(result.edits[0].offset < result.edits[1].offset);
  for (const { offset, before } of result.edits) assert.equal(source.slice(offset, offset + before.length), before);
  assert.equal(replacement(source, result), source.replace('control(0.1m', 'control(0.11m').replace('control(0.2m', 'control(0.21m'));
  assert.deepEqual(preview({ change: ['radius', 'by', '-20mm'] }).edits.map(e => e.value), [0.08, 0.18]);
  assert.equal(readFileSync(path, 'utf8'), source);
});

test('decline the whole set for any lock, range error, no-op, imprecise length or count mismatch', t => {
  const { preview, path } = setup(t);
  for (const preserveTargets of [['A'], ['B'], ['Model'], ['Unknown']]) declined(preview({ preserveTargets }));
  for (const change of [['radius', '0.1m'], ['radius', 'by', '+6cm'], ['radius', 'by', '5mm'],
    ['radius', '0.110000000000000000001m'], ['width', '100mm'], ['color', '#112233']]) declined(preview({ change }));
  for (const criteria of [{ count: 3 }, { shape: 'sphere' }, { paint: null }]) declined(preview(criteria));
  assert.equal(readFileSync(path, 'utf8'), source);
});

test('include fixed matches, decline shared controls, unsupported geometry or edits spanning modules', t => {
  for (const text of [
    source.replace('cylinder(a,', 'cylinder(0.1m,'),
    source.replace('cylinder(a,', 'cylinder(b,'),
    source.replace('[B, A]', '[B, A, cylinder(0.1m, 0.1m).paint("#aa11bc").namedPart("third")]'),
    source.replace('merge([B, A])', 'merge([B, A]).fitSize(1m)'),
  ]) declined(setup(t, text).preview());
  const split = source.replace(a, 'use "other.rg"').replace(left, '').replace('export A to "one.glb"', '');
  const { preview, sheet } = setup(t, split, 'Model', { 'other.rg': a + '\n' + 'pub ' + left + '\n' });
  assert.equal(sheet.rows.length, 2);
  assert.match(preview().reason, /one local module/);
});

test('the upper count bound works with unpainted members and ignores a different swatch', t => {
  const keys = Array.from({ length: 8 }, (_, i) => 'dial' + i);
  const text = [
    ...keys.map(key => a.replace('const a:', 'const ' + key + ':')),
    'const Other = cylinder(0.1m, 0.2m).paint("#444444").namedPart("other")',
    'const Model = merge([Other, ' + keys.map((key, i) =>
      `cylinder(${key}, 0.2m).at(${i}m, 0m, 0m).namedPart("${key}")`).join(', ') + '])',
    'export Model to "dials.glb"', 'export Other to "other.glb"',
  ].join('\n');
  const { preview } = setup(t, text);
  const result = preview({ count: 8, paint: null, preserveTargets: ['Other'] });
  assert.equal(result.status, 'proposed');
  assert.deepEqual(result.edits.map(edit => edit.part), keys);
  assert.deepEqual(result.affectedTargets, ['Model']);
});

test('two individually valid changes must also fit the combined module byte budget', t => {
  const suffix = '//' + 'x'.repeat(256_000 - Buffer.byteLength(source) - 3);
  const { preview } = setup(t, source + suffix);
  assert.match(preview().reason, /256,000/);
});

test('reject malformed input without reading getters, and reject stale sheets and disk snapshots', t => {
  const { preview, path, input, project, root } = setup(t);
  const trap = { get count() { assert.fail('observed getter'); } };
  assert.throws(() => project.previewPartSet('Model', trap), { code: 'RG429' });
  for (const bad of [{ count: 1 }, { count: 9 }, { count: 2.5 }, { shape: 'mesh' }, { paint: 'red' },
    { change: ['color', 'by', '#112233'] }, { change: ['radius'] }, { change: ['radius', , '1m'] },
    { change: new Proxy([], {}) }, { preserveTargets: [42] }, { part: ['left', 'radius', '0.09m'] }]) {
    assert.throws(() => preview(bad), { code: 'RG429' });
  }
  assert.throws(() => preview({ sheetRevision: project.controlSheet('Model').sheetRevision }), { code: 'RG411' });
  writeFileSync(path, source + '// intervening edit');
  assert.throws(() => preview(), { code: 'RG411' });
  assert.throws(() => openProject(root).previewPartSet('Model', input), { code: 'RG411' });
});
