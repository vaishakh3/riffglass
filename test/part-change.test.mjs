import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { openProject } from 'riffglass';
import { initializeProject } from '../src/templates.mjs';

const synth = readFileSync(new URL('../benchmarks/authoring/literal/synth.rg', import.meta.url), 'utf8');
const dial = ['dial_right', 'radius', '6cm'];
const measurement = ['diameter', '120mm'];
const right = { shape: 'cylinder', paint: '#fff1cb', extreme: 'rightmost' };

function setup(t, text = synth) {
  const root = mkdtempSync(join(tmpdir(), 'rg-change-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  const entry = join(root, 'main.rg');
  writeFileSync(entry, text);
  const project = openProject(root);
  const { sheetRevision } = project.partSheet('Model');
  const ask = (part, requireChange, rest) => ({ sheetRevision, part, requireChange, ...rest });
  const propose = input => project.proposeControl('Model', input);
  return { project, sheetRevision, ask, propose, root, entry };
}

function declined(result) {
  assert.equal(result.status, 'declined');
  assert.deepEqual(result.candidates, []);
  assert.ok(!Object.hasOwn(result, 'revision'));
  assert.doesNotMatch(result.reason, /main\.rg|dial_right|0\.06|120mm/);
}

test('submit a known part tuple directly, or check an independently chosen measurement on a proposed key', t => {
  const { sheetRevision, ask, propose } = setup(t);
  const direct = propose({ sheetRevision, part: dial });
  assert.equal(direct.value, 0.06);
  for (const rule of [measurement, ['diameter'], ['radius'], ['radius', 'by', '-30mm'], ['diameter', 'by', '-6cm']]) {
    assert.deepEqual(propose(ask(dial, rule)), direct);
  }
  assert.deepEqual(propose(ask(['dial_right', 'diameter', 'by', '-60mm'], ['radius', '0.06m'])), direct);
  const other = ['dial_left', 'diameter', '120mm'];
  assert.equal(propose(ask(other, measurement)).status, 'proposed');
  declined(propose(ask(other, measurement, { requirePart: right })));
  assert.deepEqual(propose(ask(dial, measurement, { requirePart: right })), direct);
  declined(propose(ask(dial, measurement, { preserveTargets: ['Film'] })));
  declined(propose(ask(null, measurement)));
});

test('a field alone allows other values, while an exact measurement uses the saved binding and all significant digits', t => {
  const { ask, propose } = setup(t);
  const move = ['dial_right', 'z', 'by', '-9cm'];
  assert.equal(propose(ask(move, ['z', '50mm'])).value, 0.05);
  assert.equal(propose(ask(move, ['z'])).value, 0.05);
  assert.equal(propose(ask(['dial_right', 'z', '8cm'], ['z'])).value, 0.08);
  for (const rule of [['radius', '5cm'], ['z', '0.0500000001m'], ['z', '0.050000000000000001m'],
    ['z', 'by', '9cm'], ['z', 'by', '+9cm'], ['z', '50'], ['z', '5in'], ['z', '']]) {
    declined(propose(ask(move, rule)));
  }
  for (const part of [['dial_right', 'z', '6cm'], ['dial_right', 'radius', '12cm'], ['dial_right', 'radius', '600'],
    ['no_such_part', 'radius', '6cm'], ['chassis', 'radius', '6cm'], ['dial_right', 'radius', 'by', '3cm']]) {
    declined(propose(ask(part, measurement)));
  }
  declined(propose(ask(['dial_right', 'radius', '1m'], ['radius', '1m'])));
  declined(propose(ask(['dial_right', 'radius', '9cm'], ['radius'])));
});

test('a relative amount follows the saved value on the selected part, and needs an editable binding', t => {
  const adjusted = synth.replace('const f: Length = control(0.09m', 'const f: Length = control(0.10m');
  const { ask, propose } = setup(t, adjusted);
  const rule = ['diameter', 'by', '-6cm'];
  assert.equal(propose(ask(dial, rule)).value, 0.06);
  const other = ['dial_left', 'radius', '7cm'];
  assert.equal(propose(ask(other, rule)).value, 0.07);
  declined(propose(ask(['dial_left', 'radius', '6cm'], rule)));
  const rotated = setup(t, adjusted.replace('.namedPart("chassis")', '.namedPart("chassis").rotate(0deg, 30deg, 0deg)'));
  declined(rotated.propose(rotated.ask(dial, rule)));
});

test('the new paint is independent of the saved swatch and the original proposal spelling survives', t => {
  const { ask, propose } = setup(t);
  const part = ['dial_right', 'color', '#aa23Bc'];
  assert.equal(propose(ask(part, ['color', '#AA23BC'], { requirePart: right })).value, '#aa23Bc');
  declined(propose(ask(part, ['color', '#fff1cb'])));
  declined(propose(ask(part, ['color', '#aa23Bc'], { requirePart: { paint: '#aa23Bc' } })));
  declined(propose(ask(['dial_right', 'color', 'red'], ['color', 'red'])));
  declined(propose(ask(['dial_right', 'color', '#fff1cb'], ['color'])));
});

test('malformed requirements cannot introduce getters, extra keys, unknown fields or mixed selections', t => {
  const { ask, propose, project } = setup(t);
  const fail = () => assert.fail('untrusted access');
  const bad = input => assert.throws(() => propose(input), { code: 'RG429' });
  for (const rule of [
    undefined, null, {}, 'width', [], ['width', 0.2], ['paint'], ['extent'], ['x', 'to', '5cm'],
    ['x', 'by', '+5cm', 'extra'], ['color', 'by', '+5cm'], Array(1), Object.assign(['x'], { extra: true }),
    Object.defineProperty(['width'], '0', { get: fail }), new Proxy(['x'], { get: fail, ownKeys: fail }),
  ]) bad(ask(dial, rule));
  bad(ask(null, []));
  bad(Object.defineProperty(ask(dial, measurement), 'requireChange', { get: fail }));
  bad({ sheetRevision: project.controlSheet('Model').sheetRevision, selection: null, requireChange: measurement });
});

test('SDK and CLI reject a mismatch before inspection, and stale changes still require a new sheet', t => {
  const { project, ask, propose, root, entry } = setup(t);
  const input = ask(dial, ['radius', '7cm']);
  const expected = propose(input);
  declined(expected);
  assert.deepEqual(project.previewControl('Model', input), expected);
  writeFileSync(join(root, 'measurement.json'), JSON.stringify(input));
  const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
  for (const cmd of ['propose', 'inspect']) {
    const output = execFileSync(process.execPath, [cli, cmd, 'Model', '--input', 'measurement.json', '--json'], { cwd: root });
    assert.deepEqual(JSON.parse(output), expected);
  }
  assert.equal(existsSync(join(root, 'build')), false);
  assert.equal(readFileSync(entry, 'utf8'), synth);
  writeFileSync(entry, synth.replace('0.09m', '0.10m'));
  assert.throws(() => openProject(root).proposeControl('Model', input), { code: 'RG411' });
  assert.throws(() => project.previewControl('Model', ask(dial, measurement), { size: '160x96', views: ['front'] }), { code: 'RG411' });
});
