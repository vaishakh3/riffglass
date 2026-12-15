// Opt-in local inference only. Keep node-llama-cpp and model weights outside
// the package. Never import, execute or pass a model response to a shell.
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism, cpus, platform, release, arch, totalmem } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { hash, json, version } from '../../src/project.mjs';
import { briefs } from './judge.mjs';
import { system, question, grammar } from './prompts.mjs';
import { planGrammar, planPrompt } from './placement-prompts.mjs';
import { layoutGrammar, layoutModes, layoutPrompt } from './layout.mjs';

const limits = briefs.trials;
const here = dirname(fileURLToPath(import.meta.url));
const project = resolve(here, '../..');
const run = (cmd, ...args) => execFileSync(cmd, args, { cwd: project, encoding: 'utf8' }).trim();
const elapsed = t => Math.round(performance.now() - t);
const supported = new Map([
  ['cc324af070c2ecbfd324a30884d2f951a7ff756aba85cb811a6ec436933bb046', 'Qwen2.5-Coder-1.5B-Instruct'],
  ['509287f78cb4d4cf6b3843734733b914b2c158e43e22a7f4bf5e963800894d3c', 'Qwen2.5-Coder-7B-Instruct'],
]);
const binding = '3.22.4';
const config = parseArgs({ options: { tools: { type: 'string' }, weights: { type: 'string' }, out: { type: 'string' },
  placement: { type: 'boolean' }, layout: { type: 'boolean' }, revision: { type: 'string' }, load: { type: 'string' } } }).values;
if (!config.tools || !config.weights || !config.out) {
  throw Error('Pass --tools <local npm directory> --weights <local GGUF> --out <new directory>.');
}
assert(!(config.placement && config.layout), 'Choose --placement or --layout.');
const out = resolve(config.out), weights = resolve(config.weights);
const local = createRequire(resolve(config.tools, 'package.json'));
const enginePath = local.resolve('node-llama-cpp');
const pkg = JSON.parse(readFileSync(resolve(dirname(enginePath), '../package.json')));
assert.equal(pkg.version, binding);
assert.ok(!existsSync(out), 'Choose a fresh output directory to preserve all attempts.');
const revision = config.revision ?? run('git', 'rev-parse', 'HEAD');
assert.match(revision, /^[a-f0-9]{40}$/);
const digest = createHash('sha256');
for await (const bytes of createReadStream(weights)) digest.update(bytes);
const weightsDigest = digest.digest('hex'), modelName = supported.get(weightsDigest);
assert.ok(modelName, 'Unexpected model bytes.');
const lock = JSON.parse(readFileSync(join(project, 'package-lock.json')));
const dep = name => lock.packages['node_modules/' + name].version;
const gitFiles = ['briefs.json', 'judge.mjs', 'prompts.mjs', 'pilot.mjs', 'measure-process.mjs'];
if (config.placement) gitFiles.push('placement-prompts.mjs');
if (config.layout) gitFiles.push('layout.mjs');
const modes = config.layout ? layoutModes : config.placement ? ['absolute', 'relative'] : ['direct', 'plan'];
const grammars = config.layout ? Object.fromEntries(modes.map(mode => [mode, layoutGrammar(mode)])) :
  config.placement ? { absolute: planGrammar(false), relative: planGrammar(true) } : { plan: grammar };
