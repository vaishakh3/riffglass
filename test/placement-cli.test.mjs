import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { hash } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

const cli = join(import.meta.dirname, '../bin/riffglass.mjs');
const train = readFileSync(new URL('../docs/release/agent-proof/spatial/assets/recheck-t4a.rg', import.meta.url), 'utf8');
const check = ['check', 'Model', '--sheet', 'placements'];
const inspect = ['inspect', 'Model', '--input', 'request.json', '--size', '96x96', '--views', 'front,back', '--part', 'lamp'];

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-placement-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  writeFileSync(join(root, 'main.rg'), train);
  const run = args => spawnSync(process.execPath, [cli, ...args, '--project', root], { encoding: 'utf8' });
  function ok(args) {
    const result = run(args);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, '');
    return result.stdout;
  }
  function fail(args, code) {
    const result = run([...args, '--json']);
    assert.equal(result.status, code === 'RG000' ? 2 : 1, result.stderr);
    assert.equal(result.stdout, '');
    assert.equal(JSON.parse(result.stderr).code, code, result.stderr);
  }
  const data = args => JSON.parse(ok([...args, '--json']));
  const sheet = data(check);
  const request = fields => writeFileSync(join(root, 'request.json'), JSON.stringify({
    sheetRevision: sheet.sheetRevision, child: 'lamp', support: 'engine', side: 'front', ...fields,
  }));
  return { root, sheet, request, ok, fail, data };
}

test('a placement sheet drives an unsaved move with paired pictures and a contact audit', t => {
  const { root, sheet, request, ok, data } = setup(t);
  assert.equal(sheet.target, 'Model');
  assert.deepEqual(sheet.parts.find(p => p.key === 'lamp'), { key: 'lamp', support: 'wagon', side: 'back' });
  request();
  const move = data([...inspect, '--compare']);
  assert.equal(move.status, 'proposed');
  assert.equal(move.sheetRevision, sheet.sheetRevision);
  assert.deepEqual(move.previous, { support: 'wagon', side: 'back' });
  assert.deepEqual(move.affectedTargets, ['Model', 'Film']);
  assert.equal(move.expectedSha256, hash(train));
  assert.deepEqual(move.edits.map(e => e.after), ['part_engine', '"front"']);
  assert.equal(move.audit.eligible, true);
  assert.equal(move.audit.contact.kind, 'touch');
  assert.deepEqual(move.audit.moved.map(p => p.key), ['lamp']);
  const { inspection, comparison: { saved, changedPixels } } = move;
  assert.equal(inspection.output, 'build/_inspection/Model.draft.png');
  assert.equal(saved.output, 'build/_inspection/Model.draft.saved.png');
  assert.equal(inspection.fingerprint, move.previewFingerprint);
  assert.equal(saved.fingerprint, move.fingerprint);
  assert.equal(changedPixels.length, 2);
  assert.ok(changedPixels.some(n => n > 0));
  for (const report of [inspection, saved]) {
    assert.equal(report.part, 'lamp');
    assert.equal(hash(readFileSync(join(root, report.output))), report.sha256);
  }
  const text = ok([...inspect, '--out', 'build/_inspection/lamp.png']);
  assert.match(text, /Draft · lamp → engine \(front\) · affects Model, Film/);
  assert.doesNotMatch(text, /undefined/);
  assert.deepEqual(readdirSync(join(root, 'build', '_inspection')).sort(), ['Model.draft.png', 'Model.draft.saved.png', 'lamp.png']);
  assert.equal(readFileSync(join(root, 'main.rg'), 'utf8'), train);
});

test('declined moves and invalid placement requests leave the project without output', t => {
  const { root, request, data, fail } = setup(t);
  request({ child: 'wagon', side: 'above' });
  const declined = data([...inspect, '--compare']);
  assert.equal(declined.status, 'declined');
  assert.equal(declined.audit.eligible, false);
  assert.ok(declined.audit.changed.includes('engine'));
  assert.deepEqual(declined.audit.risk.parts, ['wagon', 'stack']);
  assert.ok(!Object.hasOwn(declined, 'inspection'));
  request({ preserveTargets: ['Film'] });
  assert.equal(data(inspect).status, 'declined');
  request({ selection: null });
  fail(inspect, 'RG429');
  request({ sheetRevision: '0'.repeat(64) });
  fail(inspect, 'RG411');
  request();
  fail(['propose', 'Model', '--input', 'request.json'], 'RG429');
  fail([...check, '--sheet', 'parts'], 'RG000');
  assert.ok(!existsSync(join(root, 'build')));
  assert.equal(readFileSync(join(root, 'main.rg'), 'utf8'), train);
});

test('the CLI audits a move in words and refuses incomplete relationships without saving a picture', t => {
  const { root, sheet: { sheetRevision }, data, fail } = setup(t);
  const move = text => writeFileSync(join(root, 'request.json'), JSON.stringify({ sheetRevision, move: text }));
  move('put the lamp on the engine');
  assert.equal(data(inspect).status, 'declined');
  assert.equal(existsSync(join(root, 'build')), false);
  move('Put the lamp on the front of the engine.');
  fail(['propose', 'Model', '--input', 'request.json'], 'RG429');
  const result = data(inspect);
  assert.equal(result.status, 'proposed');
  assert.equal(result.child, 'lamp');
  assert.equal(result.support, 'engine');
  assert.equal(result.side, 'front');
  assert.ok(result.audit.eligible);
  assert.equal(readFileSync(join(root, 'main.rg'), 'utf8'), train);
});

test('inspect reports a changed overall height before a creator accepts a fitted move', t => {
  const { request, ok, data, root } = setup(t);
  request({ side: 'below', keepPartSizes: true });
  const result = data(inspect);
  assert.equal(result.edits.length, 3);
  assert.equal(result.fit.axis, 'height');
  assert.ok(Math.abs(result.fit.after - 16 / 15) < 1e-12);
  assert.match(ok(inspect), /Fitted height · 0\.8m → 1\.066\d+m · part sizes fixed/);
  assert.equal(readFileSync(join(root, 'main.rg'), 'utf8'), train);
});
