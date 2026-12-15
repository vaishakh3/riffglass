import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { cpus, availableParallelism, totalmem, tmpdir, release, platform, arch } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createRequire } from 'node:module';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { validateBytes } from 'gltf-validator';
import { core, hash, json, loadProject, version } from '../src/project.mjs';
import { compile, reachable } from '../src/compiler.mjs';
import { describeAsset, framePng, meshBuffers } from '../src/artifacts.mjs';
import { pngPixels } from '../src/png-input.mjs';
import { verifyFilm } from '../src/verify-film.mjs';
import { projectService } from '../src/mcp/project-service.mjs';
import { shaderTrial } from './authoring/shader-trial.mjs';

const { values } = parseArgs({ options: {
  chrome: { type: 'string' }, output: { type: 'string' }, tokens: { type: 'string' },
  load: { type: 'string' }, keep: { type: 'boolean' }, authoring: { type: 'boolean' }, 'verify-job': { type: 'boolean' },
} });
const { authoring = false, 'verify-job': verifyJob = false } = values;
const root = resolve(import.meta.dirname, '..');
const read = file => readFileSync(join(root, file), 'utf8');
const run = (file, ...args) => execFileSync(file, args, { cwd: root, encoding: 'utf8', maxBuffer: 8_000_000 }).trim();
const revision = run('git', 'rev-parse', 'HEAD');
const lock = JSON.parse(read('package-lock.json'));
const pkg = name => lock.packages['node_modules/' + name].version;
const width = 320, height = 180;
const addition = '\n' + read('benchmarks/authoring/finch.rg');
const target = 'Eddy';
const directory = mkdtempSync(join(tmpdir(), 'riffglass-finch-'));
const log = join(directory, 'process.jsonl');
const clock = () => performance.now();
const elapsed = start => Math.round((clock() - start) * 1000) / 1000;
const split = text => text.trim().split('\n');
const picture = { target, width, height, frame: 0 };
const report = {
  schema: 'riffglass.agent-session/1', date: new Date().toISOString(), revision,
  changes: run('git', 'status', '--porcelain', '--', 'src', 'bin', 'package*.json', 'docs', 'templates'),
  host: { os: platform(), release: release(), arch: arch(), cpu: cpus()[0].model, threads: availableParallelism(),
    physicalBytes: totalmem(), concurrentLoad: values.load ?? null, gpuUtilization: null },
  versions: { riffglass: version, node: process.version, mcpClient: pkg('@modelcontextprotocol/client'),
    mcpServer: pkg('@modelcontextprotocol/server'), gltfValidator: pkg('gltf-validator'), playwright: pkg('playwright'),
    ffmpeg: split(run('ffmpeg', '-version'))[0], ffprobe: split(run('ffprobe', '-version'))[0], lockSha256: hash(read('package-lock.json')) },
  settings: { authoring, verifyJob, template: 'stage', asset: 'Finch', target, width, height, fps: 30, frames: 60, renderer: 'software',
    spatial: 1, temporal: 1, workers: 1, sampler: 'authored', author: 'script', model: null, inferenceCost: null, interventions: 0 },
  source: { appendedBytes: Buffer.byteLength(addition), appendedLines: split(addition).length, sha256: hash(addition) },
};

