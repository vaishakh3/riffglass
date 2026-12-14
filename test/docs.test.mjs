import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// Every Riffglass example in the documentation is compiled. A complete example compiles on its own.
// An excerpt names the complete, compiled source that contains each of its lines.
const repository = fileURLToPath(new URL('..', import.meta.url));
const toolchain = JSON.parse(readFileSync(join(repository, 'package.json'), 'utf8')).version;
const cli = join(repository, 'bin', 'riffglass.mjs');
const pages = [...readdirSync(join(repository, 'docs')).filter(name => name.endsWith('.md')).map(name => join('docs', name)),
  join('docs', 'release', 'evidence.md'), 'README.md'];
const sourceStart = /^(?:pub |use |const |let |var |input |video |game |record |enum |event |fn |asset |sound |system |rule |on |export )/;

function examples() {
  const found = [];
  for (const page of pages) {
    const lines = readFileSync(join(repository, page), 'utf8').split(/\r?\n/);
    for (let index = 0; index < lines.length; index++) {
      const fence = /^```(\S*)\s*(.*)$/.exec(lines[index]);
      if (!fence) continue;
      const line = index + 1;
      const body = [];
      for (index++; index < lines.length && !lines[index].startsWith('```'); index++) body.push(lines[index]);
      found.push({ page, line, language: fence[1], excerpt: /^excerpt=(\S+)$/.exec(fence[2])?.[1], option: fence[2], body });
    }
  }
  return found;
}

function run(root, ...args) {
  const result = spawnSync(process.execPath, [cli, ...args, '--json', '--project', root], { encoding: 'utf8' });
  assert.equal(result.status, 0, `${args.join(' ')} failed in ${root}: ${result.stdout}${result.stderr}`);
}

function workspace(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-docs-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function standalone(t, source) {
  const root = workspace(t);
  writeFileSync(join(root, 'riffglass.json'), JSON.stringify({ format: 1, name: 'Documentation example', entry: 'main.rg' }));
  writeFileSync(join(root, 'riffglass.lock.json'), JSON.stringify({ format: 1, toolchain, dependencies: [] }));
  writeFileSync(join(root, 'main.rg'), source);
  return root;
}

const all = examples();
const riffglass = all.filter(example => example.language === 'riffglass');
const at = example => `${example.page}:${example.line}`;
const normal = line => line.trim().replace(/\s+/g, ' ');

test('marks every documentation source example as Riffglass', () => {
  for (const example of all) {
    if (example.language === 'riffglass') {
      assert.ok(!example.option || example.excerpt, `${at(example)} has an unknown option ${example.option}.`);
    } else if (example.language === 'text' || example.language === '') {
      assert.ok(!sourceStart.test(example.body.find(line => line.trim()) ?? ''), `${at(example)} is source and must be a riffglass block.`);
    }
  }
  assert.ok(riffglass.length >= 17);
});

test('compiles every complete documentation example', t => {
  const complete = riffglass.filter(example => !example.excerpt);
  assert.ok(complete.length >= 5);
  for (const example of complete) {
    const result = spawnSync(process.execPath, [cli, 'check', '--json', '--project', standalone(t, example.body.join('\n') + '\n')], { encoding: 'utf8' });
    assert.equal(result.status, 0, `${at(example)} does not compile: ${result.stdout}${result.stderr}`);
  }
});

test('finds every documentation excerpt in a complete source that compiles', t => {
  const excerpts = riffglass.filter(example => example.excerpt);
  const sources = new Map();
  for (const example of excerpts) {
    const path = resolve(repository, dirname(example.page), example.excerpt);
    assert.ok(path.startsWith(repository), `${at(example)} names a source outside the repository.`);
    if (!sources.has(path)) sources.set(path, new Set(readFileSync(path, 'utf8').split(/\r?\n/).map(normal)));
    for (const line of example.body.map(normal)) {
      if (line && !line.startsWith('//')) assert.ok(sources.get(path).has(line), `${at(example)}: “${line}” is not in ${example.excerpt}.`);
    }
  }
  for (const path of sources.keys()) {
    const folder = dirname(path);
    if (folder === join(repository, 'docs', 'examples')) {
      run(standalone(t, readFileSync(path, 'utf8')), 'check');
    } else if (folder.endsWith('panel-kit') || folder.endsWith('panel-consumer')) {
      // Checked together below, following the package guide's own steps.
    } else {
      const root = workspace(t);
      cpSync(folder, root, { recursive: true });
      run(root, 'check');
    }
  }
});

test('bundles, installs and builds the package guide example from its published steps', t => {
  const kit = workspace(t);
  cpSync(join(repository, 'docs', 'examples', 'panel-kit'), kit, { recursive: true });
  run(kit, 'bundle');
  const consumer = workspace(t);
  cpSync(join(repository, 'docs', 'examples', 'panel-consumer'), consumer, { recursive: true });
  cpSync(join(kit, 'build', 'packages', 'panel-kit-1.0.0.rgpack'), join(consumer, 'panel.rgpack'));
  run(consumer, 'deps');
  run(consumer, 'check');
  run(consumer, 'build', 'Panel');
  assert.equal(readFileSync(join(consumer, 'build', 'assets', 'panel.glb')).subarray(0, 4).toString(), 'glTF');
});

test('checks every standalone source in docs/examples, linked from a page', t => {
  const folder = join(repository, 'docs', 'examples');
  const pages = readdirSync(join(repository, 'docs')).filter(name => name.endsWith('.md'))
    .map(name => readFileSync(join(repository, 'docs', name), 'utf8')).join('\n');
  for (const name of readdirSync(folder).filter(name => name.endsWith('.rg'))) {
    assert.ok(pages.includes(`examples/${name}`), `No documentation page links to examples/${name}.`);
    if (name === 'media.rg') continue; // Needs ingested media; compiled through its excerpts above.
    run(standalone(t, readFileSync(join(folder, name), 'utf8')), 'check');
  }
});
