import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { png } from '../src/artifacts.mjs';

const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
const modern = { pin: '2026-07-28' };

function workspace(t, template = 'rover-rally') {
  const directory = mkdtempSync(join(tmpdir(), 'riffglass-mcp-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  execFileSync(process.execPath, [cli, 'init', directory, '--template', template]);
  return directory;
}

async function connect(mode, directory, ...options) {
  const transport = new StdioClientTransport({
    command: process.execPath, args: [cli, 'mcp', '--project', directory, ...options], stderr: 'pipe',
    // The SDK filters env by default. Keep media staging on the test volume
    // even when the system temp directory is read-only.
    env: { TMPDIR: tmpdir() },
  });
  const client = new Client({ name: 'riffglass-conformance', version: '1.0.0' }, { versionNegotiation: { mode } });
  await client.connect(transport);
  const call = (suffix, args = {}, requestOptions) => client.callTool({ name: 'riffglass_' + suffix, arguments: args }, requestOptions);
  async function success(suffix, args, requestOptions) {
    const response = await call(suffix, args, requestOptions);
    assert.equal(Boolean(response.isError), false, JSON.stringify(response));
    assert.equal(response.structuredContent.ok, true);
    return response.structuredContent.data;
  }
  return { client, call, success, close: () => client.close() };
}

async function eventually(read, description) {
  const deadline = Date.now() + 12_000;
  while (Date.now() < deadline) {
    const value = await read();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 15));
  }
  assert.fail(description);
}

// job_wait may legally return an active job. Keep each request bounded and
// require the caller's exact terminal state and artifacts after the loop.
async function terminalJob(success, id) {
  const deadline = Date.now() + 35_000;
  let job;
  do {
    job = await success('job_wait', { id, waitMs: 2500 });
    if (!['queued', 'running', 'cancelling'].includes(job.status)) return job;
  } while (Date.now() < deadline);
  assert.fail(`job ${id} still ${job.status} at the polling deadline`);
}

function terminate(pid) {
  assert.ok(Number.isInteger(pid) && pid > 1 && pid !== process.pid);
  try { process.kill(pid, 'SIGKILL'); }
  catch (error) { if (error.code !== 'ESRCH') throw error; }
}

test('serves both MCP protocol eras with read-only discovery, resources and prompts', async t => {
  const directory = workspace(t);
  for (const [mode, era] of [['legacy', 'legacy'], [modern, 'modern']]) {
    const { client, call, success, close } = await connect(mode, directory);
    try {
      assert.equal(client.getProtocolEra(), era);
      const { tools } = await client.listTools();
      assert.ok(tools.every(tool => tool.annotations.readOnlyHint));
      assert.ok(tools.every(tool => tool.inputSchema.type === 'object' && tool.outputSchema.type === 'object'));
      assert.ok(!tools.some(tool => tool.name === 'riffglass_edit_apply'));
      assert.ok(!tools.some(tool => tool.name === 'riffglass_job_start'));
      assert.ok(!tools.some(tool => tool.name === 'riffglass_job_resume'));
      const project = await success('project');
      assert.deepEqual(project.capabilities, { applySource: false, runJobs: false, webglJobs: false });
      assert.ok(project.targets.some(target => target.name === 'TimeTrial3D'));
      assert.ok(project.files.some(file => file.path === 'kit.rg' && /^[a-f0-9]{64}$/.test(file.sha256)));
      const quick = await client.readResource({ uri: 'riffglass://language/start' });
      const compact = await success('reference', { compact: true });
      assert.equal(quick.contents[0].text, compact.guide);
      assert.match(compact.guide, /rotation = "unwrapped"/);
      const { signatures } = await success('reference', { compact: true, query: 'poseKey' });
      assert.equal(signatures.length, 1);
      assert.match(signatures[0], /at:Point3,yaw:Angle=0deg/);
      const reference = await client.readResource({ uri: 'riffglass://language/reference' });
      assert.match(reference.contents[0].text, /Riffglass/);
      const manifest = await client.readResource({ uri: 'riffglass://project/manifest' });
      assert.equal(JSON.parse(manifest.contents[0].text).entry, 'main.rg');
      const source = await client.readResource({ uri: 'riffglass://project/source/main.rg' });
      assert.match(source.contents[0].text, /CheckpointShot/);
      const prompt = await client.getPrompt({ name: 'riffglass_edit_workflow', arguments: { target: 'Scout' } });
      assert.match(prompt.messages[0].content.text, /Preflight Riffglass target Scout/);
      const checked = await success('check', { target: 'TimeTrial3D' });
      assert.equal(checked.type, 'Game');
      assert.ok(checked.declarations.some(declaration => declaration.kind === 'event'));
      assert.ok(checked.controls.some(control => control.id === 'main.rg#wheelRadius'));
      const missing = await call('check', { target: 'CheckpointShot' });
      assert.equal(missing.isError, true);
      assert.equal(missing.structuredContent.diagnostics[0].code, 'RG402');
      const escape = await call('source_read', { path: '../outside.rg' });
      assert.equal(escape.isError, true);
      assert.equal(escape.structuredContent.diagnostics[0].code, 'RG401');
    } finally {
      await close();
    }
  }
});

