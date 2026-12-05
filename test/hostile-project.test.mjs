import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import { build } from '../src/jobs.mjs';
import { loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));

// A project from a stranger, in a folder with a file beside it that the project has no business touching.
function stranger(t, template = 'asset') {
  const home = mkdtempSync(join(tmpdir(), 'riffglass-hostile-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const root = join(home, 'project');
  mkdirSync(root);
  mkdirSync(join(home, 'outside'));
  writeFileSync(join(home, 'secret.glb'), 'not for the project');
  initializeProject(root, template);
  return { home, root, source: readFileSync(join(root, 'main.rg'), 'utf8') };
}

// Builds every target of the changed project and returns the diagnostic that stopped it.
function refused(root, source, from, to) {
  assert.ok(source.includes(from), from);
  writeFileSync(join(root, 'main.rg'), source.replace(from, to));
  try {
    const project = loadProject(root);
    for (const name of project.program.exports.keys()) {
      const item = project.target(name);
      if (item.type !== 'Video') build(project, item);
    }
  } catch (error) {
    if (!/^RG\d+$/.test(error.code)) throw error;
    return error;
  }
}

test("a stranger's source cannot run without end or outgrow its limits", t => {
  const { root, source } = stranger(t);
  const body = '    var posts: List<Mesh> = []';
  const cases = [
    ['an endless loop', `    var n = 0\n    while true { n = n + 1 }\n${body}`, 'RG303'],
    ['endless recursion', `    let lost = sink(0)\n${body}`, 'RG303'],
    ['a list doubled without end', `    var heap = [1.0]\n    for turn in range(40) { heap = heap.concat(heap) }\n${body}`, 'RG302'],
    ['text doubled without end', `    var words = "riffglass"\n    for turn in range(64) { words = words + words }\n${body}`, /^RG30[23]$/],
  ];
  const sink = source.replace('asset buildBridge', 'fn sink(n: Int) -> Int { return sink(n + 1) + 1 }\nasset buildBridge');
  for (const [what, to, code] of cases) {
    const started = performance.now();
    const error = refused(root, sink, body, to);
    assert.ok(error, `${what} was built`);
    if (code instanceof RegExp) assert.match(error.code, code, `${what}: ${error.message}`);
    else assert.equal(error.code, code, `${what}: ${error.message}`);
    assert.ok(performance.now() - started < 20_000, `${what} took ${Math.round(performance.now() - started)} ms to stop`);
  }
});

test("a stranger's source cannot take the machine's memory by building mesh without end", { timeout: 120_000 }, t => {
  const { root, source } = stranger(t);
  const body = '    var posts: List<Mesh> = []';
  const hoards = {
    // 512 balls of about 2,000 faces each, then turned copies of the lot kept in a list.
    'turned copies': `    var row: List<Mesh> = []
    for turn in range(512) { row = row.append(sphere(1m, 64)) }
    let slab = merge(row)
    var kept = [slab]
    for turn in range(4000) { kept = kept.append(slab.rotate(1deg * turn, 0deg, 0deg)) }`,
    // 400,000 balls, each new, kept in lists of lists.
    'new meshes': `    var shelf: List<List<Mesh>> = []
    for row in range(100) {
        var balls: List<Mesh> = []
        for turn in range(4000) { balls = balls.append(sphere(1m + 0.001m * turn, 64)) }
        shelf = shelf.append(balls)
    }`,
  };
  for (const [what, hoard] of Object.entries(hoards)) {
    writeFileSync(join(root, 'main.rg'), source.replace(body, `${hoard}\n${body}`));
    // Before mesh work was charged for, the first of these ran for two minutes and ended with Node.js out of memory at 4 GiB.
    const run = spawnSync(process.execPath, ['--max-old-space-size=2048', cli, 'build', '--project', root, '--json'], { encoding: 'utf8', timeout: 50_000 });
    assert.equal(run.status, 1, `${what}: ${run.stderr.slice(0, 400)}`);
    assert.equal(JSON.parse(run.stderr.trim() || run.stdout.trim()).code, 'RG303', what);
  }
});

test("a stranger's source cannot read or write outside its project", { skip: process.platform === 'win32' && 'needs symbolic links' }, t => {
  const { home, root, source } = stranger(t);
  const outside = join(home, 'outside');
  const secret = join(home, 'secret.glb');
  const creek = 'const CreekCrossing = buildBridge(Bridge(creekSpan, creekWidth, creekPosts))';
  const read = path => refused(root, source, creek, `input taken: Mesh = meshFile(${JSON.stringify(path)})\nconst CreekCrossing = taken`);
  for (const path of ['../secret.glb', secret, 'assets/../../secret.glb', '..\\secret.glb']) {
    assert.match(read(path)?.code ?? 'built', /^RG4/, `read ${path}`);
  }
  symlinkSync(secret, join(root, 'leak.glb'));
  assert.match(read('leak.glb').message, /resolves outside the project/);
  symlinkSync(home, join(root, 'up'));
  assert.match(read('up/secret.glb').message, /resolves outside the project/);

  const to = 'to "assets/creek-crossing.glb"';
  for (const path of ['../outside/out.glb', join(outside, 'out.glb'), 'assets/../../outside/out.glb', '..\\outside\\out.glb']) {
    assert.equal(refused(root, source, to, `to ${JSON.stringify(path)}`)?.code, 'RG203', `write ${path}`);
  }
  // A folder inside build/ that is a link to somewhere else is not written through.
  rmSync(join(root, 'build'), { recursive: true, force: true });
  mkdirSync(join(root, 'build'));
  symlinkSync(outside, join(root, 'build', 'link'));
  assert.equal(refused(root, source, to, 'to "link/out.glb"')?.code, 'RG401');
  rmSync(join(root, 'build'), { recursive: true });
  symlinkSync(outside, join(root, 'build'));
  assert.equal(refused(root, source, to, 'to "out.glb"')?.code, 'RG401');

  assert.deepEqual(readdirSync(outside), []);
  assert.deepEqual(readdirSync(home).sort(), ['outside', 'project', 'secret.glb']);
  assert.equal(readFileSync(secret, 'utf8'), 'not for the project');
});

test('a built web game asks the network for nothing and is not allowed to', {
  skip: !process.env.RIFFGLASS_CHROME, timeout: 120_000,
}, async t => {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => browser.close());
  for (const [template, name] of [['game', 'Switchyard'], ['stage', 'DockingBay'], ['rover-rally', 'TimeTrial3D']]) {
    const { root } = stranger(t, template);
    const project = loadProject(root);
    const game = build(project, project.target(name));
    const file = join(root, game.path ?? game.output ?? '');
    assert.ok(existsSync(file) && file.endsWith('.html'), JSON.stringify(Object.keys(game)));
    const page = await browser.newPage();
    const asked = [];
    const errors = [];
    page.on('request', request => asked.push(request.url()));
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(pathToFileURL(file).href);
    await page.locator('canvas').first().waitFor();
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowUp');
    await page.waitForTimeout(1500);
    assert.deepEqual(errors, [], name);
    assert.deepEqual(asked.filter(url => !/^(data|blob):/.test(url)), [pathToFileURL(file).href], name);
    const violations = [];
    page.on('console', message => { if (/Content Security Policy/.test(message.text())) violations.push(message.text()); });
    // Code added to the page later, such as by a browser extension's mistake or an injected string, cannot call out either.
    const blocked = await page.evaluate(async () => {
      const tries = {};
      tries.fetch = await fetch('http://127.0.0.1:9/').then(() => 'sent', () => 'blocked');
      tries.image = await new Promise(resolve => {
        const image = new Image();
        image.onload = () => resolve('sent');
        image.onerror = () => resolve('blocked');
        image.src = 'http://127.0.0.1:9/pixel.png';
      });
      return tries;
    });
    assert.equal(blocked.fetch, 'blocked', name);
    assert.equal(blocked.image, 'blocked', name);
    for (const stopped of [/Connecting to 'http:\/\/127\.0\.0\.1:9\/' violates/, /Loading the image 'http:\/\/127\.0\.0\.1:9\/pixel\.png' violates/]) {
      assert.ok(violations.some(text => stopped.test(text)), `${name}: ${violations.join('\n')}`);
    }
    await page.close();
  }
});
