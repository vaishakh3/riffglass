import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { hash, loadProject } from '../src/project.mjs';
import { projectService } from '../src/mcp/project-service.mjs';

const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
const run = (root, ...args) => JSON.parse(execFileSync(process.execPath, [cli, ...args, '--project', root, '--json'], { stdio: 'pipe' }));
const manifest = (root, file, object) => writeFileSync(join(root, file), JSON.stringify(object));
const sources = `use "@panel-kit"
const Panel = makePanel(width = 2m)
const Blank = box(1m, 1m, 1m)
export Panel to "assets/panel.glb"
export Blank to "assets/blank.glb"
`;

function setup(t) {
  const directory = mkdtempSync(join(tmpdir(), 'riffglass-packages-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const library = join(directory, 'library');
  const project = join(directory, 'project');
  mkdirSync(join(library, 'parts'), { recursive: true });
  run(project, 'init', '--template', 'asset');
  function author(version, height) {
    manifest(library, 'riffglass.package.json', { format: 1, name: 'panel-kit', version, entry: 'lib.rg', license: 'MIT' });
    writeFileSync(join(library, 'lib.rg'), `
use "parts/finish.rg"
const panelHeight: Length = control(${height}m, min = 0.1m, max = 2m, step = 0.1m)
pub fn makePanel(width: Length) -> Mesh {
    return finish(box(width, panelHeight, 0.12m))
}
`);
    writeFileSync(join(library, 'parts', 'finish.rg'), 'pub fn finish(mesh: Mesh) -> Mesh { return mesh.paint("#6948aa") }\n');
    const packed = run(library, 'bundle');
    assert.equal(run(library, 'bundle').sha256, packed.sha256);
    const original = join(project, 'panel.rgpack');
    copyFileSync(join(library, packed.output), original);
    return { packed, original };
  }
  manifest(project, 'riffglass.json', { format: 1, entry: 'main.rg', dependencies: { 'panel-kit': 'panel.rgpack' } });
  writeFileSync(join(project, 'main.rg'), sources);
  return { project, author };
}

test('bundles and locks local packages, builds offline, and invalidates only dependent artifacts', t => {
  const { project, author } = setup(t);
  const first = author('1.0.0', 0.5);
  assert.throws(() => run(project, 'check'), error => JSON.parse(error.stderr).code === 'RG403');
  const { dependencies } = run(project, 'deps');
  assert.deepEqual(dependencies, [{ name: 'panel-kit', source: 'panel.rgpack', version: '1.0.0', license: 'MIT', sha256: first.packed.sha256 }]);
  assert.deepEqual(run(project, 'deps').dependencies, dependencies);
  rmSync(first.original);
  const imports = new Map();
  const mirrors = new Map();
  const loaded = loadProject(project, imports, { packagePaths: mirrors });
  assert.ok(imports.has('@panel-kit/parts/finish.rg'));
  assert.equal(readFileSync(join(project, mirrors.get('@panel-kit/lib.rg')), 'utf8'), imports.get('@panel-kit/lib.rg'));
  const service = projectService(project);
  assert.equal(service.source('@panel-kit/lib.rg').readOnly, true);
  assert.throws(() => service.edit({ path: '@panel-kit/lib.rg', apply: true }), { code: 'RG401' });
  const [height] = service.inspect('Panel').controls;
  assert.equal(height.readOnly, true);
  assert.equal(height.value, 0.5);
  assert.throws(() => service.editControl({ target: 'Panel', id: height.id, value: 0.6, expectedSha256: height.sha256 }),
    { code: 'RG429', message: /locked packages are read-only/ });
  const panel = loaded.plan(loaded.target('Panel'));
  const blank = loaded.plan(loaded.target('Blank'));
  assert.equal(panel.packages[0].sha256, first.packed.sha256);
  assert.deepEqual(blank.packages, []);
  const [firstBuild] = run(project, 'build');
  const artifact = JSON.parse(readFileSync(join(project, firstBuild.manifest)));
  assert.equal(artifact.packages[0].license, 'MIT');
  assert.equal(artifact.inputs[artifact.packages[0].archive], first.packed.sha256);
  const firstGLB = hash(readFileSync(join(project, firstBuild.output)));

  const second = author('1.1.0', 0.8);
  assert.equal(run(project, 'check', 'Panel').fingerprint, panel.fingerprint);
  assert.equal(run(project, 'deps').dependencies[0].sha256, second.packed.sha256);
  rmSync(second.original);
  const [newPanel, sameBlank] = run(project, 'build');
  assert.equal(newPanel.cached, false);
  assert.equal(sameBlank.cached, true);
  assert.equal(sameBlank.fingerprint, blank.fingerprint);
  assert.notEqual(hash(readFileSync(join(project, newPanel.output))), firstGLB);
  const path = join(project, 'packages', 'objects', second.packed.sha256, 'package.rgpack');
  writeFileSync(path, readFileSync(path, 'utf8') + '\n');
  assert.throws(() => run(project, 'check'), error => JSON.parse(error.stderr).code === 'RG421');
});

test('rejects invalid archives before replacing a working lock', t => {
  const { project, author } = setup(t);
  const { original } = author('2.0.0', 0.2);
  run(project, 'deps');
  const lock = readFileSync(join(project, 'riffglass.lock.json'));
  const archive = JSON.parse(readFileSync(original));
  archive.files['lib.rg'] = 'use "../not-a-package.rg"';
  writeFileSync(original, JSON.stringify(archive));
  assert.throws(() => run(project, 'deps'), error => JSON.parse(error.stderr).code === 'RG201');
  assert.deepEqual(readFileSync(join(project, 'riffglass.lock.json')), lock);
  assert.equal(run(project, 'check', 'Panel').exports[0], 'Panel');
});