async function creation() {
  const client = new Client({ name: 'riffglass-benchmark', version: '1' });
  const transport = new StdioClientTransport({
    command: process.execPath, stderr: 'pipe',
    args: [join(root, 'bin/riffglass.mjs'), 'mcp', '--project', directory, '--allow-write', '--allow-jobs', ...(authoring ? ['--authoring'] : [])],
    env: { TMPDIR: tmpdir(), RIFFGLASS_RENDER_WORKERS: '1', RIFFGLASS_BENCH_LOG: log,
      NODE_OPTIONS: '--import=' + new URL('./authoring/measure-process.mjs', import.meta.url).href },
  });
  const start = clock();
  await client.connect(transport);
  try {
    const listed = (await client.listTools()).tools;
    const resources = (await client.listResources()).resources;
    const instructions = client.getInstructions();
    const session = report.stdio = { readyMs: elapsed(start), tools: listed.length, resources: resources.length, calls: [] };
    const transcript = [];
    async function ask(suffix, args = {}) {
      const name = 'riffglass_' + suffix;
      const then = clock();
      const reply = await client.callTool({ name, arguments: args });
      const ms = elapsed(then);
      assert.equal(reply.isError ?? false, false, name + ' ' + JSON.stringify(reply.content[0]).slice(0, 700));
      assert.ok(reply.structuredContent.ok);
      const waiting = suffix === 'job_wait' && ['queued', 'running'].includes(reply.structuredContent.data.status);
      const text = reply.content.filter(block => block.type === 'text').map(block => block.text).join('\n');
      const png = reply.content.find(block => block.type === 'image');
      const bytes = png ? Buffer.from(png.data, 'base64') : undefined;
      if (bytes) assert.equal(pngPixels(bytes, width, height).length, width * height * 4);
      const call = { name, ms, ...(waiting && { polling: true }), inputBytes: Buffer.byteLength(JSON.stringify(args)), textBytes: Buffer.byteLength(text),
        resultBytes: Buffer.byteLength(JSON.stringify(reply)), ...(bytes && { imageBytes: bytes.length, imageSha256: hash(bytes) }) };
      transcript.push({ call, args, text });
      session.calls.push(call);
      return reply.structuredContent.data;
    }
    async function job(operation) {
      const then = clock();
      const { id } = await ask('job_start', { operation });
      for (let retry = 0; retry < 12; retry++) {
        const current = await ask('job_wait', { id, waitMs: 10000 });
        if (['queued', 'running'].includes(current.status)) continue;
        assert.equal(current.status, 'succeeded', JSON.stringify(current).slice(0, 600));
        session[operation.kind + 'Ms'] = elapsed(then);
        return current.result;
      }
      assert.fail('Job failed to finish');
    }
    const initial = await ask('initialize', { template: 'stage' });
    await ask('project');
    const source = authoring ? { path: initial.entry, sha256: initial.sha256 } : await ask('source_read', { path: 'main.rg' });
    await ask('reference');
    for (const query of ['object3d', 'poseKey', 'sceneShot']) await ask('reference', { query });
    const draft = authoring
      ? { path: source.path, text: addition, mode: 'append', expectedSha256: source.sha256, target }
      : { path: source.path, text: source.text + addition, expectedSha256: source.sha256 };
    assert.ok(draft.text.endsWith(addition));
    await ask(authoring ? 'patch_preview' : 'edit_preview', draft);
    const edit = await ask(authoring ? 'patch_apply' : 'edit_apply', draft);
    report.source.totalBytes = statSync(join(directory, source.path)).size;
    assert.equal(hash(readFileSync(join(directory, source.path))), edit.sha256);
    const asset = (await ask('check', { target: 'Finch' })).asset;
    assert.equal(asset.triangles, 3304);
    assert.equal(asset.parts.length, 6);
    const film = await ask('check', { target });
    assert.equal(film.frames, 60);
    assert.equal(String(film.fps), '30');
    session.validMs = elapsed(start);
    await ask('preview_frame', picture);
    session.firstPreviewMs = elapsed(start);
    for (const frame of [15, 30, 45, 59]) await ask('preview_frame', { ...picture, frame });
    session.creationCalls = transcript.length;
    const revised = draft.text.replace('#1e958a', '#5474ce');
    assert.notEqual(revised, draft.text);
    assert.equal(revised.length, draft.text.length);
    const replacement = (find, text, expectedSha256) => ({
      path: source.path, mode: 'replace', declaration: 'Finch', find, text, expectedSha256,
    });
    const change = clock();
    const result = authoring
      ? await ask('patch_apply', { ...replacement('#1e958a', '#5474ce', edit.sha256), target, frame: 0 })
      : await ask('edit_apply', { ...draft, text: revised, expectedSha256: edit.sha256 });
    if (!authoring) await ask('preview_frame', picture);
    session.editToDecodedMs = elapsed(change);
    assert.notEqual(session.calls.at(-1).imageSha256, session.calls.find(c => c.imageSha256).imageSha256);
    const restored = authoring
      ? await ask('patch_apply', replacement('#5474ce', '#1e958a', result.sha256))
      : await ask('edit_apply', { ...draft, expectedSha256: result.sha256 });
    assert.equal(restored.sha256, edit.sha256);
    const [built] = await job({ kind: 'build', target: 'Finch' });
    const delivery = await job({ kind: 'render', target, size: width + 'x' + height });
    session.throughArtifactsMs = elapsed(start);
    const bytes = readFileSync(join(directory, built.output));
    const gltf = await validateBytes(bytes, { maxIssues: 100 });
    assert.equal(gltf.issues.numErrors, 0);
    const checked = verifyJob ? await job({ kind: 'verify-film', path: delivery.manifest, compare: true }) : undefined;
    const verified = await verifyFilm(directory, delivery.manifest, { compare: true });
    if (verifyJob) {
      assert.equal(checked.sha256, verified.sha256);
      assert.deepEqual(checked.video, verified.video);
      assert.deepEqual(checked.comparison, verified.comparison);
      assert.equal(checked.audio.comparedSamples, verified.audio.comparedSamples);
    }
    assert.equal(verified.video.frames, 60);
    assert.equal(String(verified.video.rate), '30');
    assert.equal(verified.video.width, width);
    assert.equal(verified.video.height, height);
    assert.equal(verified.audio.samples, 96000);
    assert.ok(verified.comparison.digestInManifest);
    assert.ok(verified.comparison.minSSIM > 0.98);
    session.throughVerificationMs = elapsed(start);
    const size = path => statSync(join(directory, path)).size;
    report.artifacts = { glb: { bytes: bytes.length, sha256: hash(bytes), errors: gltf.issues.numErrors,
      warnings: gltf.issues.numWarnings, triangles: asset.triangles, parts: asset.parts.length },
      mp4: { ...verified.video, bytes: size(delivery.output), sha256: verified.sha256, comparison: verified.comparison },
      wav: { samplesPerChannel: verified.audio.samples, bytes: size(delivery.audio) }, warnings: verified.warnings };
    return { listed, instructions, resources, transcript };
  } finally { await client.close(); }
}

