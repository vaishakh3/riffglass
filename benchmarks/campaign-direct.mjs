// Experiment fixtures and runtime inference follow separate code paths.
// Model turns never call the original mapping or inspect the expected plan.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { arch, cpus, platform, release } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createCampaign } from '../docs/examples/solstice-campaign/create.mjs';
import { hash, json, version } from '../src/project.mjs';
import { decode, grammar, prompt, system } from './campaign-direct-prompt.mjs';
import { commit, inspect, staleProbe } from './campaign-direct-state.mjs';
import { lookup, reference, score, summarize } from './campaign-direct-score.mjs';

const sources = ['campaign-direct', 'campaign-direct-state', 'campaign-direct-prompt', 'campaign-direct-score',
  'campaign', 'authoring/run-study'].map(name => 'benchmarks/' + name + '.mjs');
const repository = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const directory = 'docs/benchmarks/demos/solstice-campaign/director/';
const read = path => readFileSync(resolve(repository, path));
const cues = JSON.parse(read(directory + 'requests.json'));
const seed = 17;
const elapsed = start => Math.round(performance.now() - start);
const git = (...args) => execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim();

function manifest(mode, pinned) {
  const revision = pinned ?? git('rev-parse', 'HEAD');
  assert.match(revision, /^[a-f0-9]{40}$/);
  const { trials } = JSON.parse(read('benchmarks/authoring/briefs.json'));
  const { context, temperature, topK, topP, secondsPerAttempt, inputTokensPerAttempt, outputTokensPerAttempt } = trials;
  const files = [...sources, 'benchmarks/authoring/briefs.json', directory + 'requests.json',
    'src/control-value.mjs', 'src/mcp/project-service.mjs', 'src/project.mjs', 'package-lock.json',
    'docs/examples/solstice.rg', ...['create.mjs', 'brief.rg', 'bottle.rg', 'studio.rg', 'main.rg', 'variants.json']
      .map(file => 'docs/examples/solstice-campaign/' + file)];
  return { format: 'riffglass.campaign-direct/1', mode, revision, revisionSource: pinned ? 'supplied' : 'checkout',
    sources: Object.fromEntries(files.map(file => [file, hash(read(file))])),
    versions: { node: process.version, riffglass: version }, os: { platform: platform(), release: release(), arch: arch(), cpu: cpus()[0].model },
    settings: { seed, context, temperature, topK, topP, secondsPerAttempt, inputTokensPerAttempt, outputTokensPerAttempt,
      freshContext: true, attemptsPerCue: 1, fallback: false, rendering: false }, system, cues };
}

async function live(tools, weights) {
  // Resolve and hash the approved GGUF once. No arbitrary executable,
  // plugin or model name argument. Both functions use the very same path.
  const path = realpathSync(weights);
  const { bindingFor, inference } = await import('./authoring/run-study.mjs');
  const binding = await bindingFor({ tools: realpathSync(tools), weights: path });
  const session = await inference(binding, path);
  return { ...session, model: { ...binding.model, ...session.info } };
}

export function classify(generation, controls) {
  if (generation.calls !== 1 || !['eogToken', 'stopGenerationTrigger', 'customStopTrigger'].includes(generation.stop)) {
    return { proposal: null, outcome: 'failed' };
  }
  const proposal = decode(generation.text, controls);
  return { proposal, outcome: !proposal ? 'invalid' : proposal.length ? 'proposed' : 'abstained' };
}

async function run(out, mode, options) {
  const started = performance.now();
  mkdirSync(out);
  const save = (file, value) => writeFileSync(join(out, file), json(value), { flag: 'wx', mode: 0o600 });
  const folder = createCampaign(join(out, 'project'));
  const original = readFileSync(join(folder, 'brief.rg'), 'utf8');
  const turns = [];
  let current = inspect(folder);
  const initial = current.state;
  const initialControls = current.controls;
  const header = manifest(mode, options.revision);
  const session = mode === 'model' ? await live(options.tools, options.weights) : null;
  const scripted = mode === 'reference' && reference(original);
  let probes = [];
  try {
    save('manifest.json', { ...header, controls: initialControls, model: session?.model ?? null });
    for (const [index, cue] of cues.entries()) {
      const begin = performance.now();
      const step = String(index + 1).padStart(2, '0');
      const { controls, state: before } = current;
      const input = { system, prompt: prompt(controls, cue), grammar: grammar(controls), seed };
      let proposed, generation;
      if (session) {
        save(step + '-input.json', input);
        const events = join(out, step + '-stream.jsonl');
        generation = await session.answer(input, event =>
          appendFileSync(events, JSON.stringify(event) + '\n', { mode: 0o600 }));
        assert.equal(generation.promptSha256, hash(input.prompt));
        save(step + '-generation.json', generation);
        proposed = classify(generation, controls);
      } else {
        const action = scripted ? scripted[index].edit : lookup(cue);
        proposed = { proposal: action, outcome: !action ? 'unmapped' : action.length ? 'proposed' : 'abstained' };
      }
      const { proposal } = proposed;
      const result = proposed.outcome === 'proposed' ? commit(folder, current, proposal) : { outcome: proposed.outcome };
      if (result.outcome === 'applied') {
        const next = inspect(folder);
        assert.equal(next.state.source, result.source);
        assert.equal(next.state.fingerprint, result.fingerprint);
        if (!probes.length) probes = staleProbe(folder, current, next);
        current = next;
      } else {
        assert.equal(hash(readFileSync(join(folder, 'brief.rg'))), before.source);
      }
      const turn = { step, cue, generation, proposal, ...result, after: current.state, elapsedMs: elapsed(begin) };
      turns.push(turn);
      save(step + '-turn.json', turn);
      console.log(step, result.outcome, turn.elapsedMs, 'ms');
    }
  } finally {
    if (session) await session.close();
  }
  // Run the oracle only after the final proposal. It cannot influence the
  // context, next state, acceptance tests or follow-up requests.
  const expected = reference(original);
  assert.equal(expected.length, turns.length);
  for (const [i, turn] of turns.entries()) {
    const before = i ? turns[i - 1].after : initial;
    turn.score = score(expected[i], turn.proposal, turn.outcome, before, turn.after);
  }
  const totals = summarize(turns);
  if (mode === 'model') {
    for (const [i, turn] of turns.entries()) turn.cumulative = summarize(turns.slice(0, i + 1)).tokens;
  }
  const summary = { ...totals, probes, wallMs: elapsed(started), maxRssKiB: process.resourceUsage().maxRSS };
  save('results.json', { mode, summary, initial, turns });
  verify(out);
  console.log(json(summary));
}