test('previews checked edits without writes and rejects stale or invalid replacements', async t => {
  const directory = workspace(t);
  const { call, success, close } = await connect(modern, directory, '--allow-write');
  try {
    const current = await success('source_read', { path: 'main.rg' });
    const proposed = { path: current.path, expectedSha256: current.sha256,
      text: current.text.replace('wheelRadius: Length = control(0.29m,', 'wheelRadius: Length = control(0.39m,') };
    assert.deepEqual(await success('fixes', {}), { fixes: [] });
    // The reference is a tool as well as a resource, for hosts whose model can only call tools.
    const topics = (await success('reference', {})).topics;
    assert.ok(topics.some(entry => entry.topic === 'Tilemaps' && entry.document === 'language.md'));
    assert.ok((await success('reference', {})).examples.includes('lamp-post.rg'));
    assert.match((await success('reference', { example: 'lamp-post' })).text, /revolve\(/);
    assert.equal((await call('reference', { example: 'nothing' })).structuredContent.diagnostics[0].code, 'RG404');
    const tilemaps = await success('reference', { query: 'tilemap' });
    assert.equal(tilemaps.sections[0].topic, 'Tilemaps');
    assert.match(tilemaps.sections[0].text, /tilemap\(/);
    assert.ok(tilemaps.sections.reduce((sum, section) => sum + section.text.length, 0) < 30_000);
    assert.deepEqual((await success('reference', { query: 'zzzqqq' })).sections, []);
    // A wrong call says what the function takes.
    const short = await call('edit_preview', { path: current.path, expectedSha256: current.sha256,
      text: current.text.replace('const Scout = scout(radius = wheelRadius)', 'const Scout = scout(radius = wheelRadius, wheels = 4)') });
    assert.equal(short.structuredContent.diagnostics[0].code, 'RG206');
    assert.equal(short.structuredContent.diagnostics[0].context.actual, 'wheels');
    assert.equal(short.structuredContent.diagnostics[0].context.call, 'scout');
    const missing = await success('fixes', { draft: { path: 'main.rg', text: 'const A = poseKey(0s, yaw = 12deg)' } });
    assert.equal(missing.diagnostic.context.parameter, 'at');
    assert.deepEqual(missing.fixes.map(fix => [fix.replacement, fix.intent]), [[', at = point3(0m, 0m, 0m)', 'review']]);
    assert.match(short.structuredContent.diagnostics[0].notes[0], /^Takes \(radius: Length/);
    const misspelled = await success('fixes', { draft: { path: 'main.rg', text: current.text.replace('const Scout = scout(radius = wheelRadius)', 'const Scout = scout(radius = wheelRadus)') } });
    assert.equal(misspelled.diagnostic.code, 'RG205');
    assert.deepEqual(misspelled.fixes.map(fix => [fix.title, fix.path, fix.line, fix.remaining]), [['Replace wheelRadus with wheelRadius', 'main.rg', 6, undefined]]);
    const preview = await success('edit_preview', proposed);
    assert.equal(preview.applied, false);
    assert.equal(preview.reachable, true);
    assert.equal(readFileSync(join(directory, 'main.rg'), 'utf8'), current.text);
    const bad = await call('edit_apply', { ...proposed, text: proposed.text.replace('control(0.39m,', 'control(2s,') });
    assert.equal(bad.isError, true);
    assert.equal(bad.structuredContent.diagnostics[0].code, 'RG204');
    assert.equal(bad.structuredContent.diagnostics[0].location.file, 'main.rg');
    assert.equal(readFileSync(join(directory, 'main.rg'), 'utf8'), current.text);
    const applied = await success('edit_apply', proposed);
    assert.equal(applied.applied, true);
    assert.equal(applied.sha256, preview.sha256);
    assert.match(readFileSync(join(directory, 'main.rg'), 'utf8'), /wheelRadius: Length = control\(0.39m/);
    const stale = await call('edit_apply', proposed);
    assert.equal(stale.structuredContent.diagnostics[0].code, 'RG411');
    const module = await success('edit_apply', { path: 'kit/colors.rg', text: 'pub const accent = "#caff69"\n', expectedSha256: null });
    assert.equal(module.reachable, false);
    assert.match(readFileSync(join(directory, 'kit/colors.rg'), 'utf8'), /accent/);
    if (process.platform !== 'win32') {
      symlinkSync('riffglass.json', join(directory, 'manifest.rg'));
      assert.equal((await call('source_read', { path: 'manifest.rg' })).structuredContent.diagnostics[0].code, 'RG401');
    }
  } finally {
    await close();
  }
});

test('read-only MCP can return a revision-pinned multi-angle PNG with geometry measurements', async t => {
  const directory = workspace(t, 'asset'), target = 'CreekCrossing';
  for (const args of [[], ['--authoring']]) {
    const { call, success, close } = await connect(modern, directory, ...args);
    try {
      const { fingerprint } = await success('check', { target });
      const views = ['quarter', 'right', 'back'];
      const request = { target, fingerprint, views, size: '144x96' };
      const response = await call('inspect', request);
      assert.equal(response.structuredContent.ok, true, response.content[0].text);
      const data = response.structuredContent.data;
      assert.equal(data.fingerprint, fingerprint);
      assert.deepEqual(data.tiles.map(t => t.view), views);
      assert.ok(data.triangles > 0 && data.distinctImages > 1);
      const image = response.content.find(it => it.type === 'image');
      assert.equal(image.mimeType, 'image/png');
      const bytes = Buffer.from(image.data, 'base64');
      assert.equal(createHash('sha256').update(bytes).digest('hex'), data.sha256);
      assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [data.width, data.height]);
      const stale = await call('inspect', { ...request, fingerprint: '0'.repeat(64) });
      assert.equal(stale.structuredContent.diagnostics[0].code, 'RG426');
      assert.ok(!stale.content.some(it => it.type === 'image'));
      assert.equal(existsSync(join(directory, 'build')), false);
    } finally { await close(); }
  }
});

test('read-only MCP inspects unsaved film and model sheets and a writer applies the exact reviewed result', async t => {
  const directory = workspace(t, 'asset');
  const reader = await connect(modern, directory, '--authoring');
  const writer = await connect('legacy', directory, '--allow-write');
  try {
    const original = await reader.success('source_read', { path: 'main.rg' });
    const base = { parts: [{ id: 'a', shape: 'box', at: [0, 0, 0], size: [1, 1, 1], color: '#225599' }] };
    const draft = { mode: 'plan', path: original.path, text: JSON.stringify(base), expectedSha256: original.sha256 };
    const film = await reader.success('inspect', { target: 'Film', frames: [0, 8], draft, subject: 'product' });
    const model = await reader.success('inspect', { target: 'Model', views: ['quarter'], draft });
    assert.deepEqual(film.draft, model.draft);
    assert.equal(film.draft.applied, false);
    assert.deepEqual(model.parts, ['a']);
    assert.equal(film.subjectPoses, 2);
    assert.ok(!existsSync(join(directory, 'build')));
    const wrong = await writer.call('patch_apply', { ...draft, target: 'Model', previewFingerprint: film.fingerprint });
    assert.equal(wrong.structuredContent.diagnostics[0].code, 'RG426');
    assert.equal(readFileSync(join(directory, original.path), 'utf8'), original.text);
    const saved = await writer.success('patch_apply', { ...draft, target: 'Film', previewFingerprint: film.fingerprint });
    assert.equal(saved.sha256, film.draft.sha256);
    assert.equal(saved.fingerprint, film.fingerprint);
    const stale = await reader.call('inspect', { target: 'Film', frames: [8], draft });
    assert.equal(stale.structuredContent.diagnostics[0].code, 'RG411');
    assert.equal(stale.structuredContent.diagnostics[0].context.currentSha256, saved.sha256);
    // The writer creates a lease directory. No preview or artifact is saved.
    assert.deepEqual(readdirSync(join(directory, 'build')), ['_mcp-jobs']);
  } finally { await Promise.all([reader.close(), writer.close()]); }
});

test('checks, regenerates, and builds a bridge variant through MCP', async t => {
  const directory = workspace(t, 'asset');
  const { success, close } = await connect(modern, directory, '--allow-write', '--allow-jobs');
  const target = 'CreekCrossing';
  try {
    const checked = await success('check', { target });
    const span = checked.controls.find(control => control.id === 'main.rg#creekSpan');
    const argument = { target, id: span.id, value: 7, expectedSha256: span.sha256, fingerprint: checked.fingerprint };
    const draft = await success('control_preview', { ...argument, frame: 0 });
    assert.equal(draft.patch.after, '7m');
    const { sha256, ...picture } = draft.picture;
    assert.match(sha256, /^[a-f0-9]{64}$/);
    assert.deepEqual(picture, { target, frame: 0, time: '0', width: 480, height: 270 });
    assert.equal((await success('control_apply', argument)).applied, true);
    const changed = await success('check', { target });
    assert.deepEqual(changed.asset.parts, checked.asset.parts);
    assert.deepEqual(changed.asset.bounds[2], [-3.5, 3.5]);
    const job = await success('job_start', { operation: { kind: 'build', target } });
    const result = await success('job_wait', { id: job.id });
    assert.equal(result.status, 'succeeded');
    assert.equal(result.result[0].fingerprint, changed.fingerprint);
  } finally { await close(); }
});

test('estimates a sampled delivery read-only and runs the same frame plan through an MCP job', async t => {
  const directory = workspace(t, 'motion');
  const request = { target: 'OrbitStudy', frame: 12, preset: 'proxy', temporal: 4, spatial: 2, shutter: 180 };
  const inspector = await connect(modern, directory);
  let estimate;
  try {
    const listed = (await inspector.client.listTools()).tools.find(tool => tool.name === 'riffglass_render_estimate');
    assert.equal(listed.annotations.readOnlyHint, true);
    const { fingerprint } = await inspector.success('check', { target: request.target });
    estimate = await inspector.success('render_estimate', { ...request, fingerprint });
    assert.deepEqual(estimate.work, { frames: 1, subframes: 4, rasterPixels: 2_073_600, rgbaBytes: 518_400 });
    const dense = await inspector.success('render_estimate', { ...request, temporal: 32 });
    assert.equal(dense.work.subframes, 32);
    assert.equal(dense.work.rasterPixels, 16_588_800);
    assert.equal((await inspector.call('render_estimate', { ...request, temporal: 33 })).isError, true);
    assert.equal(estimate.fingerprint, fingerprint);
    assert.equal(existsSync(join(directory, 'build')), false);
    const stale = await inspector.call('render_estimate', { ...request, fingerprint: '0'.repeat(64) });
    assert.equal(stale.structuredContent.diagnostics[0].code, 'RG411');
  } finally { await inspector.close(); }
  const author = await connect('legacy', directory, '--allow-jobs');
  try {
    const { id } = await author.success('job_start', { operation: { kind: 'render', ...request } });
    const { result, status } = await eventually(async () => {
      const job = await author.success('job_wait', { id, waitMs: 500 });
      return !['queued', 'running'].includes(job.status) && job;
    }, 'the sampled delivery did not finish');
    assert.equal(status, 'succeeded');
    assert.deepEqual(result.quality, estimate.quality);
    assert.deepEqual(result.sampleTimes, estimate.sampleTimes);
    const png = readFileSync(join(directory, result.output));
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [480, 270]);
  } finally { await author.close(); }
});

test('inspects a nested mask and previews a feather change through read-only MCP', async t => {
  const directory = workspace(t, 'stage');
  const { success, close } = await connect(modern, directory);
  const target = 'SignalScope';
  try {
    const inspection = await success('check', { target });
    const mask = inspection.overlays[0].overlays[0].mask;
    assert.equal(mask.kind, 'ellipse');
    assert.equal(mask.feather, 0.025);
    const frame = 44;
    const preview = await success('preview_frame', { target, frame, width: 480, height: 270 });
    assert.deepEqual(preview.masks.map(({ kind }) => kind), ['ellipse', 'ellipse', 'polygon']);
    const control = inspection.controls.find(control => control.id === 'main.rg#scopeFeather');
    const next = await success('control_preview', {
      target, frame, id: control.id, value: 0.1, expectedSha256: control.sha256, fingerprint: inspection.fingerprint,
    });
    assert.equal(next.applied, false);
    assert.notEqual(next.picture.sha256, preview.sha256);
    assert.equal(next.picture.masks[1].feather, 0.1);
    assert.equal((await success('check', { target })).fingerprint, inspection.fingerprint);
    assert.equal(existsSync(join(directory, 'build')), false);
  } finally { await close(); }
});

const recoverySource = `const heading: String = control("RECOVERY", label = "Heading")
video Reel { sequence [card(heading, "RIFFGLASS", 410ms)] }
export Reel to "reel.mp4" at rate(30000, 1001)
`;
const recoveryOperation = { kind: 'render', target: 'Reel', size: '640x360', spatial: 2, temporal: 4 };

test('serializes separate MCP writers and honours cancellation from another session', { timeout: 60_000 }, async t => {
  // Step times are printed so a slow host shows where a hand-off between sessions waited.
  const began = performance.now();
  const steps = [];
  const mark = name => steps.push(`${name} ${Math.round(performance.now() - began)}`);
  t.after(() => t.diagnostic(`Hand-off steps (ms since start): ${steps.join(', ')}`));
  const directory = workspace(t, 'motion');
  writeFileSync(join(directory, 'main.rg'), recoverySource.replace('410ms', '12s'));
  const one = await connect(modern, directory, '--allow-jobs');
  const two = await connect('legacy', directory, '--allow-jobs', '--allow-write');
  mark('connected');
  try {
    const { id } = await one.success('job_start', { operation: { ...recoveryOperation, pngOnly: true } });
    assert.equal((await two.success('job_status', { id })).status, 'running');
    const queued = await two.success('job_start', { operation: { kind: 'render', target: 'Reel', frame: 0, size: '128x72' } });
    assert.equal(queued.status, 'queued');
    mark('queued');
    const source = await two.success('source_read', { path: 'main.rg' });
    const edit = await two.call('edit_apply', {
      path: source.path, expectedSha256: source.sha256, text: source.text.replace('RECOVERY', 'RENDER'),
    });
    assert.equal(edit.structuredContent.diagnostics[0].code, 'RG412');
    mark('edit refused');
    assert.equal((await two.success('job_cancel', { id })).status, 'cancelling');
    mark('cancel asked');
    const first = await two.success('job_wait', { id, waitMs: 5000 });
    mark(`first ${first.status}`);
    assert.equal(first.status, 'cancelled');
    assert.equal(first.resumable, true);
    const second = await one.success('job_wait', { id: queued.id, waitMs: 5000 });
    mark(`second ${second.status}`);
    assert.equal(second.status, 'succeeded');
    assert.equal(second.result.frame, 0);
    assert.equal(readFileSync(join(directory, 'main.rg'), 'utf8'), source.text);
  } finally {
    await Promise.all([one.close(), two.close()]);
    mark('closed');
  }
});

test('resumes a killed delivery with the same source and verified PNGs, and refuses a different revision', {
  skip: process.env.RIFFGLASS_MEDIA_TEST !== '1',
  timeout: 90_000,
}, async t => {
  const directory = workspace(t, 'motion');
  writeFileSync(join(directory, 'main.rg'), recoverySource);
  const before = await connect(modern, directory, '--allow-jobs', '--allow-gpu');
  const active = await before.success('job_start', { operation: recoveryOperation });
  const pending = await before.success('job_start', { operation: { kind: 'render', target: 'Reel', renderer: 'webgl', frame: 0 } });
  assert.equal(pending.status, 'queued');
  const store = join(directory, 'build', '_mcp-jobs');
  const owner = JSON.parse(readFileSync(join(store, active.id + '.json'))).owner;
  const worker = JSON.parse(readFileSync(join(store, active.id + '.json'))).worker;
  let ownerStopped = false;
  let workerStopped = false;
  t.after(() => {
    if (!workerStopped) terminate(worker);
    if (!ownerStopped) terminate(owner);
  });
  const checkpoint = await eventually(() => {
    const frames = join(directory, 'build', '_frames');
    if (!existsSync(frames)) return;
    for (const entry of readdirSync(frames, { withFileTypes: true })) {
      const path = join(frames, entry.name, 'frame-000000.png');
      if (entry.isDirectory() && existsSync(path + '.sha256')) return path;
    }
  }, 'The worker did not publish its first checkpoint.');
  if (process.platform !== 'win32') process.kill(worker, 'SIGSTOP');
  terminate(owner);
  ownerStopped = true;
  await before.close().catch(() => {});
  const after = await connect('legacy', directory, '--allow-jobs');
  try {
    if (process.platform !== 'win32') {
      assert.equal((await after.success('job_status', { id: active.id })).status, 'running');
      const stillOwned = await after.call('job_resume', { id: active.id });
      assert.equal(stillOwned.structuredContent.diagnostics[0].code, 'RG412');
    }
    terminate(worker);
    workerStopped = true;
    assert.equal(existsSync(join(directory, 'build', 'reel.640x360.aa2.t4-s180.mp4')), false);
    const interrupted = await after.success('job_wait', { id: active.id, waitMs: 5000 });
    assert.equal(interrupted.status, 'interrupted');
    assert.equal(interrupted.resumable, true);
    assert.equal((await after.success('job_status', { id: pending.id })).status, 'interrupted');
    const denied = await after.call('job_resume', { id: pending.id });
    assert.equal(denied.structuredContent.diagnostics[0].code, 'RG414');

    const firstBytes = readFileSync(checkpoint);
    const firstMtime = statSync(checkpoint).mtimeMs;
    const attempt = await after.success('job_resume', { id: active.id });
    assert.notEqual(attempt.id, active.id);
    assert.equal(attempt.retryOf, active.id);
    const recovered = await terminalJob(after.success, attempt.id);
    assert.equal(recovered.status, 'succeeded');
    assert.ok(recovered.result.reusedFrames >= 1);
    assert.deepEqual(readFileSync(checkpoint), firstBytes);
    assert.equal(statSync(checkpoint).mtimeMs, firstMtime);
    const video = join(directory, recovered.result.output);
    const { streams } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_streams', '-of', 'json', video]));
    assert.equal(streams[0].nb_read_frames, '13');
    assert.equal(streams[0].avg_frame_rate, '30000/1001');
    assert.equal(streams[1].sample_rate, '48000');
    assert.equal(readFileSync(join(directory, recovered.result.audio)).readUInt32LE(40) / 4, 19_680);
    const artifact = readFileSync(video);

    writeFileSync(join(directory, 'main.rg'), recoverySource.replace('RECOVERY', 'REVISED'));
    const stale = await after.success('job_resume', { id: active.id });
    const obsolete = await terminalJob(after.success, stale.id);
    assert.equal(obsolete.status, 'failed');
    assert.equal(obsolete.diagnostic.code, 'RG411');
    assert.deepEqual(readFileSync(video), artifact);
  } finally { await after.close(); }
});

test('drives a capture, previews an event frame, builds an asset and cancels a running render over MCP', async t => {
  const directory = workspace(t);
  const { client, call, success, close } = await connect('legacy', directory, '--allow-jobs');
  const start = operation => success('job_start', { operation });
  // A wait can return an active job on a busy machine. Check progress
  // notifications for the first request only, then poll until terminal.
  const wait = (id, requestOptions) => eventually(async () => {
    const job = await success('job_wait', { id, waitMs: 2500 }, requestOptions);
    requestOptions = undefined;
    return !['queued', 'running'].includes(job.status) && job;
  }, `job ${id} did not finish`);
  try {
    const gpu = await call('job_start', { operation: { kind: 'render', target: 'Trailer', renderer: 'webgl' } });
    assert.equal(gpu.structuredContent.diagnostics[0].code, 'RG414');
    const capture = await start({ kind: 'capture', target: 'TimeTrial3D' });
    const progress = [];
    const captured = await wait(capture.id, { onprogress: update => progress.push(update.progress) });
    assert.equal(captured.status, 'succeeded');
    assert.equal(captured.result.events, 5);
    // A rally game also takes a script of held keys: the template's run steers and boosts to the line at tick 400.
    const straightTake = readFileSync(join(directory, 'takes/final.take'), 'utf8');
    const driven = await wait((await start({ kind: 'capture', target: 'TimeTrial3D', input: 'drive.json' })).id);
    assert.deepEqual([driven.status, driven.result.finishTick, driven.result.events], ['succeeded', 400, 5]);
    const drivenTake = readFileSync(join(directory, 'takes/final.take'), 'utf8');
    assert.notEqual(drivenTake, straightTake);
    // A script with a key no game has, one that is not there, and one with a tick count beside it fail and leave the take alone.
    writeFileSync(join(directory, 'jump.json'), JSON.stringify({ commands: [{ ticks: 5, keys: ['jump'] }] }));
    for (const [operation, code] of [[{ input: 'jump.json' }, 'RG405'], [{ input: 'absent.json' }, 'RG402'], [{ input: 'drive.json', ticks: 90 }, 'RG405']]) {
      const refused = await wait((await start({ kind: 'capture', target: 'TimeTrial3D', ...operation })).id);
      assert.deepEqual([refused.status, refused.diagnostic.code], ['failed', code]);
    }
    // A path outside the project, or one that is not JSON, never becomes a job.
    const queued = (await success('job_list', {})).jobs.length;
    for (const input of ['../drive.json', '/etc/passwd.json', 'scripts/../../drive.json', '-drive.json', 'drive.txt']) {
      assert.equal((await call('job_start', { operation: { kind: 'capture', target: 'TimeTrial3D', input } })).isError, true, input);
    }
    assert.equal((await success('job_list', {})).jobs.length, queued);
    assert.equal(readFileSync(join(directory, 'takes/final.take'), 'utf8'), drivenTake);
    // The straight run again, which the rest of this test reads.
    assert.equal((await wait((await start({ kind: 'capture', target: 'TimeTrial3D' })).id)).status, 'succeeded');
    // The server sends the closing update before the result. This client hands notifications to a later microtask, so
    // when both arrive in one read it has already dropped the progress handler and the closing update is not delivered.
    assert.deepEqual(progress.slice(0, 1), [0]);
    assert.deepEqual(progress.slice(1), progress.length > 1 ? [1] : []);
    const timeline = await success('check', { target: 'CheckpointShot' });
    assert.equal(timeline.frames, 90);
    assert.deepEqual(timeline.segments, [{ kind: 'take', start: '0', end: '3', takeStart: '9/4', takeEnd: '21/4', speed: '1' }]);
    const refreshed = await success('check', { target: 'CheckpointRefresh' });
    assert.deepEqual(refreshed.inputs, timeline.inputs);
    assert.deepEqual(refreshed.segments[0].appearance, [
      { id: 'main.rg#TimeTrial3D/scout', name: 'Scout', channels: 'rally-root/1', rig: 'scout', sockets: ['roof'] },
    ]);
    assert.equal(refreshed.segments[0].cameraSocket, 'roof');
    const peaks = await success('audio_peaks', { target: 'CheckpointShot', bins: 60 });
    assert.equal(peaks.duration, '3');
    assert.equal(peaks.peaks.length, 60);
    assert.ok(peaks.peaks.slice(20, 24).some(([left, right]) => left === right && left > 0));
    const mixed = await wait((await start({ kind: 'render', target: 'CheckpointShot', audioOnly: true, range: [29, 32] })).id);
    assert.equal(mixed.status, 'succeeded');
    assert.deepEqual(mixed.result.sampleRange, [46_400, 51_200]);
    const wave = mixed.artifacts.find(file => file.path.endsWith('.wav'));
    const linked = await client.readResource({ uri: wave.uri });
    assert.equal(Buffer.from(linked.contents[0].blob, 'base64').subarray(0, 4).toString(), 'RIFF');
    const buildEntries = readdirSync(join(directory, 'build')).sort();
    const preview = await call('preview_frame', { target: 'CheckpointShot', frame: 30 });
    assert.equal(preview.structuredContent.data.time, '1');
    assert.equal(preview.content[1].mimeType, 'image/png');
    assert.equal(Buffer.from(preview.content[1].data, 'base64').subarray(1, 4).toString(), 'PNG');
    assert.deepEqual(readdirSync(join(directory, 'build')).sort(), buildEntries);
    const built = await wait((await start({ kind: 'build', target: 'Scout' })).id);
    assert.equal(built.status, 'succeeded');
    assert.equal(built.result[0].output, 'build/assets/scout.glb');
    const artifact = await client.readResource({ uri: built.artifacts[0].uri });
    assert.equal(artifact.contents[0].mimeType, 'model/gltf-binary');
    assert.equal(Buffer.from(artifact.contents[0].blob, 'base64').subarray(0, 4).toString(), 'glTF');
    writeFileSync(join(directory, built.artifacts[0].path), 'different artifact');
    await assert.rejects(client.readResource({ uri: built.artifacts[0].uri }));
    const render = await start({ kind: 'render', target: 'Trailer', size: '1920x1080', pngOnly: true });
    const cancelled = await success('job_cancel', { id: render.id });
    assert.ok(['cancelling', 'cancelled'].includes(cancelled.status));
    assert.equal((await wait(render.id)).status, 'cancelled');
    const next = await wait((await start({ kind: 'replay', target: 'TimeTrial3D', path: captured.result.replay })).id);
    assert.equal(next.status, 'succeeded');
    assert.equal(next.result.ticks, 540);
  } finally {
    await close();
  }
});

test('meters and delivers a named effects stem for a recorded game through MCP', async t => {
  const directory = workspace(t, 'stage');
  const { client, call, success, close } = await connect(modern, directory, '--allow-jobs');
  try {
    const recording = await success('job_start', { operation: { kind: 'capture', target: 'DockingBay', input: 'solve.json', compact: true } });
    assert.equal((await terminalJob(success, recording.id)).status, 'succeeded');
    assert.equal(JSON.parse(readFileSync(join(directory, 'takes/final.take'))).format, 'riffglass.stage-take/3');
    const target = 'DockReview';
    const { fingerprint, audioBuses } = await success('check', { target });
    assert.deepEqual(audioBuses, [{ name: 'effects', gain: 1, pan: 0 }]);
    const early = await success('audio_meter', { target, bus: 'effects', startSample: 0, sampleCount: 24000, fingerprint });
    assert.deepEqual(early.sampleRange, [0, 24000]);
    assert.deepEqual(early.clippedSamples, [0, 0]);
    const active = await success('audio_meter', { target, bus: 'effects', startSample: 24000, sampleCount: 12000, fingerprint });
    assert.deepEqual(active.sampleRange, [24000, 36000]);
    assert.ok(active.samplePeak.every(level => level > 0));
    const waveform = await success('audio_peaks', { target, bus: 'effects', bins: 32 });
    assert.ok(waveform.peaks.some(pair => pair.some(level => level > 0)));
    assert.equal((await call('audio_meter', { target, bus: 'unknown' })).structuredContent.diagnostics[0].code, 'RG440');
    const delivery = await success('job_start', { operation: {
      kind: 'render', target, audioOnly: true, stems: true, range: [12, 18],
    } });
    const result = await terminalJob(success, delivery.id);
    assert.equal(result.status, 'succeeded');
    assert.deepEqual(result.result.mix.sampleRange, active.sampleRange);
    assert.deepEqual(result.result.meters.stems.effects.samplePeak, active.samplePeak);
    const stem = result.artifacts.find(artifact => artifact.path === result.result.stems.effects);
    assert.equal(stem.mimeType, 'audio/wav');
    const bytes = await client.readResource({ uri: stem.uri });
    assert.deepEqual(Buffer.from(bytes.contents[0].blob, 'base64'), readFileSync(join(directory, result.result.audio)));
    const levelled = await terminalJob(success, (await success('job_start', { operation: {
      kind: 'render', target, audioOnly: true, loudness: -30,
    } })).id);
    assert.equal(levelled.status, 'succeeded');
    assert.equal(levelled.result.meters.loudness.targetLufs, -30);
    assert.equal(typeof levelled.result.meters.loudness.gainDb, 'number');
    assert.equal((await call('job_start', { operation: { kind: 'render', target, audioOnly: true, loudness: -3 } })).isError, true);
  } finally { await close(); }
});

test('scaffolds a standalone motion project from an empty selected MCP workspace', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'riffglass-mcp-empty-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const { success, call, close } = await connect(modern, directory, '--allow-write');
  try {
    assert.equal((await call('project')).structuredContent.diagnostics[0].code, 'RG402');
    await success('initialize', { template: 'motion' });
    const motion = await success('check', { target: 'OrbitStudy' });
    assert.equal(motion.duration, '15');
    assert.equal(motion.frames, 450);
    assert.deepEqual(motion.segments.map(segment => segment.kind), ['card', 'showcase', 'showcase', 'card']);
    assert.equal((await call('initialize', { template: 'asset' })).structuredContent.diagnostics[0].code, 'RG401');
  } finally {
    await close();
  }
});

test('builds and captures a code-defined grid game entirely through MCP', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'riffglass-mcp-grid-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const { success, call, close } = await connect(modern, directory, '--allow-write', '--allow-jobs');
  try {
    await success('initialize', { template: 'game' });
    const checked = await success('check', { target: 'Switchyard' });
    assert.equal(checked.grid.step, 'main.rg#advance');
    const job = await success('job_start', { operation: { kind: 'capture', target: 'Switchyard', input: 'solve.json' } });
    const done = await success('job_wait', { id: job.id });
    assert.equal(done.status, 'succeeded');
    assert.equal(done.result.events, 2);
    const edit = await success('check', { target: 'GateCut' });
    assert.equal(edit.frames, 60);
    const preview = await call('preview_frame', { target: 'GateCut', frame: 15 });
    assert.equal(preview.structuredContent.data.time, '1/2');
    assert.equal(preview.content[1].mimeType, 'image/png');
  } finally {
    await close();
  }
});

