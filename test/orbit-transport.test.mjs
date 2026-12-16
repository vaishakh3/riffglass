import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { composeModel, openProject } from 'riffglass';
import { inspectionWorker } from '../src/mcp/inspection-worker.mjs';
import { createAgent } from '../src/mcp/server.mjs';
import { hash } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
const target = 'Film', shot = 'detail', part = 'copy2/tab', control = 'main.rg#start_detail';
const size = '90x160', limit = 60;
const source = composeModel({
  aspect: 9 / 16, fps: 4,
  parts: [
    { id: 'tab', shape: 'box', size: [0.1, 0.2, 0.04], row: { count: 2, gap: 0.4 }, at: [0, 0.3, 0], color: '#4fbeaa' },
    { id: 'rail', shape: 'box', size: [0.5, 0.55, 0.04], at: [0.25, 0.3, 0.26], color: '#381f67' },
  ],
  shots: [
    { id: 'open', duration: 0.5, start: 10, yaw: 20 },
    { id: shot, part, duration: 1, start: 10, yaw: -20, elevation: 6, padding: 0.14 },
  ],
});

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'orbit-transport-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  const file = join(root, 'main.rg');
  writeFileSync(file, source);
  const sdk = openProject(root);
  const { sheetRevision } = sdk.controlSheet(target);
  const request = { control, shot, part, size, limit, sheetRevision };
  const flags = ['--control', control, '--shot', shot, '--part', part, '--size', size, '--sheet-revision', sheetRevision,
    '--limit', String(limit)];
  function command(args = flags, code = 0) {
    const run = spawnSync(process.execPath, [cli, 'preview-orbit', target, '--project', root, '--json', ...args], { encoding: 'utf8' });
    assert.equal(run.status, code, run.stderr || run.stdout);
    return JSON.parse(code ? run.stderr : run.stdout);
  }
  return { file, root, sdk, request, flags, command };
}

function verify(data, request, preview) {
  assert.equal(data.status, 'proposed', data.reason);
  assert.equal(data.sheetRevision, request.sheetRevision);
  assert.equal(data.patch.before, '10deg');
  assert.equal(data.patch.after, preview.after);
  assert.deepEqual(data.apply, { target, id: control, value: preview.value, fingerprint: preview.comparison.saved.report.fingerprint,
    expectedSha256: hash(source), revision: preview.revision, previewFingerprint: preview.inspection.report.fingerprint });
  assert.deepEqual(data.selection, [control, preview.value]);
  assert.ok(!JSON.stringify(data).includes('"samples"'));
  assert.equal(data.search.at, 'frame-start');
  assert.deepEqual(data.search.frames, [2, 3, 4, 5]);
  assert.equal(data.search.checked, 20);
  assert.equal(data.search.winner, preview.search.winner);
  assert.equal(data.search.trials.length, 5);
  for (const [i, trial] of data.search.trials.entries()) {
    const { samples, ...rest } = preview.search.trials[i];
    const hits = samples.map(s => s.subject.visible).sort((a, b) => a - b);
    const pairs = samples.map(s => [s.subject.visible, s.subject.potential]);
    pairs.sort(([a, b], [c, d]) => a * d - b * c);
    assert.deepEqual(trial, { ...rest, minimum: hits[0], median: (hits[1] + hits[2]) / 2, minimumFraction: pairs[0], checked: 4 });
  }
  assert.deepEqual(data.shownFrames, [2, 3, 4, 5]);
  assert.deepEqual(data.changedPixels, preview.comparison.changedPixels);
  assert.deepEqual(data.images.map(i => i.role), ['saved', 'draft']);
  return [preview.comparison.saved.png, preview.inspection.png];
}

test('CLI validates explicit fields, declines safely and saves a repeatable pair of matching PNGs', t => {
  const { root, sdk, file, request, flags, command } = setup(t);
  const read = () => readFileSync(file, 'utf8');
  for (const bad of [flags.slice(2), [...flags, '--limit', '0'], [...flags, '--out', 'main.rg'],
    flags.with(-1, '30.5')]) {
    assert.equal(command(bad, 2).code, 'RG000');
  }
  const limited = command(flags.with(-1, '30'));
  assert.equal(limited.status, 'declined');
  assert.equal(limited.search.trials.length, 3);
  assert.equal(limited.search.trials[0].minimum, 0);
  assert.equal(limited.apply, undefined);
  assert.equal(limited.images, undefined);
  assert.ok(!existsSync(join(root, 'build')));
  const data = command();
  const pngs = verify(data, request, sdk.previewOrbit(target, request));
  for (const [i, image] of data.images.entries()) {
    assert.match(image.output, /^build\/_inspection\/Film\.orbit\.[0-9a-f]{24}(\.saved)?\.png$/);
    assert.deepEqual(readFileSync(join(root, image.output)), pngs[i]);
  }
  assert.deepEqual(command(), data);
  assert.equal(read(), source);
});