// Replay recorded decisions and accounting without inference. This checks
// internal consistency. It cannot attest how the text was generated.
export function verify(out) {
  const data = name => JSON.parse(readFileSync(join(out, name + '.json'), 'utf8'));
  const header = data('manifest');
  const { mode, initial, turns, summary } = data('results');
  assert.equal(header.mode, mode);
  assert.ok(['lookup', 'reference', 'model'].includes(mode));
  assert.deepEqual(header.cues, cues);
  assert.equal(header.system, system);
  assert.equal(turns.length, cues.length);
  const original = read('docs/examples/solstice-campaign/brief.rg').toString('utf8');
  const expected = reference(original);
  assert.equal(hash(original), initial.source);
  for (const [index, turn] of turns.entries()) {
    const previous = index ? turns[index - 1].after : initial;
    assert.equal(turn.step, String(index + 1).padStart(2, '0'));
    assert.equal(turn.cue, cues[index]);
    const { score: measured, cumulative, ...saved } = turn;
    assert.deepEqual(saved, data(turn.step + '-turn'));
    if (mode === 'model') {
      const input = data(turn.step + '-input');
      const generated = data(turn.step + '-generation');
      assert.deepEqual(generated, turn.generation);
      assert.equal(generated.promptSha256, hash(input.prompt));
      assert.equal(generated.input, generated.runtime.usedInputTokens + Number(generated.runtime.usedOutputTokens > 0));
      assert.equal(generated.output, generated.runtime.usedOutputTokens);
      assert.equal(input.seed, seed);
      assert.equal(generated.seed, seed);
      assert.equal(input.system, system);
      const controls = header.controls.map(row => ({ ...row, value: previous.values[row.key] }));
      assert.equal(input.grammar, grammar(controls));
      assert.equal(input.prompt, prompt(controls, turn.cue));
      const decoded = classify(generated, controls);
      assert.deepEqual(decoded.proposal, turn.proposal);
      if (decoded.outcome !== 'proposed') assert.equal(decoded.outcome, turn.outcome);
      assert.deepEqual(cumulative, summarize(turns.slice(0, index + 1)).tokens);
    } else {
      assert.equal(turn.generation, undefined);
      assert.deepEqual(turn.proposal, mode === 'reference' ? expected[index].edit : lookup(turn.cue));
    }
    if (turn.outcome === 'applied') {
      assert.notEqual(previous.source, turn.after.source);
      assert.equal(turn.after.values[turn.proposal[0]], turn.proposal[1]);
      assert.equal(turn.after.source, turn.source);
      assert.equal(turn.after.fingerprint, turn.fingerprint);
    } else assert.deepEqual(turn.after, previous);
    assert.deepEqual(measured, score(expected[index], turn.proposal, turn.outcome, previous, turn.after));
  }
  const { maxRssKiB, wallMs, probes, ...totals } = summary;
  assert.deepEqual(totals, summarize(turns));
  assert.deepEqual(probes, turns.some(row => row.outcome === 'applied') ? ['RG426', 'RG411'] : []);
  assert.equal(hash(readFileSync(join(out, 'project', 'brief.rg'))), turns.at(-1).after.source);
  return summary;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values, positionals: [mode, out, ...extra] } = parseArgs({ allowPositionals: true,
    options: { tools: { type: 'string' }, weights: { type: 'string' }, revision: { type: 'string' } } });
  const valid = mode === 'model' ? values.tools && values.weights :
    ['reference', 'lookup', 'verify'].includes(mode) && !values.tools && !values.weights;
  if (!valid || !out || extra.length) throw new Error('Use verify DIR, reference DIR, lookup DIR or model DIR --tools TRUSTED_NPM --weights GGUF. Optionally pass --revision SHA.');
  if (mode === 'verify') console.log(json(verify(resolve(out))));
  else await run(resolve(out), mode, values);
}