const report = {
  schema: 'riffglass.pilot/1', revision,
  files: Object.fromEntries(gitFiles.map(f => [f, hash(readFileSync(join(here, f)))])),
  machine: { platform: platform(), release: release(), arch: arch(), cpu: cpus()[0]?.model,
    availableCPUs: availableParallelism(), ram: totalmem(), load: config.load ?? 'Unspecified' },
  versions: { node: process.version, riffglass: version, ffmpeg: run('ffmpeg', '-version').split('\n')[0],
    ffprobe: run('ffprobe', '-version').split('\n')[0], three: dep('three'), validator: dep('gltf-validator'),
    lockSha256: hash(readFileSync(join(project, 'package-lock.json'))) },
  model: { name: modelName, quantization: 'Q4_K_M', sha256: weightsDigest, engine: 'node-llama-cpp', binding,
    threads: 2, gpuLayers: 0, freshContext: true, parallelRequests: 1, billedCost: null, cachedTokens: null },
  limits, renderer: { name: 'software', spatial: 1, temporal: 1, workers: 1, size: limits.size },
  prompts: Object.fromEntries(modes.map(mode => [mode, config.layout ? layoutPrompt(mode) :
    config.placement ? planPrompt(mode === 'relative') : system(mode)])),
  ...(config.layout ? { experiment: 'layout', grammars } : config.placement ? { experiment: 'placement', grammars } : { grammar }),
  cases: [], humanRepairs: 0, liveVision: false,
};

function check(request, folder) {
  const log = join(folder, 'timing.jsonl');
  const env = Object.fromEntries(['PATH', 'SystemRoot', 'WINDIR', 'TEMP', 'TMPDIR', 'TMP'].filter(k => process.env[k]).map(k => [k, process.env[k]]));
  const args = ['--max-old-space-size=' + limits.checkerHeapMiB, '--import',
    pathToFileURL(join(here, 'measure-process.mjs')).href, join(here, 'judge.mjs'), 'project'];
  const start = performance.now(), requestedAt = Date.now();
  const result = spawnSync(process.execPath, args, {
    cwd: folder, shell: false, env: { ...env, RIFFGLASS_RENDER_WORKERS: '1', RIFFGLASS_BENCH_LOG: log },
    timeout: limits.checkSeconds * 1000, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024,
    input: JSON.stringify({ ...request, requestedAt }), encoding: 'utf8',
  });
  const checkMs = elapsed(start);
  if (result.status !== 0) {
    const reason = result.error?.code === 'ETIMEDOUT' ? 'time limit' : (result.signal ?? 'process failure');
    return { passed: false, checkMs, errors: ['Isolated checker stopped at its ' + reason + '.'], failure: { stage: 'process', reason } };
  }
  const checked = JSON.parse(result.stdout);
  const meters = readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  const encoder = meters.find(r => r.name === 'ffmpeg');
  if (encoder) checked.ms.ffmpeg = Math.round(encoder.elapsedMs);
  const worker = meters.find(r => r.cpuMs !== undefined);
  checked.checkMs = checkMs;
  if (worker) checked.nodeCpuMs = Math.round(worker.cpuMs);
  return checked;
}

