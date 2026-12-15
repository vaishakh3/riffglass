// Packs the package as npm would publish it, installs the archive into an empty directory with its dependencies
// from the registry, and uses the installed command. Needs the network, so it runs only when asked.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const shell = process.platform === 'win32';

test('the packed archive installs into an empty directory and builds a new project', { skip: !process.env.RIFFGLASS_INSTALL_TEST, timeout: 600_000 }, t => {
  const work = mkdtempSync(join(tmpdir(), 'riffglass-install-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const run = (command, args, cwd) => execFileSync(command, args, { cwd, encoding: 'utf8', shell, stdio: ['ignore', 'pipe', 'pipe'] });

  run(npm, ['pack', '--pack-destination', work], root);
  const [archive] = readdirSync(work).filter(name => name.endsWith('.tgz'));
  assert.ok(archive);
  const site = join(work, 'site');
  mkdirSync(site);
  writeFileSync(join(site, 'package.json'), '{"name":"site","private":true}\n');
  // Optional packages (Playwright, the desktop packager) are left out: a first install must work without them.
  run(npm, ['install', '--omit=optional', '--no-audit', '--no-fund', join(work, archive)], site);

  const installed = join(site, 'node_modules', 'riffglass');
  assert.ok(!existsSync(join(installed, 'test')) && !existsSync(join(installed, 'docs', 'benchmarks')) && !existsSync(join(installed, 'docs', 'release')));
  const command = join(site, 'node_modules', '.bin', process.platform === 'win32' ? 'riffglass.cmd' : 'riffglass');
  assert.match(run(command, ['--help'], site), /^Riffglass \d+\.\d+\.\d+/);

  assert.match(run(command, ['reference'], site), /rotation = "unwrapped"/);
  assert.match(run(command, ['reference', 'object3d'], site), /at:Point3/);
  const project = join(site, 'yard');
  run(command, ['init', project, '--template', 'game'], site);
  run(command, ['check'], project);
  run(command, ['build'], project);
  const built = readdirSync(join(project, 'build'), { recursive: true }).map(String);
  assert.ok(built.some(name => name.endsWith('.html')), built.join(', '));

  // The JavaScript interface resolves from the installed package, as a tool built on it would import it.
  writeFileSync(join(site, 'targets.mjs'), "import { openProject } from 'riffglass';\nconsole.log(JSON.stringify(openProject(process.argv[2]).targets()));\n");
  const targets = JSON.parse(run(process.execPath, [join(site, 'targets.mjs'), project], site));
  assert.ok(targets.some(target => target.kind === 'game'), JSON.stringify(targets));
});