test('imports a still and numbered sequence, checks their pins and previews through MCP', {
  skip: process.env.RIFFGLASS_MEDIA_TEST !== '1',
}, async t => {
  const directory = workspace(t);
  const pixels = Uint8Array.from([15, 220, 180, 128]);
  writeFileSync(join(directory, 'slate.png'), png({ width: 1, height: 1, pixels }));
  writeFileSync(join(directory, 'art-001.png'), png({ width: 1, height: 1, pixels }));
  writeFileSync(join(directory, 'art-002.png'), png({ width: 1, height: 1, pixels: Uint8Array.from([200, 15, 50, 140]) }));
  const { client, success, close } = await connect(modern, directory, '--allow-jobs', '--allow-write');
  let sequenceJob;
  try {
    const job = await success('job_start', { operation: { kind: 'ingest', path: 'slate.png' } });
    const imported = await success('job_wait', { id: job.id });
    assert.equal(imported.status, 'succeeded', JSON.stringify(imported.diagnostic));
    const { output, sha256 } = imported.result;
    assert.equal(imported.artifacts[0].mimeType, 'application/octet-stream');
    const object = await client.readResource({ uri: imported.artifacts[0].uri });
    assert.deepEqual(Buffer.from(object.contents[0].blob, 'base64'), readFileSync(join(directory, output)));
    const queued = await success('job_start', { operation: {
      kind: 'ingest-sequence', pattern: 'art-%03d.png', first: 1, count: 2, rate: '24000/1001',
    } });
    sequenceJob = await success('job_wait', { id: queued.id });
    assert.equal(sequenceJob.status, 'succeeded', JSON.stringify(sequenceJob.diagnostic));
    const sequenceMedia = sequenceJob.result;
    assert.equal(sequenceMedia.rate, '24000/1001');
    const source = await success('source_read', { path: 'main.rg' });
    const text = `input slate: Media = mediaFile("${output}")
input animation: Media = mediaFile("${sequenceMedia.output}")
video Slate { sequence [still(slate, duration = 1s)] }
video Art { sequence [imageSequence(animation)] }
export Slate to "slate.mp4" at 30fps
export Art to "art.mp4" at rate(24000, 1001)
`;
    await success('edit_apply', { path: 'main.rg', text, expectedSha256: source.sha256 });
    const edit = await success('check', { target: 'Slate' });
    assert.equal(edit.inputs[output], sha256);
    assert.equal(edit.segments[0].kind, 'still');
    const frame = await success('preview_frame', { target: 'Slate', frame: 0, width: 64, height: 64 });
    assert.equal(frame.time, '0');
    const art = await success('check', { target: 'Art' });
    assert.equal(art.inputs[sequenceMedia.output], sequenceMedia.sha256);
    assert.equal(art.segments[0].sourceRate, '24000/1001');
    const second = await success('preview_frame', { target: 'Art', frame: 1, width: 64, height: 64 });
    assert.deepEqual([second.time, second.sourceImage], ['1001/24000', 2]);
  } finally {
    await close();
  }
  const next = await connect('legacy', directory, '--allow-jobs');
  try {
    assert.deepEqual(await next.success('job_status', { id: sequenceJob.id }), sequenceJob);
  } finally { await next.close(); }
});

