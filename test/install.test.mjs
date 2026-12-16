// Packs the package as npm would publish it, installs the archive into an empty directory with its dependencies
// from the registry, and uses the installed command. Needs the network, so it runs only when asked.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

test('the packed archive installs into an empty directory and builds a new project', { skip: !process.env.RIFFGLASS_INSTALL_TEST, timeout: 600_000 }, t => {
  const work = mkdtempSync(join(tmpdir(), 'riffglass install '));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  // Keep machine-specific paths out of cmd.exe arguments, including a
  // temporary directory or Node installation with spaces in its name.
  const run = (command, args, cwd, env) => execFileSync(command, args, {
    cwd, env, encoding: 'utf8', shell: command.endsWith('.cmd'), stdio: ['ignore', 'pipe', 'pipe'],
  });
  run(npm, ['pack', '--offline', '--ignore-scripts'], root, { ...process.env, npm_config_pack_destination: work });
  const [archive] = readdirSync(work).filter(name => name.endsWith('.tgz'));
  assert.ok(archive);
  const site = join(work, 'site');
  mkdirSync(site);
  writeFileSync(join(site, 'package.json'), '{"name":"site","private":true}\n');
  // Optional packages (Playwright, the desktop packager) are left out: a first install must work without them.
  run(npm, ['install', '--ignore-scripts', '--omit=optional', '--no-audit', '--no-fund', '../' + archive], site);

  const installed = join(site, 'node_modules', 'riffglass');
  assert.ok(!existsSync(join(installed, 'test')) && !existsSync(join(installed, 'docs', 'benchmarks')) && !existsSync(join(installed, 'docs', 'release')));
  const command = join('node_modules', '.bin', process.platform === 'win32' ? 'riffglass.cmd' : 'riffglass');
  assert.match(run(command, ['--help'], site), /^Riffglass \d+\.\d+\.\d+/);

  assert.match(run(command, ['reference'], site), /rotation = "unwrapped"/);
  assert.match(run(command, ['reference', 'object3d'], site), /at:Point3/);
  const project = join(site, 'yard');
  run(command, ['init', 'yard', '--template', 'game'], site);
  run(command, ['check', '--project', 'yard'], site);
  run(command, ['build', '--project', 'yard'], site);
  const built = readdirSync(join(project, 'build'), { recursive: true }).map(String);
  assert.ok(built.some(name => name.endsWith('.html')), built.join(', '));

  // The JavaScript interface resolves from the installed package, as a tool built on it would import it.
  writeFileSync(join(site, 'targets.mjs'), "import { openProject } from 'riffglass';\nconsole.log(JSON.stringify(openProject(process.argv[2]).targets()));\n");
  const targets = JSON.parse(run(process.execPath, [join(site, 'targets.mjs'), project], site));
  assert.ok(targets.some(target => target.kind === 'game'), JSON.stringify(targets));

  // A real installed move exercises the resolver and its geometry
  // audit without any dependency on the checkout or a browser.
  run(command, ['init', 'move', '--template', 'asset'], site);
  writeFileSync(join(site, 'move/main.rg'), [
    'const Base = box(1m,1m,1m).namedPart("base")',
    'const Dial = box(0.5m,0.5m,0.5m).place(Base, "left").namedPart("dial")',
    'const Model = merge([Base, Dial])',
    'export Model to "model.glb"',
  ].join('\n'));
  const sheet = JSON.parse(run(command, ['check', 'Model', '--project', 'move', '--sheet', 'placements', '--json'], site));
  writeFileSync(join(site, 'move/request.json'), JSON.stringify({
    sheetRevision: sheet.sheetRevision, child: 'dial', support: 'base', side: 'right',
  }));
  const proposal = JSON.parse(run(command, ['inspect', 'Model', '--project', 'move', '--input', 'request.json',
    '--views', 'front', '--size', '96x96', '--compare', '--json'], site));
  assert.equal(proposal.status, 'proposed');
  assert.deepEqual(proposal.audit.moved.map(({ key, delta }) => [key, delta]), [['dial', [1.5, 0, 0]]]);
  assert.ok(proposal.comparison.changedPixels[0] > 0);

  // Exercise the installed examples without the repository, dev tools,
  // optional Playwright or a video encoder.
  run(process.execPath, [join(installed, 'docs/examples/zephyr/create.mjs'), 'post'], site);
  run(command, ['build', 'Zephyr', '--project', 'post'], site);
  assert.ok(existsSync(join(site, 'post/build/play/zephyr.html')));
  run(process.execPath, [join(installed, 'docs/examples/breeze/create.mjs'), 'showroom'], site);
  run(command, ['init', 'citrus', '--template', 'stage'], site);
  copyFileSync(join(installed, 'docs/examples/solstice.rg'), join(site, 'citrus/main.rg'));
  run(command, ['build', 'SolsticeBottle', '--project', 'citrus'], site);
  assert.ok(existsSync(join(site, 'citrus/build/bottle.glb')));

  const clip = JSON.parse(run(command, ['render', 'Breeze', '--project', 'showroom', '--glb',
    '--glb-subdivisions', '4', '--json'], site));
  assert.equal(clip.scene.animation.subdivisions, 4);
  writeFileSync(join(site, 'compare.mjs'), `import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openProject } from 'riffglass';

const project = openProject('showroom');
assert.equal(project.controlSheet('Breeze').rows.length, 10);
const bytes = project.film('Breeze').animationGlb({ subdivisions: 4 });
assert.deepEqual(Buffer.from(bytes), readFileSync(process.argv[2]));
`);
  run(process.execPath, ['compare.mjs', join('showroom', clip.output)], site);
});
