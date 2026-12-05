import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { request as httpRequest } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import { png } from '../src/artifacts.mjs';
import { build } from '../src/jobs.mjs';
import { installPackages } from '../src/packages.mjs';
import { loadProject } from '../src/project.mjs';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { serveStudio } from '../src/studio/server.mjs';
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
    const run = spawnSync(process.execPath, ['--max-old-space-size=1536', cli, 'build', '--project', root, '--json'], { encoding: 'utf8', timeout: 50_000 });
    assert.equal(run.status, 1, `${what}: ${run.stderr.slice(0, 400)}`);
    const report = JSON.parse(run.stderr.trim() || run.stdout.trim());
    assert.equal(report.code, 'RG303', what);
    assert.match(report.notes?.[0] ?? '', /faces/, what);
  }
});

// One of these exports alone does not fit in 300 MiB of heap. Six fit in 400, so what one export took is given back
// before the next is built, and a project's exports do not add up.
test('the memory one export takes is given back before the next is built', { timeout: 180_000 }, t => {
  const { root } = stranger(t);
  writeFileSync(join(root, 'main.rg'), `fn heavy(size: Length) -> Mesh {
    var row: List<Mesh> = []
    for turn in range(30) { row = row.append(sphere(size, 64)) }
    let slab = merge(row)
    var kept: List<Mesh> = []
    for turn in range(3) { kept = kept.append(slab.rotate(1deg * turn, 0deg, 0deg)) }
    return merge(kept)
}
${Array.from({ length: 6 }, (_, index) => `const Heavy${index} = heavy(1m + ${index} * 0.01m)\nexport Heavy${index} to "h${index}.glb"`).join('\n')}
`);
  const run = spawnSync(process.execPath, ['--max-old-space-size=400', cli, 'build', '--project', root, '--json'], { encoding: 'utf8', timeout: 170_000 });
  assert.equal(run.status, 0, run.stderr.slice(-400));
  assert.equal(JSON.parse(run.stdout).length, 6);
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

test("a stranger's package archive cannot write outside the project or over its own files", t => {
  const { home, root } = stranger(t);
  const good = {
    format: 'riffglass.package/1', name: 'kit', version: '1.0.0', license: 'MIT', entry: 'lib.rg',
    files: { 'lib.rg': 'pub fn tall() -> Length { return 2m }\n' },
  };
  writeFileSync(join(root, 'riffglass.json'), JSON.stringify({ format: 1, entry: 'main.rg', dependencies: { kit: 'kit.rgpack' } }));
  const install = archive => {
    writeFileSync(join(root, 'kit.rgpack'), typeof archive === 'string' ? archive : JSON.stringify(archive));
    try {
      installPackages(root);
    } catch (error) {
      if (!/^RG\d+$/.test(error.code)) throw error;
      return error.code;
    }
  };
  assert.equal(install(good), undefined);
  const lock = readFileSync(join(root, 'riffglass.lock.json'));
  const withFiles = files => ({ ...good, files: { ...good.files, ...files } });
  const hostile = {
    'a climbing source name': withFiles({ '../../outside/x.rg': '' }),
    'an absolute source name': withFiles({ [`${home}/outside/x.rg`.replace(/\\/g, '/')]: '' }),
    'a Windows source name': withFiles({ '..\\..\\outside\\x.rg': '' }),
    'a drive name': withFiles({ 'C:/x.rg': '' }),
    'a Windows device name': withFiles({ 'CON.rg': '' }),
    'a Windows device folder': withFiles({ 'nul/a.rg': '' }),
    'two names apart from case': withFiles({ 'Lib.rg': '' }),
    'a climbing entry': { ...good, entry: '../lib.rg' },
    'a climbing package name': { ...good, name: '../kit' },
    'too many sources': withFiles(Object.fromEntries(Array.from({ length: 200 }, (_, index) => [`f${index}.rg`, '']))),
    'an oversized source': withFiles({ 'big.rg': 'x'.repeat(300_000) }),
    'an oversized archive': 'x'.repeat(5 * 1024 * 1024),
    'deeply nested JSON': '['.repeat(1_000_000) + ']'.repeat(1_000_000),
    'a source outside the table': withFiles({ 'lib.rg': 'use "../main.rg"\npub fn tall() -> Length { return 2m }\n' }),
  };
  for (const [what, archive] of Object.entries(hostile)) {
    assert.match(install(archive) ?? 'installed', /^RG\d+$/, what);
    assert.deepEqual(readdirSync(join(home, 'outside')), [], what);
    assert.deepEqual(readFileSync(join(root, 'riffglass.lock.json')), lock, what);
  }
  if (process.platform !== 'win32') {
    rmSync(join(root, 'packages'), { recursive: true, force: true });
    symlinkSync(join(home, 'outside'), join(root, 'packages'));
    assert.equal(install(good), 'RG401');
    assert.deepEqual(readdirSync(join(home, 'outside')), []);
  }
});

test('a project path may not use a name Windows keeps for a device', t => {
  const { root, source } = stranger(t);
  assert.equal(refused(root, source, '"assets/creek-crossing.glb"', '"assets/aux.glb"')?.code, 'RG401');
  assert.equal(refused(root, source, '"assets/creek-crossing.glb"', '"com1/creek.glb"')?.code, 'RG401');
});

test('Studio, with writes and jobs allowed, refuses requests that try to leave the project or outgrow it', { timeout: 30_000 }, async t => {
  const { home, root } = stranger(t, 'stage');
  writeFileSync(join(home, 'secret.rg'), 'const Secret = box(1m, 1m, 1m)\n');
  const linked = process.platform !== 'win32';
  if (linked) symlinkSync(join(home, 'secret.rg'), join(root, 'linked.rg'));
  const studio = await serveStudio(root, { allowWrite: true, allowJobs: true });
  t.after(() => studio.close());
  const url = new URL(studio.url);
  const headers = { Origin: url.origin, 'Content-Type': 'application/json', Authorization: `Bearer ${url.hash.slice(1)}` };
  const post = async (body, extra = {}) => {
    const response = await fetch(`${url.origin}/api`, { method: 'POST', headers: { ...headers, ...extra }, body });
    const reply = await response.text();
    return { status: response.status, code: reply.startsWith('{') ? JSON.parse(reply).diagnostic?.code : undefined };
  };
  const call = (action, input, extra) => post(JSON.stringify({ action, input }), extra);
  // Sent without a shared connection, so that a refused request that closes its socket cannot fail the next one.
  const raw = (method, path, extra, body) => new Promise(resolve => {
    const outgoing = httpRequest({ host: '127.0.0.1', port: url.port, method, path, agent: false, headers: { ...headers, ...extra } }, response => {
      response.resume();
      resolve(response.statusCode);
    });
    outgoing.on('error', error => resolve(error.code));
    if (typeof body === 'function') body(outgoing);
    else outgoing.end(body);
  });

  const source = await (await fetch(`${url.origin}/api`, {
    method: 'POST', headers, body: JSON.stringify({ action: 'source', input: { path: 'main.rg' } }),
  })).json();
  const revision = source.data.sha256;
  const paths = ['../secret.rg', join(home, 'secret.rg').replace(/\\/g, '/'), 'riffglass.json', 'con.rg', ...(linked ? ['linked.rg'] : [])];
  for (const path of paths) {
    assert.deepEqual(await call('source', { path }), { status: 400, code: 'RG401' }, path);
    assert.deepEqual(await call('edit_apply', { path, expectedSha256: revision, text: 'const X = 1' }), { status: 400, code: 'RG401' }, path);
  }
  for (const [what, action, input] of [
    ['a huge picture', 'preview', { target: 'KineticSignal', frame: 0, width: 100_000, height: 100_000 }],
    ['a frame far past the end', 'preview', { target: 'KineticSignal', frame: 1e15, width: 16, height: 16 }],
    ['a billion waveform bins', 'waveform', { target: 'KineticSignal', bins: 1e9 }],
    ['an output path of its own', 'job_start', { kind: 'render', target: 'KineticSignal', output: '../outside/film.mp4' }],
    ['an unknown job', 'job_start', { kind: '../build', target: 'KineticSignal' }],
  ]) assert.deepEqual(await call(action, input), { status: 400, code: 'RG420' }, what);
  assert.equal((await post('{')).status, 400);
  assert.equal((await post('['.repeat(500_000) + ']'.repeat(500_000))).status, 400);
  assert.equal((await post('{"action":"project","input":{"__proto__":{"admin":true}}}')).code, 'RG420');
  assert.equal((await call('project', {}, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await call('project', {}, { Origin: 'null' })).status, 403);
  assert.equal((await call('source', { path: 'x'.repeat(3_000_000) })).status, 413);
  // A page whose name has been pointed at 127.0.0.1 (DNS rebinding) sends its own name as the host.
  assert.equal(await raw('GET', '/', { Host: `attacker.example:${url.port}` }), 403);
  assert.equal(await raw('POST', '/api', { Host: `attacker.example:${url.port}` }, '{"action":"project","input":{}}'), 403);
  const chunked = await raw('POST', '/api', { 'Transfer-Encoding': 'chunked' }, outgoing => {
    for (let index = 0; index < 30; index++) outgoing.write('x'.repeat(100_000));
    outgoing.end();
  });
  assert.ok([400, 413, 'ECONNRESET', 'EPIPE'].includes(chunked), String(chunked));
  assert.equal(await raw('GET', '/%2e%2e/%2e%2e/secret.rg', { Host: url.host }), 404);

  assert.deepEqual(readdirSync(join(home, 'outside')), []);
  assert.equal(readFileSync(join(home, 'secret.rg'), 'utf8'), 'const Secret = box(1m, 1m, 1m)\n');
  assert.equal(readFileSync(join(root, 'main.rg'), 'utf8'), source.data.text);
});

test('MCP, with writes and jobs allowed, refuses calls that try to leave the project', { timeout: 60_000 }, async t => {
  const { home, root } = stranger(t, 'game');
  writeFileSync(join(home, 'secret.rg'), 'const Secret = box(1m, 1m, 1m)\n');
  writeFileSync(join(home, 'secret.png'), png({ width: 1, height: 1, pixels: Uint8Array.from([200, 15, 50, 255]) }));
  const linked = process.platform !== 'win32';
  if (linked) symlinkSync(join(home, 'secret.rg'), join(root, 'linked.rg'));
  const transport = new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp', '--project', root, '--allow-write', '--allow-jobs'], stderr: 'pipe' });
  const client = new Client({ name: 'riffglass-hostile', version: '1.0.0' });
  await client.connect(transport);
  t.after(() => client.close());
  const call = async (name, args) => {
    const reply = await client.callTool({ name: `riffglass_${name}`, arguments: args });
    const text = reply.content?.[0]?.text;
    return { error: Boolean(reply.isError), code: reply.isError && text?.startsWith('{') ? JSON.parse(text).code : undefined, data: reply.structuredContent?.data, text };
  };
  const settled = async id => {
    for (let tries = 0; tries < 20; tries++) {
      const { data } = await call('job_wait', { id, waitMs: 5000 });
      if (!['queued', 'running'].includes(data.status)) return data;
    }
    assert.fail(`job ${id} did not finish`);
  };

  const { data: { sha256 } } = await call('source_read', { path: 'main.rg' });
  const paths = ['../secret.rg', join(home, 'secret.rg').replace(/\\/g, '/'), 'con.rg', 'build/../../secret.rg', ...(linked ? ['linked.rg'] : [])];
  for (const path of paths) {
    const read = await call('source_read', { path });
    assert.equal(read.code, 'RG401', `read ${path}: ${read.text}`);
    const write = await call('edit_apply', { path, expectedSha256: sha256, text: 'const X = 1\n' });
    assert.equal(write.code, 'RG401', `write ${path}: ${write.text}`);
    await assert.rejects(client.readResource({ uri: `riffglass://project/source/${encodeURIComponent(path)}` }), `resource ${path}`);
  }
  await assert.rejects(client.readResource({ uri: 'riffglass://job/..%2F..%2Fsecret/artifact/0' }));
  assert.ok((await call('reference', { example: '../../package.json' })).error);
  assert.ok((await call('save_migration_preview', { target: 'Switchyard', path: '../outside/x.save' })).error);

  for (const operation of [
    { kind: 'ingest', path: '../secret.png' },
    { kind: 'ingest', path: join(home, 'secret.png').replace(/\\/g, '/') },
    { kind: 'capture', target: 'Switchyard', path: 'takes/../../outside/run.take', input: 'solve.json' },
    { kind: 'replay', target: 'Switchyard', path: 'takes/../../outside/run.replay.json' },
    { kind: 'render-batch', path: '../outside/batch.json' },
    // Last, after a link has replaced the takes folder.
    ...(linked ? [{ kind: 'capture', target: 'Switchyard', path: 'takes/run.take', input: 'solve.json' }] : []),
  ]) {
    if (operation.path === 'takes/run.take') {
      rmSync(join(root, 'takes'), { recursive: true, force: true });
      symlinkSync(join(home, 'outside'), join(root, 'takes'));
    }
    const started = await call('job_start', { operation });
    if (started.error) continue;
    const job = await settled(started.data.id);
    assert.equal(job.status, 'failed', JSON.stringify(operation));
    assert.equal((job.error ?? job.diagnostic).code, 'RG401', JSON.stringify(operation));
  }

  assert.deepEqual(readdirSync(join(home, 'outside')), []);
  assert.equal(readFileSync(join(home, 'secret.rg'), 'utf8'), 'const Secret = box(1m, 1m, 1m)\n');
  assert.deepEqual(readdirSync(home).sort(), ['outside', 'project', 'secret.glb', 'secret.png', 'secret.rg']);
});
