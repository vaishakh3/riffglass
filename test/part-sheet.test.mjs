import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { openProject } from 'riffglass';
import { initializeProject } from '../src/templates.mjs';
import { source } from '../benchmarks/authoring/literal/asset.mjs';

function setup(t, text = source('riffglass')) {
  const root = mkdtempSync(join(tmpdir(), 'rg-part-sheet-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  const entry = join(root, 'main.rg');
  writeFileSync(entry, text);
  const project = openProject(root);
  const sheet = project.partSheet('Model');
  const choose = (part, preserveTargets = []) => ({ sheetRevision: sheet.sheetRevision, part, preserveTargets });
  const propose = (...args) => project.proposeControl('Model', choose(...args));
  return { project, entry, root, sheet, choose, propose };
}

test('a measured edit of a named part is the same reviewed patch as the exact typed value', t => {
  const { project, sheet, entry, propose, choose } = setup(t);
  const ordinary = project.controlSheet('Model');
  assert.notEqual(sheet.sheetRevision, ordinary.sheetRevision);
  assert.equal(sheet.unit, 'm');
  assert.deepEqual(sheet.columns, ['part', 'field', 'value', 'range', 'also']);
  assert.equal(sheet.rows.length, 13);
  assert.deepEqual(sheet.rows.filter(r => r[0] === 'dial_right'), [
    ['dial_right', 'radius', 0.09, [0.05, 0.13], ['Film']],
    ['dial_right', 'z', 0.14, [0.04, 0.22], ['Film']],
    ['dial_right', 'color', '#fff1cb', null, ['Film']],
  ]);
  const edits = [
    [['pad_right', 'width', '44cm'], 'd', 0.44],
    [['dial_mid', 'color', '#773bde'], 'e', '#773bde'],
    [['dial_left', 'z', 'by', '-9 cm'], 'l', 0.05],
    [['pad_left', 'color', '#ff6552'], 'b', '#ff6552'],
    [['dial_right', 'z', '+0.21m'], 'g', 0.21],
    [['dial_right', 'diameter', '120mm'], 'a', 0.06],
    [['dial_right', 'diameter', 'by', '-60mm'], 'a', 0.06],
    [['pad_right', 'width', 'by', '+12cm'], 'd', 0.44],
  ];
  for (const [part, slot, value] of edits) {
    const expected = project.proposeControl('Model', { sheetRevision: ordinary.sheetRevision, selection: ['main.rg#' + slot, value] });
    assert.equal(expected.status, 'proposed');
    assert.deepEqual(propose(part), expected);
    const options = { views: ['front', 'quarter'], compare: true, size: '160x96' };
    const preview = project.previewControl('Model', choose(part), options);
    assert.equal(preview.revision, expected.revision);
    assert.ok(preview.comparison.changedPixels.some(n => n > 0), String(part));
    assert.equal(propose(part, ['Film']).status, 'declined');
  }
  assert.equal(readFileSync(entry, 'utf8'), source('riffglass'));
});

test('a part sheet cannot stand in for another revision, target or the ID sheet', t => {
  const { project, root, sheet, entry, choose, propose } = setup(t);
  const edit = ['dial_right', 'diameter', '120mm'];
  const wanted = propose(edit);
  const { sheetRevision } = project.controlSheet('Model');
  assert.throws(() => project.proposeControl('Model', { sheetRevision, part: edit }), { code: 'RG411' });
  assert.throws(() => project.proposeControl('Model', { sheetRevision: sheet.sheetRevision, selection: null }), { code: 'RG411' });
  assert.throws(() => project.proposeControl('Film', choose(edit)), { code: 'RG411' });
  assert.deepEqual(project.partSheet('Film').rows, []);
  sheet.rows.at(-3)[3][0] = 0;
  sheet.rows.at(-3)[0] = 'renamed';
  sheet.rows.at(-3)[4].length = 0;
  assert.deepEqual(propose(edit), wanted);
  assert.equal(propose(edit, ['Film']).status, 'declined');
  assert.equal(propose(['dial_right', 'radius', '1mm']).status, 'declined');
  writeFileSync(entry, '// an intervening edit\n' + source('riffglass'));
  assert.throws(() => openProject(root).proposeControl('Model', choose(edit)), { code: 'RG411' });
  assert.throws(() => project.previewControl('Model', choose(edit)), { code: 'RG411' });
});

test('wrong fields, missing units, unsigned deltas, unsafe lengths and unchanged values produce no patch', t => {
  const { propose } = setup(t);
  for (const part of [
    null, ['pad_left', 'width', '54cm'], ['pad_left', 'diameter', '36cm'], ['pad_left', 'width', '0.35'],
    ['dial', 'radius', '7cm'], ['dial_left', 'z', 'by', '9cm'], ['dial_left', 'z', '9cm north'],
    ['Dial_left', 'z', '9cm'], ['dial_left', 'z', 'by', '+100cm'], ['dial_left', 'z', 'by', '+0cm'],
    ['dial_left', 'color', 'by', '+1m'], ['dial_left', 'color', '#FFF1CB'], ['dial_left', 'color', 'red'],
    ['pad_left', 'width', '.33333333333333333333333333333m'], ['dial_mid', 'diameter', '180mm'],
    ['dial_right', 'radius', '120mm and violet'], ['dial_left', '__proto__', '10mm'],
  ]) assert.equal(propose(part).status, 'declined', String(part));
});

test('strict data validation runs before access, including mixed and sparse tuples', t => {
  const { project, choose } = setup(t);
  const part = ['pad_right', 'width', '40cm'];
  let reads = 0;
  const get = () => { reads++; return '40cm'; };
  const poison = Object.defineProperty([...part], '2', { get });
  const proxy = new Proxy(part, { get });
  for (const input of [
    { ...choose(part), selection: null }, { ...choose(part), extra: true },
    Object.defineProperty(choose(part), 'part', { get }),
    ...[undefined, Array(3), poison, proxy, ['a', 'radius', 0.04], [['a', 'z', '1m'], part],
      ['a', 'z', 'to', '1m'], ['a', 'z', {}], Object.assign([...part], { extra: 1 })].map(p => choose(p)),
  ]) assert.throws(() => project.proposeControl('Model', input), { code: 'RG429' });
  assert.equal(reads, 0);
});

test('a permissive source range does not make dimensions signed or prevent a negative position', t => {
  const { propose } = setup(t, [
    'const radius: Length = control(0.1m, min = -1m, max = 1m, step = 0.01m)',
    'const slide: Length = control(0m, min = -1m, max = 1m, step = 0.01m)',
    'const Model = cylinder(radius, 0.2m).namedPart("handle").at(slide, 0m, 0m)',
    'export Model to "model.glb"', '',
  ].join('\n'));
  for (const edit of [['radius', '0m'], ['diameter', 'by', '-20cm'], ['diameter', '-10cm']]) {
    assert.equal(propose(['handle', ...edit]).status, 'declined');
  }
  assert.equal(propose(['handle', 'x', 'by', '-3cm']).value, -0.03);
  assert.equal(propose(['handle', 'radius', 'by', '-1cm']).value, 0.09);
});

test('a signed coordinate can change across zero on a mesh also reused by another export', t => {
  const { sheet, propose } = setup(t, [
    'const label = "🎛" const z: Length = control(-( (0.10m) ), min = -1m, max = 1m, step = 0.01m)',
    'const Raw = sphere(0.1m).at(0m, 0m, z)',
    'const Second = Raw.namedPart("spare")', 'export Second to "second.glb"',
    'const Model = Raw.namedPart("panel\\u002fdial")', 'export Model to "model.glb"',
    'video Film { sequence [Second.turntable(1s)] }', 'export Film to "film.mp4" at 24fps', '',
  ].join('\r\n'));
  assert.deepEqual(sheet.rows, [['panel/dial', 'z', -0.1, [-1, 1], ['Second', 'Film']]]);
  const edit = ['panel/dial', 'z', 'by', '+100.0001mm'];
  const result = propose(edit);
  assert.deepEqual(result.affectedTargets, ['Second', 'Model', 'Film']);
  assert.equal(result.before, '-( (0.10m) )');
  assert.equal(result.after, '0.0000001m');
  for (const name of ['Second', 'Film']) assert.equal(propose(edit, [name]).status, 'declined');
  for (const z of ['0m', '-20cm']) assert.equal(propose(['panel/dial', 'z', z]).status, 'proposed');
});

test('spatial rows identify fixed siblings and twins without granting more edits', t => {
  const { project, root, sheet } = setup(t);
  const detail = project.partSheet('Model', { spatial: true });
  const { spatial, exports, ...plain } = detail;
  assert.deepEqual(plain, sheet);
  assert.deepEqual(project.partSheet('Model', { spatial: false }), sheet);
  assert.deepEqual(exports, [{ name: 'Model', path: 'model.glb' }, { name: 'Film', path: 'film.mp4' }]);
  assert.equal(spatial.rows.length, 6);
  assert.deepEqual(spatial.rows[5], ['dial_right', 'cylinder', [0.35, 0.26, 0.14],
    { radius: 0.09, height: 0.12 }, '#fff1cb']);
  const choose = (part, preserveTargets) => project.proposeControl('Model', {
    sheetRevision: detail.sheetRevision, part, preserveTargets,
  });
  const change = ['dial_right', 'radius', '8cm'];
  assert.equal(choose(change, []).status, 'proposed');
  assert.equal(choose(change, ['Film']).status, 'declined');
  assert.equal(choose(['chassis', 'height', '15cm'], []).status, 'declined');
  assert.deepEqual(cli(root, 'spatial'), detail);
  assert.deepEqual(cli(root, 'parts'), sheet);
  spatial.rows[5][2][0] = -99;
  assert.equal(project.partSheet('Model', { spatial: true }).spatial.rows[5][2][0], 0.35);
});

test('an unnamed primitive leaves the editable part sheet intact', t => {
  const { project, sheet } = setup(t, [
    'const width: Length = control(0.1m, min = 0.05m, max = 1m, step = 0.01m)',
    'const Model = merge([box(width, 0.1m, 0.2m).namedPart("sole"), sphere(0.01m)])',
    'export Model to "model.glb"', '',
  ].join('\n'));
  const { spatial, exports, ...rest } = project.partSheet('Model', { spatial: true });
  assert.deepEqual(rest, sheet);
  assert.deepEqual(exports, [{ name: 'Model', path: 'model.glb' }]);
  assert.match(spatial.reason, /part key/);
  assert.equal('rows' in spatial, false);
  assert.equal(sheet.rows.length, 1);
});

function cli(cwd, kind) {
  const path = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
  return JSON.parse(execFileSync(process.execPath, [path, 'check', 'Model', '--sheet', kind, '--json'],
    { cwd, encoding: 'utf8' }));
}