test('pins fonts and subtitles, preflights an inline batch, and retrieves partial deliveries across MCP eras', {
  skip: process.env.RIFFGLASS_MEDIA_TEST !== '1',
}, async t => {
  const directory = workspace(t, 'motion');
  const spec = { format: 'riffglass.batch/1', id: 'launch', variants: [
    { id: 'film', target: 'Slate', size: '192x144', expect: { captions: ['جاهز'], audioSamples: 12000, subtitleCues: 1 } },
    { id: 'wrong-caption', target: 'Slate', expect: { captions: ['NOT READY'] } },
  ] };
  const first = await connect(modern, directory, '--allow-jobs');
  let complete;
  try {
    const typeface = readFileSync(new URL('../src/fonts/NotoSansArabic-Regular.ttf', import.meta.url));
    writeFileSync(join(directory, 'launch.ttf'), typeface);
    const ingest = await first.success('job_start', { operation: { kind: 'ingest-font', path: 'launch.ttf' } });
    const pinned = await first.success('job_wait', { id: ingest.id });
    assert.equal(pinned.status, 'succeeded');
    assert.equal(pinned.artifacts[0].mimeType, 'font/ttf');
    const font = await first.client.readResource({ uri: pinned.artifacts[0].uri });
    assert.deepEqual(Buffer.from(font.contents[0].blob, 'base64'), typeface);
    const raw = 'WEBVTT\n\n00:00:00.025 --> 00:00:00.200\nجاهز\n\n';
    writeFileSync(join(directory, 'launch.vtt'), raw);
    const subtitleImport = await first.success('job_start', { operation: { kind: 'ingest-subtitles', path: 'launch.vtt' } });
    const track = await first.success('job_wait', { id: subtitleImport.id });
    assert.equal(track.status, 'succeeded');
    assert.equal(track.result.cues, 1);
    const main = `input face: Font = fontFile("${pinned.result.output}")
input timed: SubtitleTrack = subtitleFile("${track.result.output}")
video Slate { sequence [card("RIFF", "CUT", 250ms).withCaption("جاهز").withTypography(typography([face])).withSubtitles(timed)] }
export Slate to "slate.mp4" at 24fps
`;
    writeFileSync(join(directory, 'main.rg'), main);
    const cues = await first.success('subtitles', { target: 'Slate', limit: 1 });
    assert.equal(cues.total, 1);
    assert.deepEqual(cues.cues, [{ start: '1/40', end: '1/5', text: 'جاهز', burn: false }]);
    assert.deepEqual((await first.success('subtitles', { target: 'Slate', offset: 1 })).cues, []);
    const exportJob = await first.success('job_start', { operation: { kind: 'export-subtitles', target: 'Slate' } });
    const exported = await first.success('job_wait', { id: exportJob.id });
    const sidecar = exported.artifacts.find(artifact => artifact.mimeType === 'text/vtt');
    const text = await first.client.readResource({ uri: sidecar.uri });
    assert.equal(text.contents[0].text, raw);
    const preflight = await first.success('batch_preflight', { spec });
    assert.equal(preflight.status, 'partial');
    assert.equal(preflight.spec, null);
    assert.ok(!existsSync(join(directory, 'build', '_batches')));
    const invalid = await first.call('batch_preflight', { path: 'variants.json', spec });
    assert.equal(invalid.structuredContent.diagnostics[0].code, 'RG436');
    const noGPU = await first.call('job_start', { operation: { kind: 'render-batch', renderer: 'webgl', spec } });
    assert.equal(noGPU.structuredContent.diagnostics[0].code, 'RG414');
    const job = await first.success('job_start', { operation: { kind: 'render-batch', spec } });
    // job_wait returns the current state after its deadline. On Windows the
    // encoder can take longer than one poll even for a six-frame delivery.
    complete = await eventually(async () => {
      const result = await first.success('job_wait', { id: job.id, waitMs: 500 });
      return !['queued', 'running'].includes(result.status) && result;
    }, 'the batch did not finish');
    assert.equal(complete.status, 'failed');
    assert.equal(complete.result.status, 'partial');
    assert.equal(complete.result.specSha256, preflight.specSha256);
    const report = complete.artifacts.find(artifact => artifact.path === complete.result.report);
    const resource = await first.client.readResource({ uri: report.uri });
    assert.deepEqual(JSON.parse(resource.contents[0].text), complete.result);
    const movie = complete.artifacts.find(artifact => artifact.mimeType === 'video/mp4');
    const bytes = await first.client.readResource({ uri: movie.uri });
    assert.deepEqual(Buffer.from(bytes.contents[0].blob, 'base64'), readFileSync(join(directory, movie.path)));
    const subtitle = complete.artifacts.find(artifact => artifact.mimeType === 'application/x-subrip');
    const srt = await first.client.readResource({ uri: subtitle.uri });
    assert.match(srt.contents[0].text, /00:00:00,025 --> 00:00:00,200\nجاهز/);
    assert.equal(readFileSync(join(directory, 'main.rg'), 'utf8'), main);
  } finally { await first.close(); }
  const next = await connect('legacy', directory, '--allow-jobs');
  try {
    assert.deepEqual(await next.success('job_status', { id: complete.id }), complete);
  } finally { await next.close(); }
});