// Independent phases overlap in what they measure. Never add these together.
function phases() {
  const text = readFileSync(join(directory, 'main.rg'), 'utf8');
  const samples = report.cpu = {};
  function batch(name, operation, count = 31) {
    const times = [];
    let value;
    const start = process.cpuUsage();
    for (let i = 0; i < count; ++i) {
      const then = clock();
      value = operation(i);
      times.push(elapsed(then));
    }
    const { user, system } = process.cpuUsage(start);
    const ordered = times.slice(1).sort((a, b) => a - b);
    samples[name] = { firstMs: times[0], p50Ms: ordered[Math.ceil(0.5 * ordered.length) - 1],
      p95Ms: ordered[Math.ceil(0.95 * ordered.length) - 1], cpuMs: (user + system) / 1000, ms: times };
    return value;
  }
  const program = batch('compile', () => compile('main.rg', () => text));
  const model = program.exports.get('Finch');
  const film = program.exports.get(target);
  const declarations = [...reachable(program, model.id)];
  const video = [...reachable(program, film.id)];
  const mesh = batch('evaluateMesh', () => core.createEvaluator(declarations).evaluate(model.id));
  assert.equal(describeAsset(mesh).triangles, report.artifacts.glb.triangles);
  const buffers = batch('meshBuffers', () => meshBuffers(mesh));
  report.source.vertexCount = buffers.positions.length / 3;
  assert.ok(Number.isInteger(report.source.vertexCount));
  const evaluated = batch('evaluateVideo', () => core.createEvaluator(video).evaluate(film.id));
  const timeline = batch('timeline', () => core.timeline(evaluated));
  const fps = core.fraction(30n);
  const frames = [];
  batch('sampleScene', frame => {
    const scene = timeline.sample(core.frameTime(frame, fps));
    assert.equal(scene.objects[0].id, 'fish');
    assert.ok(Math.abs((scene.objects[0].yaw - 6 * frame) % 360) < 1e-6 || Math.abs(scene.objects[0].yaw - 6 * frame + 360) < 1e-6);
    frames.push(scene);
  }, 60);
  batch('softwarePng', frame => framePng(frames[frame], width, height));
  const service = projectService(directory);
  batch('previewDecoded', frame => pngPixels(service.frame(target, frame, width, height).bytes, width, height));
  let digest = hash(text);
  const changed = text.replace('#1e958a', '#5474ce');
  batch('editToDecodedPreview', i => {
    digest = service.edit({ path: 'main.rg', text: i % 2 ? text : changed, expectedSha256: digest, apply: true }).sha256;
    const result = service.frame(target, 0, width, height);
    assert.equal(result.meta.sha256, (i % 2 ? report.stdio.calls.find(c => c.imageSha256) :
      report.stdio.calls.slice(report.stdio.creationCalls).find(c => c.imageSha256)).imageSha256);
    return pngPixels(result.bytes, width, height);
  }, 32);
  assert.equal(digest, hash(text));
  const project = loadProject(directory);
  assert.equal(project.plan(project.target('Finch')).value.length, 6);
  samples.maxRssKiB = process.resourceUsage().maxRSS;
  return frames[0];
}

