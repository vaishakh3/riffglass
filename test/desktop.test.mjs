import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { desktopTargets, electronVersion, runtimeArchive } from '../src/desktop.mjs';
import { fileMetadata } from '../src/file-metadata.mjs';
import { projectJobs } from '../src/mcp/jobs.mjs';

const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
const platform = `${process.platform}-${process.arch}`;
const mac = process.platform === 'darwin';

function run(project, ...args) {
  return JSON.parse(execFileSync(process.execPath, [cli, ...args, '--project', project, '--json'], {
    encoding: 'utf8', timeout: 180_000,
  }));
}

function unpack(root, project, artifact, name) {
  const destination = join(root, name);
  mkdirSync(destination);
  execFileSync(mac ? '/usr/bin/ditto' : process.platform === 'linux' ? 'tar' : 'tar.exe', mac ?
    ['-x', '-k', join(project, artifact.output), destination] :
    ['-xf', join(project, artifact.output), '-C', destination], { timeout: 45_000 });
  return join(destination, artifact.executable);
}

function smoke(root, name, executable, software = false) {
  const output = join(root, `${name}.json`);
  const profile = join(root, 'verification-data', name);
  execFileSync(executable, [
    `--smoke-test=${output}`, `--user-data-dir=${profile}`, ...(software ? ['--disable-gpu', '--disable-software-rasterizer'] : []),
  ], { encoding: 'utf8', timeout: 30_000 });
  const report = JSON.parse(readFileSync(output, 'utf8'));
  assert.equal(report.ok, true);
  assert.equal(report.electron, electronVersion);
  assert.equal(report.origin, 'riffglass-game://local');
  assert.equal(report.nodeExposed, false);
  return report;
}

async function move(page, control, count = 1) {
  for (let step = 0; step < count; step++) {
    await page.getByRole('button', { name: control, exact: true }).click();
    const before = await page.locator('#ticks').textContent();
    await page.waitForFunction(prior => document.querySelector('#ticks').textContent !== prior, before);
  }
}

async function nativeDownload(instance, page, name, destination) {
  await instance.evaluate(({ session }, path) => {
    globalThis.riffglassDownload = new Promise(resolve => {
      session.defaultSession.once('will-download', (_event, item) => {
        item.setSavePath(path);
        item.once('done', (_event, state) => resolve(state));
      });
    });
  }, destination);
  await page.getByRole('button', { name, exact: true }).click();
  assert.equal(await instance.evaluate(() => globalThis.riffglassDownload), 'completed');
}

test('a partial runtime download restarts cleanly and only verified bytes enter the offline cache', async t => {
  const root = mkdtempSync(join(tmpdir(), 'rg-runtime-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const dir = join(root, 'build', '_desktop', 'runtime');
  const payload = 'complete';
  const pin = createHash('sha256').update(payload).digest('hex');
  const signals = new Set();
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    assert.equal(url, `https://github.com/electron/electron/releases/download/v${electronVersion}/electron-v${electronVersion}-linux-x64.zip`);
    calls++;
    signals.add(signal);
    assert.deepEqual(readdirSync(dir), []);
    if (calls === 1) {
      let start = true;
      return new Response(new ReadableStream({
        pull(controller) {
          if (start) controller.enqueue(Buffer.from('truncated'));
          else controller.error(new TypeError('terminated', { cause: { code: 'UND_ERR_SOCKET' } }));
          start = false;
        },
      }));
    }
    if (calls === 2) return new Response('temporarily unavailable', { status: 503 });
    return new Response(payload);
  });
  const path = await runtimeArchive({ root }, 'linux-x64', pin, {});
  assert.equal(readFileSync(path, 'utf8'), payload);
  assert.equal(await runtimeArchive({ root }, 'linux-x64', pin, { offline: true }), path);
  assert.equal(calls, 3);
  assert.equal(signals.size, 1);
  assert.equal(readdirSync(dir).length, 1);
});

test('runtime retries stop at three attempts and never retry permanent errors or failed verification', async t => {
  const root = mkdtempSync(join(tmpdir(), 'rg-runtime-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  let status, calls;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    return new Response('unverified', { status });
  });
  for (const [code, count, pattern] of [[502, 3, /HTTP 502/], [404, 1, /HTTP 404/], [200, 1, /SHA-256/]]) {
    status = code;
    calls = 0;
    await assert.rejects(runtimeArchive({ root }, 'linux-x64', '0'.repeat(64), {}), { code: 'RG427', message: pattern });
    assert.equal(calls, count);
    assert.deepEqual(readdirSync(join(root, 'build', '_desktop', 'runtime')), []);
  }
});

