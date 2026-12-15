import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { composeModel, repaintModel } from 'riffglass';

const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
const plan = {
  height: 0.3, background: '#15203a', duration: 3,
  parts: [
    { id: 'case', shape: 'box', size: [0.3, 0.15, 0.2], color: '#388477', at: [0, 0, 0] },
    { id: 'lid', shape: 'box', size: [0.3, 0.025, 0.2], color: '#388477', place: { part: 'case', side: 'above' } },
    { id: 'bead', shape: 'sphere', size: [0.02], color: '#f38a1d', place: { part: 'case', side: 'front' } },
  ],
};
const request = 'Repaint only the lid #ee4466.';
const json = JSON.stringify(plan);

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-repaint-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const project = join(root, 'local');
  mkdirSync(project);
  writeFileSync(join(project, 'parts.json'), json);
  writeFileSync(join(project, 'edit.txt'), request);
  const run = (args, input) => spawnSync(process.execPath, [cli, ...args, '--project', project], {
    cwd: root, encoding: 'utf8', input,
  });
  return { root, project, run };
}
function success(result) {
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  return result.stdout;
}
function fail(result, code) {
  assert.equal(result.stdout, '');
  assert.equal(result.status, code === 'RG000' ? 2 : 1, result.stderr);
  assert.equal(JSON.parse(result.stderr).code, code);
}

test('repaint plan output pipes into compose, while JSON includes the SDK color change', t => {
  const { root, project, run } = setup(t);
  const expected = structuredClone(plan);
  expected.parts[1].color = '#ee4466';
  const updated = repaintModel(plan, request);
  assert.deepEqual(updated, { plan: expected, id: 'lid', before: '#388477', after: '#ee4466' });
  assert.equal(JSON.stringify(plan), json);
  const plain = success(run(['repaint', 'parts.json', '--input', 'edit.txt']));
  assert.deepEqual(JSON.parse(plain), expected);
  assert.equal(success(run(['compose', '-'], plain)), composeModel(expected));
  const fromPlan = run(['repaint', '-', '--input', 'edit.txt', '--json'], json.padEnd(32768));
  assert.deepEqual(JSON.parse(success(fromPlan)), updated);
  const fromEdit = run(['repaint', 'parts.json', '--input=-', '--json'], request.padEnd(8192));
  assert.deepEqual(JSON.parse(success(fromEdit)), updated);
  assert.equal(readFileSync(join(project, 'parts.json'), 'utf8'), json);
  assert.equal(readFileSync(join(project, 'edit.txt'), 'utf8'), request);
  assert.deepEqual(readdirSync(project).sort(), ['edit.txt', 'parts.json']);
  assert.deepEqual(readdirSync(root), ['local']);
});

test('repaint requires one request, rejects double stdin and preserves plan and request diagnostics', t => {
  const { run } = setup(t);
  const check = (args, input, code) => fail(run(['repaint', ...args, '--json'], input), code);
  check(['parts.json'], '', 'RG000');
  check(['-', '--input', '-'], '', 'RG000');
  check(['parts.json', '--input', 'edit.txt', '--input', '-'], request, 'RG000');
  check(['parts.json', '--input', 'edit.txt', '--out', 'saved.json'], '', 'RG000');
  check(['-', '--input', 'edit.txt'], '{', 'RG403');
  check(['-', '--input', 'edit.txt'], '{"parts":[]}', 'RG446');
  check(['parts.json', '--input', '-'], 'Repaint only the missingpart #4477dd.', 'RG448');
  check(['-', '--input', 'edit.txt'], Buffer.from([0xff]), 'RG403');
  check(['parts.json', '--input', '-'], Buffer.from([0xff]), 'RG448');
  check(['-', '--input', 'edit.txt'], json.padEnd(32769), 'RG446');
  check(['parts.json', '--input', '-'], request.padEnd(8191) + '\u00a0', 'RG448'); // 8192 characters, 8193 UTF-8 bytes.
});

test('repaint enforces local paths, file extensions, byte limits and read-only behavior', t => {
  const { root, project, run } = setup(t);
  const check = (plan, input, code) => fail(run(['repaint', plan, '--input', input, '--json']), code);
  const files = {
    'big.json': json.padEnd(32769),
    'big.txt': request.padEnd(8193),
    'bad.txt': Buffer.from([0x80]),
  };
  for (const [name, bytes] of Object.entries(files)) writeFileSync(join(project, name), bytes);
  check('big.json', 'edit.txt', 'RG401');
  check('parts.json', 'big.txt', 'RG401');
  check('parts.json', 'bad.txt', 'RG448');
  check('edit.txt', 'edit.txt', 'RG446');
  check('parts.json', 'parts.json', 'RG448');
  check('parts.json', '../edit.txt', 'RG401');
  check('../parts.json', 'edit.txt', 'RG401');
  check('parts.json', 'absent.txt', 'RG402');
  const expected = ['parts.json', 'edit.txt', ...Object.keys(files)];
  if (process.platform !== 'win32') {
    for (const name of ['other.txt', 'other.json']) {
      writeFileSync(join(root, name), name.endsWith('.txt') ? request : json);
      symlinkSync(join(root, name), join(project, name));
      expected.push(name);
    }
    check('other.json', 'edit.txt', 'RG401');
    check('parts.json', 'other.txt', 'RG401');
  }
  assert.deepEqual(readdirSync(project).sort(), expected.sort());
});