async function generate(model, LlamaChatSession, prompt, systemPrompt, seed, grammar) {
  const start = performance.now();
  const context = await model.createContext({ contextSize: limits.context, threads: 2 });
  const sequence = context.getSequence();
  const chat = new LlamaChatSession({ contextSequence: sequence, systemPrompt });
  const attempt = { text: '', seed, promptSha256: hash(prompt), wrapper: chat.chatWrapper.wrapperName,
    contextMs: elapsed(start), input: 0, output: 0 };
  const before = performance.now(), cpu = process.cpuUsage();
  try {
    const { contextText } = chat.chatWrapper.generateContextState({
      chatHistory: [...chat.getChatHistory(), { type: 'user', text: prompt }, { type: 'model', response: [] }],
    });
    attempt.promptTokens = contextText.tokenize(model.tokenizer).length;
    if (attempt.promptTokens > limits.inputTokensPerAttempt || attempt.promptTokens + limits.outputTokensPerAttempt > limits.context) {
      attempt.stop = 'input_limit';
      return attempt;
    }
    const timeout = Math.max(1, limits.secondsPerAttempt * 1000 - elapsed(start));
    const answer = await chat.promptWithMeta(prompt, {
      seed, grammar, maxTokens: limits.outputTokensPerAttempt, topK: limits.topK, topP: limits.topP,
      temperature: limits.temperature, signal: AbortSignal.timeout(timeout), stopOnAbortSignal: true,
      onTextChunk: text => {
        attempt.firstTextMs ??= elapsed(before);
        attempt.text += text;
      },
    });
    attempt.text = answer.responseText;
    attempt.stop = answer.stopReason;
    return attempt;
  } catch (error) {
    if (!['TimeoutError', 'AbortError'].includes(error.name)) throw error;
    attempt.stop = 'abort';
    return attempt;
  } finally {
    attempt.inferenceMs = elapsed(before);
    const { user, system } = process.cpuUsage(cpu);
    attempt.inferenceCpuMs = Math.round((user + system) / 1000);
    const { usedInputTokens, usedOutputTokens } = sequence.tokenMeter.getState();
    // The runtime counts the last prompt token under generation because
    // its logits produce the first answer token. Keep both accounting views.
    attempt.runtime = { usedInputTokens, usedOutputTokens };
    attempt.input = usedInputTokens + (usedOutputTokens > 0 ? 1 : 0);
    attempt.output = usedOutputTokens;
    attempt.responseTokens = model.tokenize(attempt.text).length;
    attempt.maxRssKiB = process.resourceUsage().maxRSS;
    chat.dispose();
    await context.dispose();
  }
}

// Counterbalance order to avoid always giving one interface a colder host.
mkdirSync(out, { mode: 0o700 });
const start = performance.now();
const { getLlama, LlamaChatSession } = await import(pathToFileURL(enginePath));
const llama = await getLlama({ gpu: false, build: 'never', skipDownload: true, progressLogs: false, maxThreads: 2 });
try {
  const constrained = {};
  for (const [mode, grammar] of Object.entries(grammars)) constrained[mode] = await llama.createGrammar({ grammar });
  const model = await llama.loadModel({ modelPath: weights, gpuLayers: 0 });
  Object.assign(report.model, { buildType: llama.buildType, runtime: llama.llamaCppRelease, loadMs: elapsed(start) });
  const save = () => writeFileSync(join(out, 'results.json'), json(report));
  save();
  for (const task of limits.pilot) {
    for (const seed of limits.seeds) {
      for (const mode of (report.cases.length % 4 === 0 ? modes : modes.toReversed())) {
        const item = { task, mode, seed, attempts: [] };
        report.cases.push(item);
        const begin = performance.now();
        for (let i = 0; i < limits.attempts; i++) {
          const id = [task, mode, seed, i + 1].join('-');
          const folder = join(out, id);
          mkdirSync(folder);
          const prompt = question(task, item.attempts.at(-1));
          console.log('Generating', id);
          const answer = await generate(model, LlamaChatSession, prompt, report.prompts[mode], seed,
            constrained[mode]);
          const over = ['abort', 'input_limit'].includes(answer.stop) ||
            answer.input > limits.inputTokensPerAttempt || answer.output > limits.outputTokensPerAttempt;
          writeFileSync(join(folder, 'response.txt'), answer.text);
          const preflightMs = elapsed(begin);
          answer.check = over ? { passed: false, errors: ['Model generation limit.'], failure: { stage: 'budget' } }
            : check({ task, mode: config.placement ? 'plan' : mode, text: answer.text }, folder);
          const checked = answer.check;
          if (checked.evaluated) item.firstSceneMs ??= preflightMs + checked.ms.toSceneWithStartup;
          answer.elapsedMs = elapsed(begin);
          item.attempts.push(answer);
          console.log(id, answer.stop, answer.input, answer.output, answer.inferenceMs, checked.passed, checked.errors.join(' ').slice(0, 120));
          save();
          if (over || checked.passed) break;
        }
      }
    }
  }
  await model.dispose();
  report.elapsedMs = elapsed(start);
  report.complete = true;
  save();
} finally {
  await llama.dispose();
}