test('rejects non-game targets and unverified archives during desktop preflight', t => {
  const root = mkdtempSync(join(tmpdir(), 'rg-desktop-preflight-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  run(root, 'init', '--template', 'stage');
  function reject(args, code, message) {
    assert.throws(() => run(root, ...args), error => {
      const diagnostic = JSON.parse(error.stderr);
      return diagnostic.code === code && message.test(diagnostic.message);
    });
  }
  reject(['package', 'KineticSignal'], 'RG404', /game export/);
  if (desktopTargets[platform]) {
    reject(['package', 'DockingBay', '--offline'], 'RG427', /runtime .* is missing/);
    const invalid = join(root, 'not-official.zip');
    writeFileSync(invalid, 'incorrect runtime archive');
    reject(['package', 'DockingBay', '--runtime', invalid, '--offline'], 'RG427', /published SHA-256/);
  } else reject(['package', 'DockingBay', '--offline'], 'RG427', /respective hosts/);
});

test('packages and launches both native game styles, verifies an offline rebuild, and restores a save after relaunch', {
  skip: process.env.RIFFGLASS_DESKTOP_TEST !== '1' || !desktopTargets[platform],
  timeout: 240_000,
}, async t => {
  const root = mkdtempSync(join(tmpdir(), 'rg-desktop-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }));
  const stage = join(root, 'stage');
  const grid = join(root, 'grid');
  run(stage, 'init', '--template', 'stage');
  run(grid, 'init', '--template', 'game');
  const stageManifest = join(stage, 'riffglass.json');
  writeFileSync(stageManifest, JSON.stringify({ ...JSON.parse(readFileSync(stageManifest, 'utf8')), license: 'MIT', author: 'Asha Rao' }));
  const runtime = process.env.RIFFGLASS_DESKTOP_RUNTIME;
  const released = run(stage, 'package', 'DockingBay', ...(runtime ? ['--runtime', runtime, '--offline'] : []));
  assert.equal(released.profile, 'release');
  assert.equal(released.cached, false);
  assert.equal(released.platform, platform);
  assert.equal(fileMetadata(join(stage, released.output)).sha256, released.sha256);
  assert.equal(run(stage, 'package', 'DockingBay', '--offline').cached, true);
  const projectRoot = realpathSync(stage);
  const jobs = projectJobs(projectRoot);
  let persisted;
  try {
    const queued = jobs.start({ kind: 'package', target: 'DockingBay', profile: 'release' });
    persisted = await jobs.wait(queued.id, 10_000, new AbortController().signal);
    assert.equal(persisted.status, 'succeeded');
    assert.equal(persisted.result.sha256, released.sha256);
  } finally { jobs.close(); }
  const reopened = projectJobs(projectRoot);
  try {
    assert.equal(reopened.status(persisted.id).result.output, released.output);
  } finally { reopened.close(); }
  const binary = unpack(root, stage, released, 'stage-release');
  if (mac) execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', dirname(dirname(dirname(binary)))]);
  const licenses = mac ? join(dirname(dirname(binary)), 'Resources') : dirname(binary);
  assert.match(readFileSync(join(licenses, 'LICENSE'), 'utf8'), /Electron/);
  assert.ok(readFileSync(join(licenses, 'LICENSES.chromium.html')).length > 1_000_000);
  assert.equal(readFileSync(join(licenses, 'CREDITS.txt'), 'utf8'), 'DockingBay\n\nAsha Rao, MIT\n');
  const stageReport = smoke(root, 'stage-release', binary, true);
  assert.equal(stageReport.renderer, 'software');
  assert.equal(stageReport.profile, 'release');

  const runtimePath = join('build', '_desktop', 'runtime', `electron-v${electronVersion}-${platform}.zip`);
  const gridRuntime = join(grid, runtimePath);
  mkdirSync(dirname(gridRuntime), { recursive: true });
  copyFileSync(join(stage, runtimePath), gridRuntime);
  const puzzle = run(grid, 'package', 'Switchyard', '--offline');
  assert.notEqual(puzzle.appId, released.appId);
  const puzzleBinary = unpack(root, grid, puzzle, 'grid-release');
  assert.equal(smoke(root, 'grid-release', puzzleBinary).renderer, 'software');

  const debug = run(stage, 'package', 'DockingBay', '--profile', 'debug', '--offline');
  const debugBinary = unpack(root, stage, debug, 'stage-debug');
  const { getCurrentFuseWire, FuseV1Options, FuseState } = await import('@electron/fuses');
  const releaseFuses = await getCurrentFuseWire(mac ? dirname(dirname(dirname(binary))) : binary);
  const debugFuses = await getCurrentFuseWire(mac ? dirname(dirname(dirname(debugBinary))) : debugBinary);
  assert.equal(releaseFuses[FuseV1Options.RunAsNode], FuseState.DISABLE);
  assert.equal(releaseFuses[FuseV1Options.OnlyLoadAppFromAsar], FuseState.ENABLE);
  assert.equal(releaseFuses[FuseV1Options.EnableEmbeddedAsarIntegrityValidation], FuseState.ENABLE);
  assert.equal(releaseFuses[FuseV1Options.EnableNodeCliInspectArguments], FuseState.DISABLE);
  assert.equal(debugFuses[FuseV1Options.EnableNodeCliInspectArguments], FuseState.ENABLE);

  const { _electron } = await import('playwright');
  const options = {
    executablePath: debugBinary, args: [`--user-data-dir=${join(root, 'profile')}`], timeout: 30_000,
  };
  let tick;
  const saved = join(root, 'progress.rgsave');
  let instance = await _electron.launch(options);
  try {
    const page = await instance.firstWindow();
    await page.getByRole('heading', { name: 'DockingBay', exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.open('http://127.0.0.1:1') === null), true);
    assert.equal(await page.evaluate(async () => {
      try { await fetch('http://127.0.0.1:1'); return true; } catch { return false; }
    }), false);
    await page.evaluate(() => {
      let pulse;
      window.pressControllerButton = index => { pulse = index; };
      Object.defineProperty(navigator, 'getGamepads', { value: () => {
        const buttons = Array.from({ length: 16 }, (_, index) => ({ pressed: index === pulse }));
        pulse = undefined;
        return [{ connected: true, mapping: 'standard', index: 0, buttons, axes: [0, 0] }];
      } });
    });
    await page.getByRole('button', { name: 'Controls', exact: true }).click();
    const controls = page.getByRole('dialog', { name: 'Controls', exact: true });
    await controls.getByText('Standard controller connected').waitFor();
    await controls.getByRole('combobox', { name: 'Action controller button' }).selectOption('2');
    await controls.getByRole('button', { name: 'Save controls' }).click();
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    for (const control of ['Right', 'Up']) await move(page, control);
    await page.evaluate(() => window.pressControllerButton(2));
    await page.getByText('Dock Unlocked', { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    tick = await page.locator('#ticks').textContent();
    assert.notEqual(tick, 'Tick 0');
    await page.getByText('Save progress', { exact: true }).click();
    await page.getByRole('button', { name: 'Save to browser' }).click();
    await page.locator('#save-status').getByText(/Saved progress/).waitFor();
    await nativeDownload(instance, page, 'Download save', saved);
    assert.equal(JSON.parse(readFileSync(saved, 'utf8')).format, 'riffglass.save/1');
    await page.getByText('Recording', { exact: true }).click();
    const inputPath = 'session.inputs.json';
    await nativeDownload(instance, page, 'Download inputs', join(stage, inputPath));
    const nativeCapture = run(stage, 'capture', 'DockingBay', '--input', inputPath);
    assert.equal(nativeCapture.events, 1);
    assert.equal(nativeCapture.ticks, Number(tick.split(' ')[1]));
    assert.equal(run(stage, 'replay', 'DockingBay', nativeCapture.replay).ticks, nativeCapture.ticks);
  } finally { await instance.close(); }

  instance = await _electron.launch(options);
  try {
    const page = await instance.firstWindow();
    await page.getByRole('heading', { name: 'DockingBay', exact: true }).waitFor();
    assert.equal(await page.locator('#ticks').textContent(), 'Tick 0');
    await page.getByRole('button', { name: 'Controls', exact: true }).click();
    const controls = page.getByRole('dialog', { name: 'Controls', exact: true });
    assert.equal(await controls.getByRole('combobox', { name: 'Action controller button' }).inputValue(), '2');
    await controls.getByRole('button', { name: 'Close control settings' }).click();
    await page.getByText('Save progress', { exact: true }).click();
    await page.getByRole('button', { name: 'Restore from browser' }).click();
    await page.locator('#save-status').getByText(/Restored progress/).waitFor();
    assert.equal(await page.locator('#ticks').textContent(), tick);
    await page.getByText('Recording', { exact: true }).click();
    assert.ok(await page.getByRole('button', { name: 'Download inputs', exact: true }).isDisabled());
    await page.getByRole('button', { name: 'Reset', exact: true }).click();
    await page.getByLabel('Open save file').setInputFiles(saved);
    await page.waitForFunction(expected => document.querySelector('#ticks').textContent === expected, tick);
    await page.getByLabel('Open save file').setInputFiles(fileURLToPath(new URL('./fixtures/docking-bay-v1.rgsave', import.meta.url)));
    await page.locator('#save-status').getByText(/Restored progress at tick 3\. Upgraded save v1 to v2/).waitFor();
    assert.equal(await page.locator('#ticks').textContent(), 'Tick 3');
    await page.getByRole('button', { name: 'Resume', exact: true }).click();
    await move(page, 'Right', 5);
    await move(page, 'Up', 3);
    await page.getByText('Module Docked', { exact: true }).waitFor();
  } finally { await instance.close(); }
});