function audit({ listed, resources, instructions, transcript }) {
  // Record UTF-8 bytes even without a tokenizer. Include the JSON schema
  // envelope used for chat functions, excluding actual model chat framing.
  let encode;
  if (values.tokens) {
    const require = createRequire(resolve(values.tokens, 'package.json'));
    const { getEncoding } = require('js-tiktoken');
    const file = resolve(values.tokens, 'node_modules/js-tiktoken/package.json');
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).version, '1.0.21');
    const tokenizer = getEncoding('o200k_base');
    encode = text => tokenizer.encode(text, [], []).length;
  }
  const measure = value => {
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    return { bytes: Buffer.byteLength(text), ...(encode && { tokens: encode(text) }) };
  };
  const tools = listed.map(({ name, inputSchema: parameters, description }) => ({ type: 'function', function: { name, parameters, description } }));
  report.catalog = { tokenizer: encode ? 'js-tiktoken@1.0.21/o200k_base' : null,
    instructions: measure(instructions), resources: measure(resources), tools: measure(tools),
    perTool: Object.fromEntries(tools.map(t => [t.function.name, measure(t)])) };
  const counts = { requests: 0, schema: 0, history: 0, generated: 0 };
  let history = 0;
  for (const { call, args, text } of transcript) {
    if (encode) {
      call.argumentTokens = encode(JSON.stringify(args));
      call.resultTokens = encode(text);
      if (call.polling) continue; // The host waits for completion. Its polling frequency depends on system load.
      counts.requests++;
      counts.schema += report.catalog.tools.tokens + report.catalog.instructions.tokens;
      counts.history += history;
      counts.generated += call.argumentTokens;
      history += call.argumentTokens + call.resultTokens;
    }
  }
  if (encode) report.replay = { ...counts, lastAnswerInput: report.catalog.tools.tokens + report.catalog.instructions.tokens + history,
    tokens: counts.schema + counts.history + counts.generated + report.catalog.tools.tokens + report.catalog.instructions.tokens + history };
}

try {
  const session = await creation();
  report.processes = split(readFileSync(log, 'utf8')).map(line => JSON.parse(line));
  assert.ok(report.processes.some(p => p.name === 'server'));
  assert.equal(report.processes.filter(p => p.name === 'ffmpeg' && p.status === 0).length, 1);
  if (verifyJob) for (const name of ['probe', 'decode-video', 'decode-audio']) {
    assert.equal(report.processes.filter(p => p.name === name && p.status === 0).length, 1, name);
  }
  const scene = phases();
  report.webgl = values.chrome ? await shaderTrial(scene, width, height, values.chrome) : null;
  const [pack] = JSON.parse(run('npm', 'pack', '--dry-run', '--ignore-scripts', '--json'));
  report.distribution = { npm: run('npm', '--version'), packageBytes: pack.size, extractedBytes: pack.unpackedSize, files: pack.entryCount,
    modulesBytes: pack.files.filter(file => /^src\/.*\.mjs$/.test(file.path)).reduce((n, f) => n + f.size, 0) };
  audit(session);
  if (values.output) writeFileSync(values.output, json(report));
  else process.stdout.write(json(report));
} finally {
  if (values.keep) console.error('Scratch project', directory);
  else rmSync(directory, { recursive: true, force: true });
}
