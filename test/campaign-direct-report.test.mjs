import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { classify } from '../benchmarks/campaign-direct.mjs';
import { prompt, system } from '../benchmarks/campaign-direct-prompt.mjs';
import { lookup, reference, score, summarize } from '../benchmarks/campaign-direct-score.mjs';
import { compile } from '../src/compiler.mjs';
import { controlPatch, applyControlPatch } from '../src/control-value.mjs';
import { hash } from '../src/project.mjs';

const load = name => readFileSync(new URL('../docs/' + name, import.meta.url), 'utf8');
const root = 'benchmarks/demos/solstice-campaign/director/';
const { header, states, runs } = JSON.parse(load(root + 'comparison.json'));
const initial = states[0];
const brief = load('examples/solstice-campaign/brief.rg').replaceAll('\r\n', '\n');
const expected = reference(brief);

function revision(source, [key, value]) {
  const { declarations } = compile('brief.rg', () => source);
  return applyControlPatch(source, controlPatch(source, declarations.get('brief.rg#' + key), value));
}

test('the director report uses the same six cues and retains full scene hashes', () => {
  assert.deepEqual(header.cues, JSON.parse(load(root + 'requests.json')));
  assert.equal(header.system, system);
  const journal = new URL('../docs/' + root + 'journals.zip', import.meta.url);
  assert.equal(hash(readFileSync(journal)), '8d621e65159a04af223928cbd1ea39a00df5af1a05da5352ddcab28989486876');
  assert.equal(header.settings.attemptsPerCue, 1);
  assert.equal(header.settings.fallback, false);
  assert.equal(header.cues.length, 6);
  assert.equal(header.controls.length, 9);
  assert.equal(header.revision, '9838b458d0a77a36a5031c37383f32d30235ff77');
  assert.equal(states.length, 11);
  assert.equal(initial.source, hash(brief));
  assert.equal(initial.frames, 120);
  assert.equal(initial.wav, JSON.parse(load('examples/solstice-campaign/proof.json')).editions[0].wav);
  for (const state of states) {
    for (const field of ['modules', 'frames', 'camera', 'lighting', 'wav', 'shots']) {
      assert.deepEqual(state[field], initial[field], field);
    }
    for (const id of ['floor', 'dial', 'pedestal']) assert.equal(state.objects[id], initial.objects[id]);
    for (const id of ['stopper', 'label/rim', 'label/paper', 'label/house', 'label/seal']) {
      assert.equal(state.parts[id], initial.parts[id]);
    }
    for (const key of ['parts', 'objects']) {
      assert.equal(Object.keys(state[key]).length, 8);
      for (const checksum of Object.values(state[key])) assert.match(checksum, /^[a-f0-9]{64}$/);
    }
    for (const key of ['fingerprint', 'source', 'camera', 'lighting', 'wav']) assert.match(state[key], /^[a-f0-9]{64}$/);
  }
});

test('all reported proposals, cumulative counts and scene scores follow the frozen criterion', () => {
  assert.deepEqual(runs.map(row => row.id), ['lookup', 'reference', '1.5B', '7B']);
  assert.deepEqual(runs.map(run => run.summary.successfulRequests), [3, 6, 2, 5]);
  assert.deepEqual(runs.map(run => run.summary.correctPrefix), [3, 6, 0, 1]);
  assert.deepEqual(runs.slice(2).map(run => run.summary.tokens.total), [1700, 1683]);
  assert.deepEqual(runs.slice(2).map(run => run.model.sha256), [
    'cc324af070c2ecbfd324a30884d2f951a7ff756aba85cb811a6ec436933bb046',
    '509287f78cb4d4cf6b3843734733b914b2c158e43e22a7f4bf5e963800894d3c',
  ]);
  assert.equal(runs[1].summary.sequencePassed, true);
  for (const { mode, model, summary, decisions, exceededLookup } of runs) {
    let before = initial, source = brief;
    const turns = [];
    assert.equal(decisions.length, expected.length);
    for (const [index, row] of decisions.entries()) {
      const after = states[row.after];
      const { generation } = row;
      if (mode === 'model') {
        const controls = header.controls.map(c => ({ ...c, value: before.values[c.key] }));
        assert.equal(generation.promptSha256, hash(prompt(controls, header.cues[index])));
        assert.equal(generation.seed, header.settings.seed);
        assert.equal(generation.input, generation.runtime.usedInputTokens + Number(generation.runtime.usedOutputTokens > 0));
        assert.equal(generation.output, generation.runtime.usedOutputTokens);
        const decoded = classify(generation, controls);
        assert.deepEqual(decoded.proposal, row.proposal);
        if (decoded.outcome !== 'proposed') assert.equal(row.outcome, decoded.outcome);
      } else {
        assert.equal(generation, undefined);
        assert.deepEqual(row.proposal, mode === 'lookup' ? lookup(header.cues[index]) : expected[index].edit);
      }
      if (row.outcome === 'applied') {
        source = revision(source, row.proposal);
        assert.deepEqual(after.values, { ...before.values, [row.proposal[0]]: row.proposal[1] });
      } else assert.deepEqual(before, after);
      assert.equal(after.source, hash(source));
      const measured = score(expected[index], row.proposal, row.outcome, before, after);
      for (const key of ['expected', 'success', 'exact', 'stateMatches', 'preserved']) {
        assert.deepEqual(row[key], measured[key]);
      }
      if (!measured.preserved) assert.deepEqual(row.collateral, measured.collateral);
      turns.push({ score: measured, generation });
      if (mode === 'model') assert.deepEqual(row.cumulative, summarize(turns).tokens);
      before = after;
    }
    const { probes, wallMs, maxRssKiB, ...totals } = summary;
    assert.deepEqual(probes, decisions.some(d => d.outcome === 'applied') ? ['RG426', 'RG411'] : []);
    assert.deepEqual(totals, summarize(turns));
    if (mode === 'model') {
      assert.equal(model.binding, '3.22.4');
      assert.equal(summary.modelCalls, 6);
      assert.equal(summary.fallbacks + summary.retries + summary.humanRepairs, 0);
      assert.equal(exceededLookup, summary.knownSuccesses === 3 && summary.newCueSuccesses > 0 &&
        summary.wrongMutations === 0 && summary.unchangedOutsideRequest === 6);
    }
  }
});
