import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { migrateProject, migrateSource, sourceRules, unifiedDiff } from '../src/migrate.mjs';
import { language, loadProject, version } from '../src/project.mjs';

const repository = fileURLToPath(new URL('..', import.meta.url));
const cli = join(repository, 'bin', 'riffglass.mjs');

function project(t, files) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'riffglass-migrate-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(root, name), text);
  return root;
}
const read = (root, name) => readFileSync(join(root, name), 'utf8');
const json = data => JSON.stringify(data, null, 2) + '\n';
// A 0.1.0 project as shipped before the manifest recorded its language, locked by an earlier toolchain.
const earlier = {
  'riffglass.json': json({ format: 1, name: 'Earlier', entry: 'main.rg' }),
  'riffglass.lock.json': json({ format: 1, toolchain: '0.0.9', dependencies: [] }),
  'main.rg': 'use "parts.rg"\nasset Crate(size: Length = 1m) -> Mesh {\n    return cube(size, size, size).paint("#6948aa")\n}\nconst Box = Crate()\nexport Box to "assets/crate.glb"\n',
  'parts.rg': '// cube( in a comment stays\npub fn lid(cube: Length) -> Mesh {\n    let label = "cube(1m)"\n    return cube(cube, 0.1m, cube)\n}\n',
};
const rename = [{ id: 'cube-to-box', rename: 'cube', to: 'box', since: '0.1' }];

test('ships current templates and no source rule for the first language version', () => {
  assert.deepEqual(sourceRules, []);
  for (const name of ['rover-rally', 'stage']) {
    const result = migrateProject(join(repository, 'templates', name), { dryRun: true });
    assert.deepEqual([result.compatible, result.findings, result.changes], [true, [], []]);
  }
});

test('previews a migration as a diff with source locations and writes nothing', t => {
  const root = project(t, earlier);
  const before = Object.fromEntries(Object.keys(earlier).map(name => [name, read(root, name)]));
  const result = migrateProject(root, { dryRun: true, rules: rename });
  assert.equal(result.compatible, false);
  assert.deepEqual(result.findings.map(({ file, line, column, rule }) => [file, line, column, rule]), [
    ['riffglass.json', 1, 1, 'manifest-language'],
    ['riffglass.lock.json', 3, 1, 'lock-toolchain'],
    ['main.rg', 3, 12, 'cube-to-box'],
    ['parts.rg', 4, 12, 'cube-to-box'],
  ]);
  assert.deepEqual(result.changes.map(change => change.file), ['riffglass.json', 'riffglass.lock.json', 'main.rg', 'parts.rg']);
  assert.equal(result.changes[2].diff, [
    '--- a/main.rg', '+++ b/main.rg', '@@ -1,6 +1,6 @@', ' use "parts.rg"', ' asset Crate(size: Length = 1m) -> Mesh {',
    '-    return cube(size, size, size).paint("#6948aa")', '+    return box(size, size, size).paint("#6948aa")', ' }',
    ' const Box = Crate()', ' export Box to "assets/crate.glb"', '',
  ].join('\n'));
  for (const name of Object.keys(earlier)) assert.equal(read(root, name), before[name]);
  assert.throws(() => loadProject(root), { code: 'RG403' });
});

test('applies exactly the previewed changes, after which the project compiles and is current', t => {
  const root = project(t, earlier);
  const preview = migrateProject(root, { dryRun: true, rules: rename });
  const applied = migrateProject(root, { rules: rename });
  assert.deepEqual(applied.changes, preview.changes);
  assert.deepEqual(JSON.parse(read(root, 'riffglass.json')), { format: 1, language, name: 'Earlier', entry: 'main.rg' });
  assert.equal(JSON.parse(read(root, 'riffglass.lock.json')).toolchain, version);
  // Only calls are renamed: the parameter, the arguments, the text and the comment keep the old word.
  assert.equal(read(root, 'parts.rg'),
    '// cube( in a comment stays\npub fn lid(cube: Length) -> Mesh {\n    let label = "cube(1m)"\n    return box(cube, 0.1m, cube)\n}\n');
  assert.ok(loadProject(root));
  const again = migrateProject(root, { dryRun: true, rules: rename });
  assert.deepEqual([again.compatible, again.changes], [true, []]);
});

test('leaves methods, fields and declarations that share a renamed word', () => {
  const source = 'fn cube(a: Int) -> Int { return a }\nconst A = thing.cube(1)\nconst B = thing.cube\nconst C = cube (2)\n';
  const { text, findings } = migrateSource('main.rg', source, rename);
  assert.equal(text, 'fn cube(a: Int) -> Int { return a }\nconst A = thing.cube(1)\nconst B = thing.cube\nconst C = box (2)\n');
  assert.deepEqual(findings.map(finding => [finding.line, finding.column]), [[4, 11]]);
});

test('refuses a project from a later language and reports where it says so', t => {
  const root = project(t, { ...earlier, 'riffglass.json': json({ format: 1, language: '0.2', name: 'Later', entry: 'main.rg' }) });
  assert.throws(() => migrateProject(root, { dryRun: true }), error => error.code === 'RG403' && error.location.file === 'riffglass.json' && error.location.line === 3);
  assert.throws(() => loadProject(root), { code: 'RG403', message: /language "0.2"/ });
});

test('reports through the CLI: exit 1 while a dry run finds changes, 0 once current', t => {
  const root = project(t, earlier);
  cpSync(join(repository, 'templates', 'rover-rally', 'main.rg'), join(root, 'main.rg'));
  cpSync(join(repository, 'templates', 'rover-rally', 'kit.rg'), join(root, 'kit.rg'));
  const run = (...args) => spawnSync(process.execPath, [cli, ...args, '--project', root], { encoding: 'utf8' });
  const preview = run('migrate', '--dry-run', '--json');
  assert.equal(preview.status, 1);
  assert.deepEqual(JSON.parse(preview.stdout).findings.map(finding => finding.rule), ['manifest-language', 'lock-toolchain']);
  assert.match(run('migrate', '--dry-run').stdout, /riffglass\.lock\.json:3:1 .*\n[^]*-  "toolchain": "0\.0\.9",\n\+  "toolchain": "0\.1\.0",/);
  assert.equal(run('migrate').status, 0);
  assert.equal(run('migrate', '--dry-run').status, 0);
  assert.equal(run('check').status, 0);
});

test('writes a unified diff with separate hunks for distant edits', () => {
  const before = Array.from({ length: 30 }, (_, index) => `line ${index + 1}`);
  const after = before.map((line, index) => index === 1 ? 'second' : index === 27 ? 'late' : line);
  const diff = unifiedDiff('a.rg', before.join('\n'), after.join('\n'));
  assert.deepEqual(diff.split('\n').filter(line => line.startsWith('@@')), ['@@ -1,5 +1,5 @@', '@@ -25,6 +25,6 @@']);
  assert.ok(diff.includes('-line 2\n+second\n') && diff.includes('-line 28\n+late\n'));
});