test('a directory alias or an unsafe second output prevents publication of either CLI picture', t => {
  const { root, file, command } = setup(t);
  const [saved, draft] = command().images.map(image => join(root, image.output));
  unlinkSync(saved);
  unlinkSync(draft);
  linkSync(file, draft);
  assert.equal(command(undefined, 1).code, 'RG401');
  assert.ok(!existsSync(saved));
  assert.equal(readFileSync(file, 'utf8'), source);
  if (process.platform === 'win32') return;
  unlinkSync(draft);
  symlinkSync(file, draft);
  assert.equal(command(undefined, 1).code, 'RG401');
  assert.ok(!existsSync(saved));
  rmSync(join(root, 'build'), { recursive: true });
  const other = join(root, 'other');
  mkdirSync(other);
  symlinkSync(other, join(root, 'build'));
  assert.equal(command(undefined, 1).code, 'RG401');
  assert.deepEqual(readdirSync(other), []);
});

async function connect(t, root, options, stdio = false) {
  const client = new Client({ name: 'orbit-test', version: '1' }, { versionNegotiation: {
    mode: options.authoring ? { pin: '2026-07-28' } : 'legacy',
  } });
  if (stdio) {
    const transport = new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp', '--project', root,
      '--authoring', '--orbit-preview'], env: { TMPDIR: tmpdir() }, stderr: 'inherit' });
    t.after(() => client.close());
    await client.connect(transport);
  } else {
    const agent = createAgent(root, options);
    const [wire, transport] = InMemoryTransport.createLinkedPair();
    const server = serveStdio(agent.factory, { transport });
    t.after(async () => { await client.close(); await server.close(); await agent.close(); });
    await client.connect(wire);
  }
  const tools = new Map((await client.listTools()).tools.map(tool => [tool.name.slice('riffglass_'.length), tool]));
  const call = (name, args) => client.callTool({ name: 'riffglass_' + name, arguments: args });
  return { tools, call };
}

test('focused stdio opt-in keeps sheet tools unchanged and returns saved then draft without writes', async t => {
  const { root, request, sdk, file } = setup(t);
  const before = readdirSync(root);
  const prior = await connect(t, root, { authoring: true, controlSheet: true });
  const { tools, call } = await connect(t, root, { authoring: true }, true);
  assert.equal(tools.size, prior.tools.size + 1);
  // In-memory metadata may contain undefined properties omitted by stdio JSON.
  for (const [key, value] of prior.tools) assert.deepEqual(tools.get(key), JSON.parse(JSON.stringify(value)));
  assert.ok(tools.get('orbit_preview').annotations.readOnlyHint);
  assert.ok(!tools.has('control_apply'));
  const sheet = (await call('check', { target, sheet: true })).structuredContent.data;
  assert.equal(sheet.sheetRevision, request.sheetRevision);
  for (const invalid of [{ apply: true }, { out: 'main.rg' }, { limit: 0.5 }, { limit: 181 }, { size: '91x160' }, { size: '999x999' }]) {
    assert.ok((await call('orbit_preview', { target, ...request, ...invalid })).isError);
  }
  for (const change of [{ sheetRevision: '0'.repeat(64) }, { part: 'copy1/tab' }, { control: 'main.rg#yaw_detail' }, { limit: 0 }]) {
    const response = await call('orbit_preview', { target, ...request, ...change });
    const { data } = response.structuredContent;
    assert.equal(data.status, 'declined');
    assert.equal(data.apply, undefined);
    assert.equal(data.selection, undefined);
    assert.equal(response.content.length, 1);
  }
  const response = await call('orbit_preview', { target, ...request });
  assert.ok(Buffer.byteLength(response.content[0].text) <= 8192);
  const pngs = verify(response.structuredContent.data, request, sdk.previewOrbit(target, request));
  assert.equal(response.content.length, 3);
  for (const [i, item] of response.content.slice(1).entries()) {
    assert.equal(item.mimeType, 'image/png');
    assert.deepEqual(Buffer.from(item.data, 'base64'), pngs[i]);
  }
  assert.equal(readFileSync(file, 'utf8'), source);
  assert.deepEqual(readdirSync(root), before);
});

test('standard MCP requires opt-in and applies exactly the reviewed start on a matching revision', async t => {
  const { root, file, request } = setup(t);
  const normal = await connect(t, root, { allowWrite: true });
  assert.ok(!normal.tools.has('orbit_preview'));
  const { call } = await connect(t, root, { orbitPreview: true, allowWrite: true });
  const { data } = (await call('orbit_preview', { target, ...request })).structuredContent;
  const { apply, patch, sheetRevision, selection } = data;
  const manual = await call('control_preview', { target, request: { sheetRevision, selection } });
  assert.deepEqual(manual.structuredContent.data.apply, apply);
  writeFileSync(file, source + '// later edit\n');
  const stale = await call('control_apply', apply);
  assert.equal(stale.structuredContent.diagnostics[0].code, 'RG411');
  assert.equal(readFileSync(file, 'utf8'), source + '// later edit\n');
  writeFileSync(file, source);
  const result = await call('control_apply', apply);
  assert.equal(result.structuredContent.data.fingerprint, apply.previewFingerprint);
  assert.equal(readFileSync(file, 'utf8'), source.slice(0, patch.offset) + patch.after + source.slice(patch.offset + patch.before.length));
});

test('orbit checks use the same cancellable inspection slot', async t => {
  const { root, request } = setup(t);
  const worker = inspectionWorker(root);
  t.after(() => worker.close());
  const cancel = new AbortController();
  const checking = worker.orbit({ target, ...request }, cancel.signal);
  await assert.rejects(worker.inspect({ target }), { code: 'RG410' });
  cancel.abort();
  await assert.rejects(checking, /cancelled/);
});
