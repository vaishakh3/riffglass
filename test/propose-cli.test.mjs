import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { openProject } from 'riffglass';

const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
const target = 'CreekCrossing';
const request = 'Set deck finish to #233748';

function run(cwd, args, input = '') {
  return spawnSync(process.execPath, [cli, ...args], { cwd, input, encoding: 'utf8' });
}
function ok(result) {
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  return result.stdout;
}

function setup(t) {
  const directory = mkdtempSync(join(tmpdir(), 'riffglass-propose-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  ok(run(directory, ['init', 'bridges', '--template', 'asset']));
  const root = join(directory, 'bridges');
  writeFileSync(join(root, 'direction.txt'), request + '\n');
  const source = readFileSync(join(root, 'main.rg'), 'utf8');
  const propose = (args, input) => run(directory, ['propose', ...args, '--project', 'bridges'], input);
  return { directory, root, source, propose };
}

test('propose reads a project-relative request or stdin and prints the exact SDK result without applying it', t => {
  const { directory, root, source, propose } = setup(t);
  assert.match(ok(run(root, ['--help'])), /propose <target>.*--input/);
  const snapshots = () => readdirSync(root).sort().map(file => [file, readFileSync(join(root, file))]);
  const before = snapshots();
  const expected = openProject(root).proposeControl(target, request);
  assert.equal(expected.status, 'proposed');
  assert.equal(expected.name, 'deckFinish');
  assert.equal(expected.value, '#233748');
  assert.equal(expected.path, 'main.rg');
  assert.equal(source.slice(expected.offset, expected.offset + expected.before.length), expected.before);
  assert.deepEqual(expected.affectedTargets.toSorted(), ['CanalCrossing', 'CreekCrossing']);
  const file = ok(propose([target, '--input', 'direction.txt']));
  const pipe = ok(run(root, ['propose', target, '--input=-', '--json'], request));
  assert.deepEqual(JSON.parse(file), expected);
  assert.equal(pipe, JSON.stringify(expected) + '\n');
  for (const text of ['Set airport lights to #233748', 'Set creek span to 7deg', 'process.exit(73)']) {
    const result = JSON.parse(ok(propose([target, '--input', '-', '--json'], text)));
    assert.equal(result.status, 'declined');
    assert.ok(result.reason.length > 0);
    assert.ok(Array.isArray(result.candidates));
    assert.deepEqual(result, openProject(root).proposeControl(target, text));
  }
  assert.deepEqual(snapshots(), before);
  assert.deepEqual(readdirSync(directory), ['bridges']);
});

test('propose requires exactly one bounded UTF-8 request and rejects unsafe paths and write options', t => {
  const { directory, root, source, propose } = setup(t);
  function fail(args, code, input) {
    const result = propose([...args, '--json'], input);
    assert.equal(result.stdout, '');
    assert.equal(result.status, code === 'RG000' ? 2 : 1, result.stderr);
    assert.equal(JSON.parse(result.stderr).code, code, result.stderr);
  }
  const from = [target, '--input', 'direction.txt'];
  fail(['--input', 'direction.txt'], 'RG000');
  fail([target], 'RG000');
  fail([target, '--input'], 'RG000');
  fail([...from, '--input', '-'], 'RG000', request);
  fail([...from, '--out', 'proposal.json'], 'RG000');
  fail([...from, '--allow-write'], 'RG000');
  fail([...from, '--dry-run'], 'RG000');
  fail(['Unknown', '--input', 'direction.txt'], 'RG404');
  for (const text of ['', '   ', 'x'.repeat(513), 'é'.repeat(1025), Buffer.from([0xff])]) {
    fail([target, '--input', '-'], 'RG429', text);
  }
  writeFileSync(join(root, 'empty.txt'), '');
  writeFileSync(join(root, 'broken.txt'), Buffer.from([0x80]));
  writeFileSync(join(root, 'large.txt'), 'x'.repeat(2049));
  const invalid = (path, code) => fail([target, '--input', path], code);
  invalid('large.txt', 'RG401');
  invalid('empty.txt', 'RG429');
  invalid('broken.txt', 'RG429');
  invalid('main.rg', 'RG429');
  invalid('absent.txt', 'RG402');
  invalid('https://example.invalid/request.txt', 'RG401');
  invalid('../direction.txt', 'RG401');
  if (process.platform !== 'win32') {
    writeFileSync(join(directory, 'outside.txt'), request);
    symlinkSync(join(directory, 'outside.txt'), join(root, 'linked.txt'));
    invalid('linked.txt', 'RG401');
  }
  assert.equal(readFileSync(join(root, 'main.rg'), 'utf8'), source);
  assert.ok(!readdirSync(root).includes('proposal.json'));
});

test('inspect --input writes only the draft and requested saved sheet with SDK pixel counts', t => {
  const { root, source } = setup(t);
  const project = openProject(root);
  const options = { size: '128x96', views: ['front', 'quarter'] };
  const { inspection, comparison, ...edit } = project.previewControl(target, request, { ...options, compare: true });
  const args = ['inspect', target, '--views', options.views.join(','), '--size', options.size, '--json'];
  const saved = JSON.parse(ok(run(root, args)));
  assert.equal(saved.output, 'build/_inspection/CreekCrossing.png');
  const output = 'build/_inspection/CreekCrossing.draft.png';
  const draft = JSON.parse(ok(run(root, [...args, '--input', 'direction.txt'])));
  assert.deepEqual(draft, JSON.parse(JSON.stringify({ ...edit, inspection: { ...inspection.report, output } })));
  assert.deepEqual(readdirSync(join(root, 'build', '_inspection')).sort(), ['CreekCrossing.draft.png', 'CreekCrossing.png']);
  const custom = 'build/_inspection/review.png';
  const pair = JSON.parse(ok(run(root, [...args, '--out', custom, '--input=-', '--compare'], request)));
  assert.equal(pair.inspection.output, custom);
  assert.equal(pair.comparison.saved.output, 'build/_inspection/review.saved.png');
  assert.equal(pair.comparison.saved.sha256, saved.sha256);
  assert.deepEqual(pair.comparison.changedPixels, comparison.changedPixels);
  for (const file of [custom, output]) assert.deepEqual(readFileSync(join(root, file)), Buffer.from(inspection.png));
  for (const file of [saved.output, pair.comparison.saved.output]) {
    assert.deepEqual(readFileSync(join(root, file)), Buffer.from(comparison.saved.png));
  }
  assert.equal(readFileSync(join(root, 'main.rg'), 'utf8'), source);
  assert.match(ok(run(root, ['inspect', target, '--input', '-', '--compare', '--views', 'front'], request)),
    /Draft · main.rg#deckFinish · affects CreekCrossing, CanalCrossing[\s\S]+changed pixels/);
});

test('inspect declines keep earlier sheets intact and invalid invocations never write', t => {
  const { root, source } = setup(t);
  const args = ['inspect', target, '--json'];
  for (const [options, code] of [
    [['--compare'], 'RG000'],
    [['--input', '-', '--input', 'direction.txt'], 'RG000'],
    [['--input', 'main.rg'], 'RG429'],
    [['--input', '../direction.txt'], 'RG401'],
    [['--input', '-', '--out', 'build/report.png'], 'RG401'],
    [['--input', '-', '--compare', '--size', '33x33'], 'RG405'],
  ]) {
    const result = run(root, [...args, ...options], request);
    assert.equal(result.status, code === 'RG000' ? 2 : 1, result.stderr);
    assert.equal(JSON.parse(result.stderr).code, code);
  }
  assert.ok(!readdirSync(root).includes('build'));
  const compare = [...args, '--input', '-', '--compare', '--views', 'front'];
  ok(run(root, compare, request));
  const folder = join(root, 'build', '_inspection');
  const files = () => readdirSync(folder).sort().map(path => [path, readFileSync(join(folder, path))]);
  const old = files();
  const text = 'Set deck finish to #233748, leave CanalCrossing unchanged';
  const decline = JSON.parse(ok(run(root, compare, text)));
  assert.equal(decline.status, 'declined');
  assert.deepEqual(decline, openProject(root).proposeControl(target, text));
  assert.deepEqual(files(), old);
  assert.equal(readFileSync(join(root, 'main.rg'), 'utf8'), source);
});