test('reopens an earlier agent’s completed jobs and preserves artifact verification', async t => {
  const directory = workspace(t);
  const first = await connect(modern, directory, '--allow-jobs');
  let built;
  let failed;
  try {
    const building = await first.success('job_start', { operation: { kind: 'build', target: 'Scout' } });
    built = await first.success('job_wait', { id: building.id });
    assert.equal(built.status, 'succeeded');
    const unusable = await first.success('job_start', { operation: { kind: 'render', target: 'CheckpointShot' } });
    failed = await first.success('job_wait', { id: unusable.id });
    assert.equal(failed.status, 'failed');
    assert.equal(failed.diagnostic.code, 'RG402');
  } finally {
    await first.close();
  }

  const next = await connect(modern, directory, '--allow-jobs');
  try {
    const { jobs } = await next.success('job_list', { limit: 2 });
    assert.deepEqual(jobs.map(job => [job.id, job.status]), [[failed.id, 'failed'], [built.id, 'succeeded']]);
    assert.deepEqual(await next.success('job_status', { id: failed.id }), failed);
    assert.deepEqual(await next.success('job_status', { id: built.id }), built);
    const artifact = built.artifacts.find(file => file.mimeType === 'model/gltf-binary');
    const linked = await next.client.readResource({ uri: artifact.uri });
    assert.equal(linked.contents[0].mimeType, artifact.mimeType);
    writeFileSync(join(directory, artifact.path), 'replaced');
    await assert.rejects(next.client.readResource({ uri: artifact.uri }), /replaced/);
  } finally {
    await next.close();
  }
});

