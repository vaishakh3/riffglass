// Fixed workload, serial execution, no model calls. See PROTOCOL.md.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism, cpus, release } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { png } from '../../../src/artifacts.mjs';
import { adapters, exportPair } from './adapter.mjs';
import { designs } from './input.mjs';
import { checkRevision, hash, inspect } from './inspect.mjs';
import { decode, encode } from './movie.mjs';
import { viewer } from './viewer.mjs';

const { values } = parseArgs({ options: {
  chrome: { type: 'string' }, tokenizer: { type: 'string' }, out: { type: 'string' },
} });
assert(values.out && values.tokenizer, 'Use --out <new directory> --tokenizer <npm prefix> [--chrome <executable>]');
assert.equal(process.platform, 'linux');
assert.equal(availableParallelism(), 1, 'Pin the run to one CPU with taskset');
const out = resolve(values.out);
const read = path => readFileSync(new URL(path, import.meta.url));
const json = obj => JSON.stringify(obj, null, 2) + '\n';
const elapsed = then => Math.round(performance.now() - then);
const tasks = designs(), engines = Object.keys(adapters);
const toolVersion = (program, flag = '-version') =>
  execFileSync(program, [flag], { encoding: 'utf8', timeout: 90_000 }).split('\n')[0];
const pkg = name => JSON.parse(read('../../../node_modules/' + name + '/package.json')).version;
const environment = {
  node: process.version, platform: process.platform, kernel: release(), cpu: cpus()[0].model, cpus: availableParallelism(),
  riffglass: JSON.parse(read('../../../package.json')).version, three: pkg('three'), playwright: pkg('playwright'),
  validator: pkg('gltf-validator'), blender: toolVersion('blender', '--version'),
  ffmpeg: toolVersion('ffmpeg'), ffprobe: toolVersion('ffprobe'),
};

const require = createRequire(resolve(values.tokenizer, 'package.json'));
const tokenizer = JSON.parse(readFileSync(resolve(values.tokenizer, 'node_modules/js-tiktoken/package.json')));
assert.equal(tokenizer.version, '1.0.21');
const encoding = require('js-tiktoken').getEncoding('o200k_base');
function measure(source) {
  return { bytes: Buffer.byteLength(source), tokens: encoding.encode(source, [], []).length, sha256: hash(source) };
}
const measureFiles = files => Object.fromEntries(files.map(f => [f, measure(read(f).toString())]));
const sources = {
  tokenizer: 'js-tiktoken ' + tokenizer.version + ' o200k_base',
  commonCode: measureFiles(['adapter.mjs', 'input.mjs', 'inspect.mjs', 'movie.mjs', 'viewer.mjs', 'run.mjs']),
  adapters: measureFiles(Object.values(adapters)),
  shippedRiffglassPlanCompiler: measureFiles(['../../../src/model-plan.mjs']),
  payloads: Object.fromEntries(tasks.map(({ id, input, edited, revision }) => [id, {
    initial: measure(JSON.stringify(input)), edit: measure(JSON.stringify(revision)), revised: measure(JSON.stringify(edited)),
  }])),
};
const protocol = Object.fromEntries(['PROTOCOL.md', 'fixtures.json', '../briefs.json'].map(f => [f, hash(read(f))]));
const report = { schema: 'riffglass.portable/1', protocol, environment, sources, trials: [], repeats: [] };
mkdirSync(out, { mode: 0o700 });
const save = () => writeFileSync(join(out, 'results.json'), json(report));
save();

function poster(rgb, directory) {
  // Frame 5 gives an oblique view of the rotating product.
  const pixels = Buffer.alloc(320 * 180 * 4, 255);
  for (let i = 0; i < 320 * 180; i++) {
    const p = (5 * 320 * 180 + i) * 3;
    rgb.copy(pixels, 4 * i, p, p + 3);
  }
  writeFileSync(join(directory, 'frame-05.png'), png({ width: 320, height: 180, pixels }));
}

function sanitized(error) {
  return error.message.replaceAll(out, '<output>').replaceAll(fileURLToPath(new URL('../../../', import.meta.url)), '<repo>/')
    .slice(0, 1200);
}

async function attempt(browser, block, task, engine, edit, initial) {
  const variant = edit ? 'revised' : 'initial';
  const path = [block, task.id, engine, variant].join('-');
  const dir = join(out, path);
  const data = { path, block, brief: task.id, engine, variant, exported: false, passed: false, ms: {} };
  const input = edit ? task.edited : task.input;
  const start = performance.now();
  let stage = 'export';
  try {
    data.ms.adapter = exportPair(dir, engine, input);
    const model = readFileSync(join(dir, 'model.glb')), turn = readFileSync(join(dir, 'turn.glb'));
    data.exported = true;
    if (engine === 'riffglass') data.generated = measure(readFileSync(join(dir, 'main.rg'), 'utf8'));
    stage = 'glb';
    let before = performance.now();
    data.rest = await inspect(model, input, false);
    data.turn = await inspect(turn, input, true);
    assert.equal(data.rest.surface, data.turn.surface, 'Rest and animated topology differ');
    data.ms.inspect = elapsed(before);
    stage = 'viewer';
    before = performance.now();
    const { rgb, framing } = await browser.render(turn, task.camera);
    data.framing = framing;
    data.ms.viewer = elapsed(before);
    stage = 'encode';
    before = performance.now();
    encode(dir, rgb);
    data.ms.encode = elapsed(before);
    stage = 'decode';
    before = performance.now();
    data.mp4 = decode(dir, rgb);
    data.ms.decode = elapsed(before);
    if (edit) {
      stage = 'revision';
      assert(initial?.passed, 'Initial delivery unavailable');
      checkRevision(initial, data);
    }
    if (block === 1) poster(rgb, dir);
    data.passed = true;
  } catch (error) {
    data.failure = { stage, message: sanitized(error) };
  }
  data.ms.total = elapsed(start);
  report.trials.push(data);
  save();
  console.log(path, data.passed ? 'pass' : data.failure, data.ms.total + 'ms');
  return data;
}

function compare(first, second) {
  if (!first.passed || !second.passed) return { first: first.path, second: second.path, matched: false, incomplete: true };
  const matches = {
    model: first.rest.sha256 === second.rest.sha256, animation: first.turn.sha256 === second.turn.sha256,
    sourceFrames: first.framing.rgb === second.framing.rgb, movie: first.mp4.sha256 === second.mp4.sha256,
    decodedFrames: first.mp4.decoded === second.mp4.decoded,
  };
  return { first: first.path, second: second.path, matched: Object.values(matches).every(Boolean), matches };
}

let browser;
try {
  browser = await viewer(values.chrome);
  environment.viewer = browser.profile;
  save();
  for (const block of [1, 2]) {
    for (const [offset, task] of tasks.entries()) {
      for (const engine of [...engines.slice(offset), ...engines.slice(0, offset)]) {
        const initial = await attempt(browser, block, task, engine, false);
        await attempt(browser, block, task, engine, true, initial);
      }
    }
  }
  assert.equal(report.trials.length, 36);
  report.repeats = report.trials.slice(0, 18).map((r, i) => compare(r, report.trials[i + 18]));
  if (!report.repeats.every(r => r.matched)) process.exitCode = 1;
} catch (error) {
  report.stopped = sanitized(error);
  process.exitCode = 1;
  console.error(report.stopped);
} finally {
  save();
  await browser?.close();
}
