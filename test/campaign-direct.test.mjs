import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { classify } from '../benchmarks/campaign-direct.mjs';
import { decode, grammar, prompt, system } from '../benchmarks/campaign-direct-prompt.mjs';
import { lookup, reference, score, summarize } from '../benchmarks/campaign-direct-score.mjs';
import { commit, inspect, staleProbe } from '../benchmarks/campaign-direct-state.mjs';
import { createCampaign } from '../docs/examples/solstice-campaign/create.mjs';
import { compile } from '../src/compiler.mjs';

const read = file => readFileSync(new URL('../docs/' + file, import.meta.url), 'utf8');
const cues = JSON.parse(read('benchmarks/demos/solstice-campaign/director/requests.json'));
const brief = read('examples/solstice-campaign/brief.rg').replaceAll('\r\n', '\n');
const expected = reference(brief);
const controls = [...compile('brief.rg', () => brief).declarations.values()].map(({ name, control }) =>
  ({ key: name, ...control }));

test('the prompt gets the current controls and one request without hidden answers', () => {
  assert.equal(controls.length, 9);
  const request = 'Set the hue of the wall.';
  const text = prompt(controls, request);
  assert.ok(text.endsWith(request));
  const language = grammar(controls);
  for (const control of controls) {
    assert.ok(text.includes(control.key + '=' + JSON.stringify(control.value)));
    assert.ok(language.includes(control.key));
  }
  const surface = [text, language, system].join('\n');
  assert.ok(!surface.includes('VÉTIVER') && !surface.includes('#642955'));
  assert.ok(cues.every(cue => !surface.includes(cue)));
  assert.equal(cues.length, 6);
  assert.deepEqual(cues.map(lookup), [...expected.slice(0, 3).map(item => item.edit), null, null, null]);
  const baseline = JSON.parse(read('benchmarks/demos/solstice-campaign/mcp.json')).runs[0];
  assert.deepEqual(expected.slice(0, 3).map(item => item.source), baseline.revisions);
  assert.equal(expected[4].source, expected[5].source);
});

test('decode only accepts a known typed action and distinguishes refusal from a bad request', () => {
  for (const { edit } of expected) assert.deepEqual(decode(JSON.stringify(edit), controls), edit);
  assert.deepEqual(decode('["runtime",10]', controls), ['runtime', 10]);
  for (const invalid of ['{}', '[1]', '[12,3]', '["__proto__",2]', '["profile","2"]', '["enamel","red"]',
    '["dusk",true,"pearl",true]', '["perfume",""]', '[] []', '["rim",{}]', '["runtime",1e999]',
    '["perfume","../file.rg"]', '["perfume","' + 'A'.repeat(257) + '"]']) assert.equal(decode(invalid, controls), null);
  const attempt = { calls: 1, stop: 'eogToken', text: '[]' };
  assert.equal(classify(attempt, controls).outcome, 'abstained');
  for (const stop of ['abort', 'error', 'input_limit', 'maxTokens']) {
    assert.equal(classify({ ...attempt, stop }, controls).outcome, 'failed');
  }
  assert.equal(classify({ ...attempt, text: 'not JSON' }, controls).outcome, 'invalid');
});

test('score counts collateral changes and preserves failed attempts in cumulative tokens', () => {
  const before = { source: 'a', values: { dusk: false }, parts: {}, objects: { sun: 'a', accents: 'a' } };
  const after = { source: expected[2].source, values: { dusk: true }, parts: {}, objects: { sun: 'b', accents: 'c' } };
  const generate = { input: 20, output: 7, runtime: { usedInputTokens: 19, usedOutputTokens: 7 },
    promptTokens: 20, responseTokens: 6, calls: 1, inferenceMs: 100, inferenceCpuMs: 150 };
  const valid = score(expected[2], ['dusk', true], 'applied', before, after);
  assert.ok(valid.success && valid.preserved && valid.stateMatches);
  const collateral = score(expected[2], ['dusk', true], 'applied', before, { ...after, camera: 'moved' });
  assert.ok(collateral.exact && !collateral.success && !collateral.preserved);
  assert.deepEqual(collateral.collateral.other, ['camera']);
  const rejected = score(expected.at(-1), ['runtime', 10], 'rejected', before, before);
  assert.ok(rejected.preserved && !rejected.success);
  const failed = score(expected.at(-1), [], 'failed', before, before);
  assert.ok(!failed.success);
  const results = [valid, collateral, rejected].map(row => ({ score: row, generation: generate }));
  const total = summarize(results);
  assert.deepEqual([total.successfulRequests, total.rejected, total.wrongMutations, total.correctPrefix], [1, 1, 1, 1]);
  assert.deepEqual(total.tokens, { input: 60, output: 21, total: 81,
    runtime: { input: 57, output: 21 }, wrappedPrompt: 60, visibleResponse: 18 });
  assert.equal(summarize([...results, { score: failed, generation: { calls: 1 } }]).tokens, null);
  assert.equal(summarize([{ score: valid }]).tokens, null);
});

test('a real revision keeps unrelated shots, sound and named geometry intact and rejects stale keys', {
  skip: process.env.RIFFGLASS_MEDIA_TEST !== '1',
}, t => {
  const home = mkdtempSync(join(tmpdir(), 'riffglass-direction-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const path = createCampaign(join(home, 'project'));
  const before = inspect(path);
  const invalid = commit(path, before, ['runtime', 10]);
  assert.deepEqual(invalid, { outcome: 'rejected', diagnostic: 'RG429' });
  const saved = commit(path, before, expected[0].edit);
  assert.equal(saved.outcome, 'applied');
  const after = inspect(path);
  assert.equal(after.state.frames, 120);
  assert.equal(Object.keys(after.state.parts).length, 8);
  assert.equal(Object.keys(after.state.objects).length, 8);
  assert.deepEqual(staleProbe(path, before, after), ['RG426', 'RG411']);
  const checked = score(expected[0], expected[0].edit, saved.outcome, before.state, after.state);
  assert.ok(checked.success && checked.stateMatches);
});