test('lets an agent bundle, pin and inspect a reusable source package', async t => {
  const directory = workspace(t);
  const manifest = join(directory, 'riffglass.json');
  writeFileSync(join(directory, 'riffglass.package.json'), JSON.stringify({
    format: 1, name: 'shapes', version: '1.0.0', license: 'MIT', entry: 'library.rg',
  }));
  writeFileSync(join(directory, 'library.rg'), 'pub fn block() -> Mesh { return box(1m, 2m, 3m) }\n');
  const { success, close } = await connect(modern, directory, '--allow-jobs', '--allow-write');
  try {
    const bundle = await success('job_start', { operation: { kind: 'bundle' } });
    const archive = await success('job_wait', { id: bundle.id });
    assert.equal(archive.status, 'succeeded');
    assert.equal(archive.artifacts[0].mimeType, 'application/json');
    writeFileSync(manifest, JSON.stringify({
      ...JSON.parse(readFileSync(manifest)), dependencies: { shapes: archive.result.output },
    }));
    const resolve = await success('job_start', { operation: { kind: 'deps' } });
    const installed = await success('job_wait', { id: resolve.id });
    assert.equal(installed.result.dependencies[0].sha256, archive.result.sha256);
    const prev = await success('source_read', { path: 'main.rg' });
    const text = 'use "@shapes"\nconst Hero = block()\nexport Hero to "hero.glb"\n';
    await success('edit_apply', { path: 'main.rg', text, expectedSha256: prev.sha256 });
    const declaration = await success('source_read', { path: '@shapes/library.rg' });
    assert.ok(declaration.readOnly);
    assert.match(declaration.text, /pub fn block/);
    const plan = await success('check', { target: 'Hero' });
    assert.equal(plan.packages[0].sha256, archive.result.sha256);
    assert.ok(plan.declarations.some(declaration => declaration.id === '@shapes/library.rg#block'));
  } finally {
    await close();
  }
});

