import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openProject } from 'riffglass';
import { initializeProject } from '../src/templates.mjs';

// One part has both a shared dimension and a local finish. The film depends
// on the spare through a dormant branch, even though it shows a plain cube.
const source = [
  'const r: Length = control(0.12m, min = 0.08m, max = 0.15m, step = 0.01m)',
  'const ink: String = control("#af3147")',
  'const Raw = sphere(r)',
  'const Spare = Raw.namedPart("replacement")',
  'const Model = Raw.paint(ink).namedPart("button")',
  'fn choose() -> Mesh { if false { return Spare } return box(1m, 1m, 1m) }',
  'video Film { sequence [choose().turntable(1s)] }',
  'export Model to "model.glb"',
  'export Spare to "spare.glb"',
  'export Film to "film.mp4" at 24fps', '',
].join('\n');
const paint = ['button', 'color', '#009977'];
const resize = ['button', 'diameter', '26cm'];

function setup(t, text = source) {
  const root = mkdtempSync(join(tmpdir(), 'rg-preserve-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  initializeProject(root, 'asset');
  writeFileSync(join(root, 'main.rg'), text);
  return { root, project: openProject(root) };
}

test('one part can have both locked and available fields, including a dormant film consumer', t => {
  const { project } = setup(t);
  const normal = project.partSheet('Model', { spatial: true });
  const sheet = project.partSheet('Model', { spatial: true, preserveTargets: ['Film'] });
  assert.deepEqual(sheet.columns, ['part', 'field', 'value', 'range', 'locked']);
  assert.deepEqual(sheet.rows, [
    ['button', 'radius', 0.12, [0.08, 0.15], true],
    ['button', 'color', '#af3147', null, false],
  ]);
  assert.deepEqual(sheet.spatial, normal.spatial);
  assert.deepEqual(sheet.exports, normal.exports);
  const { sheetRevision, preserveTargets } = sheet;
  assert.notEqual(sheetRevision, normal.sheetRevision);
  assert.deepEqual(project.partSheet('Model', { preserveTargets }).rows, sheet.rows);
  assert.ok(project.partSheet('Model', { preserveTargets: ['Model'] }).rows.every(row => row[4]));
  sheet.rows[0][4] = false;
  const propose = part => project.proposeControl('Model', { sheetRevision, preserveTargets, part });
  assert.equal(propose(resize).status, 'declined');
  assert.equal(propose(paint).status, 'proposed');
  assert.equal(propose(['button', 'color', 'red']).status, 'declined');
  assert.equal(propose(null).status, 'declined');
  // Unscoped requests continue to support separate, host-supplied locks.
  assert.equal(project.proposeControl('Model', { sheetRevision: normal.sheetRevision, part: resize }).status, 'proposed');
  assert.equal(project.proposeControl('Model', {
    sheetRevision: normal.sheetRevision, preserveTargets, part: resize,
  }).status, 'declined');
});

test('a checked edit changes the delivered GLB and preserves a separately rebuilt export', t => {
  const { project, root } = setup(t);
  const { sheetRevision, preserveTargets } = project.partSheet('Model', { preserveTargets: ['Spare'] });
  const draft = project.previewControl('Model', { sheetRevision, preserveTargets, part: paint },
    { compare: true, views: ['front'], size: '80x80' });
  assert.equal(draft.status, 'proposed');
  assert.ok(draft.comparison.changedPixels[0] > 0);
  assert.deepEqual(draft.affectedTargets, ['Model']);
  assert.equal(readFileSync(join(root, 'main.rg'), 'utf8'), source);
  const edited = setup(t, source.slice(0, draft.offset) + draft.after + source.slice(draft.offset + draft.before.length));
  function build({ project, root }, name) {
    const result = project.build(name);
    assert.equal(result.cached, false);
    const manifest = JSON.parse(readFileSync(join(root, result.manifest)));
    const hashes = {};
    for (const [file, { sha256 }] of Object.entries(manifest.outputs)) {
      hashes[file] = createHash('sha256').update(readFileSync(join(root, 'build', file))).digest('hex');
      assert.equal(hashes[file], sha256);
    }
    assert.equal(Object.keys(hashes).length, 4);
    return hashes;
  }
  assert.notEqual(build({ project, root }, 'Model')['model.glb'], build(edited, 'Model')['model.glb']);
  assert.deepEqual(build({ project, root }, 'Spare'), build(edited, 'Spare'));
});

test('bind the lock set to the review and reject mismatched or stale requests before inspection', t => {
  const { project, root } = setup(t);
  const names = ['Spare', 'Film'];
  const sheet = project.partSheet('Model', { preserveTargets: names });
  const { sheetRevision } = sheet;
  names.reverse();
  assert.deepEqual(sheet.preserveTargets, ['Spare', 'Film']);
  assert.equal(project.partSheet('Model', { preserveTargets: names }).sheetRevision, sheetRevision);
  assert.equal(project.proposeControl('Model', { sheetRevision, preserveTargets: names, part: paint }).status, 'proposed');
  for (const options of [{}, { preserveTargets: [] }, { preserveTargets: ['Spare'] }, { preserveTargets: ['Model'] }]) {
    assert.throws(() => project.previewControl('Model', { sheetRevision, ...options, part: paint }), { code: 'RG411' });
  }
  assert.throws(() => project.proposeControl('Model', { sheetRevision, selection: null, preserveTargets: names }), { code: 'RG411' });
  assert.throws(() => project.proposeControl('Spare', { sheetRevision, part: null, preserveTargets: names }), { code: 'RG411' });
  writeFileSync(join(root, 'main.rg'), '// Changed\n' + source);
  assert.throws(() => openProject(root).proposeControl('Model', { sheetRevision, preserveTargets: names, part: paint }), { code: 'RG411' });
});

test('empty locks are explicit and a protected sheet accepts at most 32 distinct names', t => {
  const names = Array.from({ length: 33 }, (_, i) => 'Copy' + i);
  const extra = names.map(name => 'const ' + name + ' = Spare\nexport ' + name + ' to "' + name + '.glb"').join('\n');
  const { project } = setup(t, source + extra + '\n');
  const scoped = preserveTargets => project.partSheet('Model', { preserveTargets });
  assert.throws(() => scoped(names), { code: 'RG429' });
  assert.equal(scoped(names.slice(0, 32)).rows[0][4], true);
  const { sheetRevision, rows } = scoped([]);
  assert.ok(rows.every(row => row[4] === false));
  assert.throws(() => project.proposeControl('Model', { sheetRevision, part: resize }), { code: 'RG411' });
  assert.equal(project.proposeControl('Model', { sheetRevision, preserveTargets: [], part: resize }).status, 'proposed');
});

test('reject unknown or malformed lock lists without invoking accessors', t => {
  const { project } = setup(t);
  const get = () => assert.fail('unexpected access');
  const dangerous = Object.defineProperty(['Film'], '0', { get });
  for (const preserveTargets of ['Film', null, [12], ['Film', 'Film'], ['film'], Array(2), dangerous, new Proxy([], { get })]) {
    assert.throws(() => project.partSheet('Model', { preserveTargets }), { code: 'RG429' });
  }
  assert.throws(() => project.partSheet('Model', Object.defineProperty({}, 'preserveTargets', { get })), { code: 'RG429' });
});

test('spatial set previews keep locked matches in the count and decline the entire edit', t => {
  const bundle = JSON.parse(readFileSync(new URL('../docs/release/agent-proof/space/bundle.json', import.meta.url)));
  const { project } = setup(t, bundle.models.find(m => m.target === 'FieldStereo').source);
  const target = 'FieldStereo';
  const { rows, sheetRevision, preserveTargets } = project.partSheet(target, { spatial: true, preserveTargets: ['Orrin'] });
  assert.equal(rows.filter(row => row[4]).length, 3);
  const request = { sheetRevision, shape: 'box', paint: '#19344c', count: 2, change: ['color', '#8743c5'] };
  assert.equal(project.previewPartSet(target, { ...request, preserveTargets }).status, 'declined');
  assert.throws(() => project.previewPartSet(target, request), { code: 'RG411' });
});

test('repeat --preserve on parts or spatial sheets and reuse the same lock set in CLI proposals', t => {
  const { root, project } = setup(t);
  function cli(args, status = 0) {
    const file = join(import.meta.dirname, '../bin/riffglass.mjs');
    const out = spawnSync(process.execPath, [file, ...args, '--json'], { cwd: root, encoding: 'utf8' });
    assert.equal(out.status, status, out.stderr || out.stdout);
    if (!status) return JSON.parse(out.stdout);
  }
  for (const kind of ['parts', 'spatial']) {
    const sheet = cli(['check', 'Model', '--sheet', kind, '--preserve', 'Film', '--preserve', 'Spare']);
    const { sheetRevision, preserveTargets } = sheet;
    assert.deepEqual(preserveTargets, ['Film', 'Spare']);
    assert.deepEqual(sheet, project.partSheet('Model', { spatial: kind === 'spatial', preserveTargets }));
    writeFileSync(join(root, 'choice.json'), JSON.stringify({ sheetRevision, preserveTargets, part: kind === 'parts' ? paint : resize }));
    assert.equal(cli(['propose', 'Model', '--input', 'choice.json']).status, kind === 'parts' ? 'proposed' : 'declined');
  }
  cli(['check', 'Model', '--sheet', 'parts', '--preserve', 'Unknown'], 1);
  cli(['check', 'Model', '--sheet', 'controls', '--preserve', 'Film'], 2);
  cli(['build', 'Model', '--preserve', 'Film'], 2);
});
