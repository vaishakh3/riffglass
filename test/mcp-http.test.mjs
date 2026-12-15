import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
const enabled = process.env.RIFFGLASS_MCP_HTTP_TEST === '1';
const modern = { pin: '2026-07-28' };

async function launch(t, { token, flags = [] } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'riffglass-mcp-http-'));
  execFileSync(process.execPath, [cli, 'init', directory, '--template', 'stage']);
  const env = { ...process.env };
  if (token === undefined) delete env.RIFFGLASS_MCP_TOKEN;
  else env.RIFFGLASS_MCP_TOKEN = token;
  const child = spawn(process.execPath, [cli, 'mcp', '--transport', 'http', '--project', directory, '--json', ...flags], {
    env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const exited = once(child, 'exit');
  t.after(async () => {
    child.kill('SIGTERM');
    await exited;
    rmSync(directory, { recursive: true, force: true });
  });
  const stdout = createInterface({ input: child.stdout });
  const [line] = await Promise.race([
    once(stdout, 'line'),
    exited.then(([code]) => { throw new Error(`MCP HTTP exited before binding with code ${code}.`); }),
  ]);
  stdout.close();
  return { configuration: JSON.parse(line), directory };
}

async function connect(t, endpoint, authorization, mode) {
  const client = new Client({ name: 'riffglass-http-conformance', version: '1.0.0' }, { versionNegotiation: { mode } });
  const transport = new StreamableHTTPClientTransport(new URL(endpoint), {
    requestInit: { headers: { Authorization: authorization } },
  });
  t.after(() => client.close());
  await client.connect(transport);
  const call = (name, args = {}, options) => client.callTool({ name: 'riffglass_' + name, arguments: args }, options);
  const success = async (name, args, options) => {
    const response = await call(name, args, options);
    assert.equal(response.structuredContent?.ok, true, JSON.stringify(response));
    return response.structuredContent.data;
  };
  return { client, call, success };
}

async function post(endpoint, headers, body = '{}') {
  const response = await fetch(endpoint, {
    method: 'POST', headers: { Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json', ...headers }, body,
  });
  await response.arrayBuffer();
  return { status: response.status, cache: response.headers.get('cache-control') };
}

function statusAtSpoofedHost(endpoint, authorization) {
  return new Promise((resolve, reject) => {
    const outgoing = request(endpoint, {
      method: 'POST', headers: { Host: 'example.invalid', Authorization: authorization },
    }, response => {
      response.resume();
      resolve(response.statusCode);
    });
    outgoing.on('error', reject);
    outgoing.end();
  });
}

test('protects a loopback HTTP endpoint and serves both MCP protocol eras read-only', { skip: !enabled, timeout: 15_000 }, async t => {
  const { configuration, directory } = await launch(t);
  const input = join(directory, 'legacy.rgsave');
  copyFileSync(new URL('./fixtures/docking-bay-v1.rgsave', import.meta.url), input);
  const legacySave = readFileSync(input);
  const { url, headers } = configuration;
  const endpoint = new URL(url);
  assert.equal(endpoint.hostname, '127.0.0.1');
  assert.equal(endpoint.pathname, '/mcp');
  assert.ok(/^Bearer [\w-]{43}$/.test(headers.Authorization));
  assert.equal((await post(url, {})).status, 401);
  assert.equal((await post(url, { Authorization: 'Bearer incorrect' })).status, 401);
  assert.equal((await post(url, { ...headers, Origin: 'https://unrelated.example' })).status, 403);
  assert.equal(await statusAtSpoofedHost(url, headers.Authorization), 403);
  assert.equal((await post(endpoint.origin, headers)).status, 404);
  assert.equal((await post(url, headers, JSON.stringify('x'.repeat(2 * 1024 * 1024)))).status, 413);
  assert.equal((await post(url, {})).cache, 'no-store');

  for (const [mode, era] of [[modern, 'modern'], ['legacy', 'legacy']]) {
    const { client, call, success } = await connect(t, url, headers.Authorization, mode);
    assert.equal(client.getProtocolEra(), era);
    const { tools } = await client.listTools();
    assert.ok(tools.some(tool => tool.name === 'riffglass_preview_frame'));
    assert.ok(tools.every(tool => tool.annotations.readOnlyHint));
    const project = await success('project');
    assert.equal(project.name, 'Stage Workshop');
    assert.deepEqual(project.capabilities, { applySource: false, runJobs: false, webglJobs: false });
    const batch = await success('batch_preflight', { spec: {
      format: 'riffglass.batch/1', id: 'signal', variants: [
        { id: 'film', target: 'KineticSignal', expect: { duration: '5', captions: ['KINETIC SIGNAL'] } },
      ],
    } });
    assert.equal(batch.status, 'ready');
    assert.equal(batch.variants[0].actual.frames, 150);
    const manifest = await client.readResource({ uri: 'riffglass://project/manifest' });
    assert.equal(JSON.parse(manifest.contents[0].text).entry, 'main.rg');
    const checked = await success('check', { target: 'DockingBay' });
    assert.deepEqual(checked.save, { version: 2, migrations: [{ from: 1, to: 2, handler: 'main.rg#upgradeDockSave' }] });
    const migrated = await success('save_migration_preview', { target: 'DockingBay', path: 'legacy.rgsave' });
    assert.deepEqual([migrated.fromVersion, migrated.toVersion, migrated.tick, migrated.schemaChanged, migrated.output],
      [1, 2, 3, true, undefined]);
    const escape = await call('save_migration_preview', { target: 'DockingBay', path: '../legacy.rgsave' });
    assert.equal(escape.structuredContent.diagnostics[0].code, 'RG401');
    assert.deepEqual(readFileSync(input), legacySave);
    const { controls: [knob], fingerprint } = await success('check', { target: 'SignalBroadcast' });
    const sheet = await call('inspect', { target: 'SignalBroadcast', frames: [120], size: '128x72', fingerprint });
    assert.equal(sheet.structuredContent.data.tiles[0].frame, 120);
    assert.equal(sheet.content[1].mimeType, 'image/png');
    const proposed = { target: 'SignalBroadcast', id: knob.id, expectedSha256: knob.sha256, value: 6.4, fingerprint };
    const preview = await call('control_preview', { ...proposed, frame: 120 });
    assert.equal(preview.structuredContent.data.patch.after, '6.4m');
    assert.equal(preview.content[1].mimeType, 'image/png');
    assert.ok(!tools.some(tool => tool.name === 'riffglass_control_apply'));
  }
});

test('shares capture and verified assets across HTTP clients and streams job progress', { skip: !enabled, timeout: 20_000 }, async t => {
  const token = randomBytes(32).toString('base64url');
  const { configuration, directory } = await launch(t, { token, flags: ['--allow-write', '--allow-jobs'] });
  assert.deepEqual(Object.keys(configuration).sort(), ['tokenEnv', 'url']);
  assert.equal(configuration.tokenEnv, 'RIFFGLASS_MCP_TOKEN');
  const authorization = 'Bearer ' + token;
  const editor = await connect(t, configuration.url, authorization, modern);
  const monitor = await connect(t, configuration.url, authorization, 'legacy');
  const current = await editor.success('source_read', { path: 'main.rg' });
  const proposal = { path: current.path, expectedSha256: current.sha256, text: current.text + '\n// HTTP edit\n' };
  assert.equal((await editor.success('edit_apply', proposal)).applied, true);
  assert.match(readFileSync(join(directory, current.path), 'utf8'), /HTTP edit/);
  assert.equal((await monitor.call('edit_apply', proposal)).structuredContent.diagnostics[0].code, 'RG411');
  const gpu = await editor.call('job_start', { operation: { kind: 'render', target: 'KineticSignal', renderer: 'webgl' } });
  assert.equal(gpu.structuredContent.diagnostics[0].code, 'RG414');
  const game = await editor.success('check', { target: 'DockingBay' });
  assert.deepEqual(game.sounds.map(({ id }) => id).sort(), ['main.rg#DockLock', 'main.rg#DockPower']);
  assert.deepEqual(game.collisionWorlds.toSorted((a, b) => a.id.localeCompare(b.id)), [
    { id: 'main.rg#closedBay', solids: 9, sensors: 2, layers: [1, 4] },
    { id: 'main.rg#openBay', solids: 8, sensors: 2, layers: [1, 4] },
  ]);
  const { controls: [knob], fingerprint } = await editor.success('check', { target: 'SignalBroadcast' });
  const proposed = { target: 'SignalBroadcast', id: knob.id, expectedSha256: knob.sha256, value: 6.4, fingerprint };
  assert.equal((await editor.success('control_apply', proposed)).applied, true);
  assert.match(readFileSync(join(directory, current.path), 'utf8'), /control\(6\.4m/);
  assert.equal((await monitor.call('control_apply', { ...proposed, fingerprint: undefined })).structuredContent.diagnostics[0].code, 'RG411');

  const queued = await monitor.success('job_start', { operation: { kind: 'capture', target: 'DockingBay', input: 'solve.json' } });
  const progress = [];
  const job = await editor.success('job_wait', { id: queued.id, waitMs: 5000 }, {
    onprogress: value => progress.push(value.progress),
  });
  assert.deepEqual(progress, [0, 1]);
  assert.equal(job.status, 'succeeded');
  const take = job.artifacts.find(file => file.path === 'takes/final.take');
  assert.ok(take.uri);
  const saved = await monitor.client.readResource({ uri: take.uri });
  const baked = JSON.parse(saved.contents[0].text);
  assert.equal(baked.events.find(event => event.id.endsWith('#ModuleDocked')).tick, 11);
  assert.equal(baked.audio.cues.find(cue => cue.id.endsWith('#DockLock')).tick, 11);
  const film = await editor.success('check', { target: 'DockReview' });
  assert.equal(film.audio.find(cue => cue.sound === 'main.rg#DockLock').start, '1/2');
  const preview = await editor.call('preview_frame', { target: 'DockReview', frame: 12, width: 160, height: 90 });
  assert.equal(preview.structuredContent.data.time, '1/2');
  assert.equal(Buffer.from(preview.content[1].data, 'base64').subarray(1, 4).toString(), 'PNG');
});

test('focused authoring remains read-only across HTTP handshakes', { skip: !enabled, timeout: 20_000 }, async t => {
  const { configuration: { url, headers } } = await launch(t, { flags: ['--authoring'] });
  assert.equal((await post(url, {})).status, 401);
  for (const mode of [modern, 'legacy']) {
    const { client, success } = await connect(t, url, headers.Authorization, mode);
    const names = (await client.listTools()).tools.map(t => t.name);
    assert.ok(names.includes('riffglass_patch_preview'));
    assert.ok(!names.includes('riffglass_job_start'));
    assert.ok(!names.includes('riffglass_patch_apply'));
    const { capabilities } = await success('project');
    assert.equal(capabilities.applySource, false);
    assert.equal(capabilities.runJobs, false);
    assert.match((await success('reference', { query: 'plan' })).guide, /model.glb/);
    const check = await success('check', { target: 'DockingBay' });
    assert.equal(check.declarations, undefined);
    assert.equal(check.type, 'Game');
    assert.ok(check.stage.tickRate);
  }
});

test('read-only sheets pin a typed preview across two HTTP clients', { skip: !enabled, timeout: 20_000 }, async t => {
  const { configuration: { url, headers }, directory } = await launch(t, { flags: ['--authoring', '--control-sheet'] });
  const target = 'SignalScope';
  const file = join(directory, 'main.rg');
  const before = readFileSync(file, 'utf8');
  const reader = await connect(t, url, headers.Authorization, 'legacy');
  const editor = await connect(t, url, headers.Authorization, modern);
  const { rows, sheetRevision } = await reader.success('check', { target, sheet: true });
  const id = rows.find(([key]) => key.endsWith('#nearHeight'))[0];
  const request = { sheetRevision, selection: [id, 6] };
  const keep = await editor.success('control_preview', { target, request: { ...request, preserveTargets: ['KineticSignal'] } });
  assert.equal(keep.status, 'declined');
  const draft = await editor.success('control_preview', { target, request });
  assert.equal(draft.status, 'proposed');
  assert.deepEqual([draft.patch.before, draft.patch.after], ['5.3m', '6m']);
  assert.deepEqual(draft.affectedTargets.sort(), ['KineticSignal', 'SignalBroadcast', 'SignalScope']);
  assert.equal((await editor.client.listTools()).tools.some(t => t.name === 'riffglass_control_apply'), false);
  assert.equal(readFileSync(file, 'utf8'), before);
});