test('lets a read-only agent trace a rally game with no script', async t => {
  const directory = workspace(t, 'rover-rally');
  const { success, close } = await connect(modern, directory);
  try {
    const traced = await success('trace', { target: 'TimeTrial2D', first: 495, last: 496 });
    assert.equal(traced.kind, 'rally');
    assert.deepEqual(traced.ticks.map(({ tick, keys, changes }) => [tick, keys, changes.map(({ field }) => field)]),
      [[495, ['up'], ['z', 'finishTick', 'speed']], [496, ['up'], []]]);
  } finally {
    await close();
  }
});

test('lets a read-only agent trace a game tick by tick and refuses a script outside the project', async t => {
  const directory = workspace(t, 'game');
  const { call, success, close } = await connect(modern, directory);
  try {
    const traced = await success('trace', { target: 'Switchyard', input: 'solve.json', first: 8, last: 9 });
    assert.equal(traced.total, 24);
    assert.deepEqual(traced.ticks.map(({ tick, keys, events }) => [tick, keys, events.map(event => event.id)]),
      [[8, ['action'], ['main.rg#GateOpened']], [9, ['up'], []]]);
    assert.deepEqual(traced.ticks[0].changes, [{ field: 'south', before: false, after: true }]);
    assert.equal((await success('trace', { target: 'Switchyard', input: 'solve.json' })).ticks.length, 24);
    for (const input of ['../solve.json', '/etc/hosts.json', 'CON.json']) {
      assert.equal((await call('trace', { target: 'Switchyard', input })).structuredContent.diagnostics[0].code, 'RG401', input);
    }
    assert.equal((await call('trace', { target: 'Switchyard', input: 'solve.json', first: 9, last: 8 })).structuredContent.diagnostics[0].code, 'RG405');
  } finally { await close(); }
});

test('MCP plans and delivers an EXR shot while retaining exact film-frame numbering', async t => {
  const root = workspace(t, 'stage');
  writeFileSync(join(root, 'main.rg'), `
const camera = orthographic(point3(0m, 0m, 5m), point3(0m, 0m, 0m), height = 3m)
const cube = object3d("cube", box(1m, 1m, 1m).paint("#ffa858"), point3(0m, 0m, 0m))
const litStage = scene3d([cube], camera, "#122834")
    .lit(point3(0.7m, 3m, 1m), "#ffeedd", 2, "#ddddff", 0.5)
video Plates {
    let hero = sceneShot(litStage, 250ms).pathTraced(8, 2)
    sequence [hero.shot("opening"), sceneShot(litStage, 500ms).shot("close")]
}
export Plates to "plates.mp4" at 4fps
`);
  const session = await connect(modern, root, '--allow-jobs');
  try {
    const { success, call } = session;
    const request = { target: 'Plates', shot: 'opening', exr: true, passes: true, size: '128x72', temporal: 2 };
    const info = await success('check', { target: request.target });
    assert.deepEqual(info.shots.map(({ name, range }) => [name, range]), [['opening', [0, 1]], ['close', [1, 3]]]);
    assert.equal(info.segments[0].tracing.samples, 8);
    const at = { target: request.target, frame: 0, width: 96, height: 64, fingerprint: info.fingerprint };
    const camera = await success('camera', { target: at.target, frame: 0 });
    assert.equal(camera.current.height, 3);
    assert.equal(camera.current.projection, 'orthographic');
    assert.deepEqual(camera.samples, [camera.current]);
    const layout = await success('preview_frame', { ...at, quality: 'layout' });
    assert.equal(layout.quality, 'layout');
    assert.notEqual(layout.sha256, (await success('preview_frame', at)).sha256);
    const stale = await call('preview_frame', { ...at, fingerprint: '0'.repeat(64) });
    assert.equal(stale.structuredContent.diagnostics[0].code, 'RG426');
    const estimate = await success('render_estimate', request);
    assert.equal(estimate.kind, 'openexr');
    assert.equal(estimate.work.channelBytes, 128 * 72 * 4 * 23);
    assert.equal(existsSync(join(root, 'build')), false);
    for (const invalid of [{ shot: 'close' }, { frame: 1 }, { exr: false }]) {
      const problem = await call('render_estimate', { ...request, ...invalid });
      assert.equal(problem.structuredContent.diagnostics[0].code, 'RG405');
    }
    const { id } = await success('job_start', { operation: { kind: 'render', ...request } });
    const job = await success('job_wait', { id, waitMs: 5000 });
    assert.equal(job.status, 'succeeded', JSON.stringify(job.diagnostic));
    assert.deepEqual(job.result.plate, estimate.plate);
    assert.equal(job.result.shot, request.shot);
    assert.equal(readFileSync(join(root, job.result.sequence, 'frame-000000.exr')).readUInt32LE(0), 20000630);
  } finally { await session.close(); }
});

