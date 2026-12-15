// Replay the published typed decisions, including mistakes, without any SDK.
// Images are a separate diagnostic. The original scoring runs did not render.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createCampaign } from '../docs/examples/solstice-campaign/create.mjs';
import { compile } from '../src/compiler.mjs';
import { applyControlPatch, controlPatch } from '../src/control-value.mjs';
import { renderBrowser } from '../src/jobs.mjs';
import { hash, json, loadProject } from '../src/project.mjs';
import { inspect } from './campaign-direct-state.mjs';

const { positionals, values: { chrome, strict } } = parseArgs({ allowPositionals: true, options: {
  chrome: { type: 'string' }, strict: { type: 'boolean' },
} });
if (positionals.length !== 1) throw new Error('Pass a new directory and optionally --chrome PATH or --strict.');
const root = resolve(positionals[0]);
const base = new URL('../docs/benchmarks/demos/solstice-campaign/', import.meta.url);
const read = name => JSON.parse(readFileSync(new URL(name, base)));
const { states, runs, header } = read('director/comparison.json');
const { frame, width, height, renderer, samples } = read('steps.json');
const name = 'brief.rg';
const original = readFileSync(new URL('../docs/examples/solstice-campaign/' + name, import.meta.url), 'utf8')
  .replaceAll('\r\n', '\n');
const sources = new Map([[0, original]]);
for (const run of runs) {
  let source = original;
  for (const { after, proposal, outcome } of run.decisions) {
    if (outcome === 'applied') {
      const { declarations } = compile(name, () => source);
      const [key, value] = proposal;
      source = applyControlPatch(source, controlPatch(source, declarations.get(name + '#' + key), value));
    }
    assert.equal(hash(source), states[after].source);
    if (sources.has(after)) assert.equal(source, sources.get(after));
    sources.set(after, source);
  }
}
assert.equal(sources.size, states.length);
mkdirSync(root);
const results = [];
let profile;
for (const [index, expected] of states.entries()) {
  const label = 'state-' + String(index).padStart(2, '0');
  const path = createCampaign(join(root, label));
  writeFileSync(join(path, name), sources.get(index));
  const { state } = inspect(path);
  const sameEngine = state.fingerprint === expected.fingerprint;
  if (strict) assert.ok(sameEngine, 'Check out the recorded video engine at ' + header.revision);
  // A newer engine can produce the same scene with a different fingerprint.
  assert.deepEqual(state, { ...expected, fingerprint: state.fingerprint }, label);
  const result = { label, source: state.source, fingerprint: state.fingerprint, sameEngine };
  if (chrome) {
    const project = loadProject(path);
    const options = { size: width + 'x' + height, frame, chrome };
    const film = await renderBrowser(project, project.target('Campaign'), options);
    profile ??= film.renderer;
    assert.deepEqual(film.renderer, profile);
    if (strict) assert.deepEqual(film.renderer, renderer);
    assert.equal(film.reusedFrames, 0);
    const bytes = project.read(film.output, 4 * 1024 * 1024);
    const baseline = samples.find(row => row.brief === state.source);
    result.png = hash(bytes);
    if (baseline) {
      result.matchesOriginal = result.png === baseline.png;
      if (strict) assert.ok(result.matchesOriginal, label);
    }
    writeFileSync(join(root, label + '.png'), bytes, { flag: 'wx' });
  }
  results.push(result);
  console.log(label, state.source, result.png || 'compiled');
}
writeFileSync(join(root, 'replay.json'), json({
  referenceRevision: header.revision, ...(chrome && { frame, width, height, renderer: profile }), results,
}), { flag: 'wx' });