test('MCP source sections and preflight preserve exact revisions across independent clients', async t => {
  const directory = workspace(t, 'asset'), path = 'main.rg';
  const reader = await connect('legacy', directory);
  const editor = await connect(modern, directory, '--allow-write');
  try {
    const names = (await reader.client.listTools()).tools.map(t => t.name);
    assert.ok(names.includes('riffglass_patch_preview'));
    assert.ok(!names.includes('riffglass_patch_apply'));
    const index = await reader.success('source_read', { path, outline: true });
    assert.ok(index.declarations.some(d => d.name === 'CreekCrossing'));
    const read = await reader.success('source_read', { path, declaration: 'deckFinish' });
    assert.equal(read.sha256, index.sha256);
    assert.equal(read.text, readFileSync(join(directory, path), 'utf8').split(/\r?\n/)[read.line - 1]);
    const incoming = { path, mode: 'replace', declaration: 'deckFinish', expectedSha256: read.sha256,
      find: '#4da98d', text: '#30617b', target: 'CreekCrossing' };
    const draft = await reader.success('patch_preview', incoming);
    assert.ok(!draft.applied && draft.triangles > 0);
    const saved = await editor.success('patch_apply', incoming);
    assert.ok(saved.applied);
    assert.equal(saved.sha256, draft.sha256);
    assert.equal(saved.fingerprint, draft.fingerprint);
    const stale = await reader.call('patch_preview', incoming);
    assert.equal(stale.isError, true);
    const { code, context } = stale.structuredContent.diagnostics[0];
    assert.equal(code, 'RG411');
    assert.equal(context.currentSha256, saved.sha256);
    assert.match(context.excerpt, /#30617b/);
    const frame = { path, mode: 'append', text: '\nvideo View { sequence [CreekCrossing.turntable(2s)] }\nexport View to "view.mp4" at 24fps\n',
      target: 'View', expectedSha256: saved.sha256, frame: 0 };
    const result = await editor.call('patch_apply', frame);
    assert.equal(result.structuredContent.data?.frames, 48);
    const bytes = Buffer.from(result.content[1].data, 'base64');
    assert.equal(bytes.readUInt32BE(16), 320);
    const last = await reader.success('source_read', { path, declaration: 'View' });
    assert.match(last.text, /^video View/);
    assert.equal(last.sha256, result.structuredContent.data.sha256);
  } finally { await reader.close(); await editor.close(); }
});

test('a job checks the actual delivered movie independently of source and pins the manifest on retry', {
  skip: process.env.RIFFGLASS_MEDIA_TEST !== '1',
}, async t => {
  const directory = workspace(t, 'motion');
  writeFileSync(join(directory, 'main.rg'), recoverySource);
  const { call, success, close } = await connect(modern, directory, '--allow-jobs');
  const run = async operation => terminalJob(success, (await success('job_start', { operation })).id);
  try {
    const kind = 'verify-film';
    for (const path of ['build/../secret.video.manifest.json', 'build/reel.mp4', 'foo/build/reel.video.manifest.json', '--help']) {
      const response = await call('job_start', { operation: { kind, path } });
      assert.equal(response.isError, true);
    }
    const rendered = await run({ kind: 'render', target: 'Reel', size: '160x90' });
    assert.equal(rendered.status, 'succeeded', JSON.stringify(rendered.diagnostic));
    const { output, manifest: path } = rendered.result;
    writeFileSync(join(directory, 'main.rg'), 'editing in progress');
    const operation = { kind, path, compare: true };
    const verified = await run(operation);
    assert.equal(verified.status, 'succeeded', JSON.stringify(verified.diagnostic));
    const { video, audio, comparison, sha256 } = verified.result;
    assert.equal(video.frames, 13);
    assert.equal(video.rate, '30000/1001');
    assert.equal(audio.samples, 19680);
    assert.ok(audio.comparedSamples >= audio.samples - 48);
    assert.equal(comparison.digestInManifest, true);
    assert.ok(comparison.meanSSIM > 0.9);
    assert.equal(verified.artifacts.find(x => x.path === output).sha256, sha256);
    writeFileSync(join(directory, output), 'broken');
    const broken = await run(operation);
    assert.equal(broken.status, 'failed');
    assert.equal(broken.diagnostic.code, 'RG445');
    assert.match(broken.diagnostic.message, /mismatch/);
    writeFileSync(join(directory, path), '{}');
    const retry = await success('job_resume', { id: broken.id });
    assert.equal((await terminalJob(success, retry.id)).diagnostic.code, 'RG411');
  } finally { await close(); }
});

test('focused authoring respects permissions and preserves access to full information in both protocol eras', async t => {
  const directory = workspace(t, 'motion');
  assert.throws(() => execFileSync(process.execPath, [cli, 'check', '--project', directory, '--authoring'], { stdio: 'pipe' }), /only available for mcp/);
  for (const mode of ['legacy', modern]) {
    const { client, success, call, close } = await connect(mode, directory, '--authoring');
    try {
      const names = (await client.listTools()).tools.map(tool => tool.name);
      assert.ok(names.includes('riffglass_patch_preview'));
      for (const name of ['patch_apply', 'edit_apply', 'control_apply', 'initialize', 'job_start', 'job_wait']) {
        assert.ok(!names.includes('riffglass_' + name));
      }
      assert.match((await success('reference')).guide, /turntable/);
      assert.match((await success('reference', { query: 'plan' })).guide, /unique lowercase/);
      assert.ok((await success('reference', { compact: false, query: 'box' })).sections.length > 0);
      const brief = await success('project'), full = await success('project', { detail: true });
      assert.equal(brief.files[0].sha256, full.files[0].sha256);
      assert.equal(brief.targets[0].location, undefined);
      assert.ok(full.targets[0].location);
      const { name: target } = brief.targets[0];
      const info = await success('check', { target }), details = await success('check', { target, detail: true });
      assert.equal(info.fingerprint, details.fingerprint);
      assert.equal(info.declarations, undefined);
      assert.ok(details.declarations.length);
      const source = await success('source_read', { path: full.entry });
      const bad = { path: full.entry, mode: 'plan', expectedSha256: source.sha256 };
      for (const [text, code] of [['{', 'RG403'], ['{"parts":[]}', 'RG446'], [' '.repeat(32769), 'RG446']]) {
        const response = await call('patch_preview', { ...bad, text });
        assert.equal(response.structuredContent.diagnostics[0].code, code);
      }
      assert.equal((await success('source_read', { path: full.entry })).text, source.text);
      const prompt = await client.getPrompt({ name: 'riffglass_edit_workflow', arguments: { target } });
      assert.match(prompt.messages[0].content.text, /riffglass_patch_preview/);
    } finally { await close(); }
  }
});

test('focused MCP can take a JSON model from an empty project to editable source, a PNG and a built asset', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'riffglass-mcp-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const { client, success, call, close } = await connect(modern, directory, '--authoring', '--allow-write', '--allow-jobs');
  try {
    const names = (await client.listTools()).tools.map(tool => tool.name);
    assert.ok(names.length <= 16);
    assert.ok(names.includes('riffglass_patch_apply') && names.includes('riffglass_job_cancel'));
    assert.ok(!names.includes('riffglass_job_resume'));
    const { entry: path, sha256: expectedSha256 } = await success('initialize', { template: 'asset' });
    assert.match(expectedSha256, /^[a-f0-9]{64}$/);
    const target = 'Film';
    const text = JSON.stringify({ parts: [{ id: 'shell', shape: 'sphere', size: [0.24], at: [0, 0, 0], color: '#123456' }] });
    const draft = { path, mode: 'plan', text, expectedSha256, target, frame: 0 };
    const picture = await call('patch_preview', draft);
    assert.equal(picture.content[1].type, 'image');
    assert.equal((await success('source_read', { path })).sha256, expectedSha256);
    const saved = await success('patch_apply', draft);
    assert.equal(saved.applied, true);
    assert.equal(saved.picture.sha256, picture.structuredContent.data.picture.sha256);
    assert.equal(saved.frames, 48);
    const code = await success('source_read', { path, declaration: 'part_shell' });
    assert.match(code.text, /sphere\(0\.24m\)/);
    assert.equal(code.sha256, saved.sha256);
    const check = await success('check', { target });
    assert.equal(check.revisions[path], saved.sha256);
    const control = check.controls.find(c => c.value === '#123456');
    const update = { target, id: control.id, value: '#aa55aa', expectedSha256: check.revisions[control.path] };
    const preview = await success('control_preview', { ...update, frame: 0 });
    assert.equal(preview.patch, undefined);
    const changed = await success('control_apply', update);
    assert.equal(changed.sha256, preview.sha256);
    assert.equal(changed.applied, true);
    assert.equal((await call('patch_apply', draft)).structuredContent.diagnostics[0].code, 'RG411');
    const { asset } = await success('check', { target: 'Model' });
    assert.equal(asset.parts[0].key, 'shell');
    assert.ok(asset.triangles > 0);
    assert.equal((await call('job_start', { operation: { kind: 'deps' } })).isError, true);
    assert.equal((await call('job_start', { operation: { kind: 'render', target, renderer: 'webgl' } })).isError, true);
    const { id } = await success('job_start', { operation: { kind: 'build', target: 'Model' } });
    const job = await terminalJob(success, id);
    assert.equal(job.status, 'succeeded');
    assert.equal(job.result[0].output, 'build/model.glb');
    assert.ok(existsSync(join(directory, job.result[0].output)));
    const detailed = await success('job_wait', { id, detail: true });
    assert.ok(detailed.artifacts.find(a => a.path === job.result[0].output).uri);
    assert.equal(job.artifacts, undefined);
  } finally { await close(); }
});
