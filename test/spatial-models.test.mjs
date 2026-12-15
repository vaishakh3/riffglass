// No model, rendering, writable home or private attempt folders required.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import test from 'node:test';
import validator from 'gltf-validator';
import { verify } from '../docs/release/agent-proof/spatial-models/verify.mjs';

const base = new URL('../docs/release/agent-proof/spatial-models/', import.meta.url);
const read = file => readFileSync(new URL(file, base));
const summary = JSON.parse(read('summary.json'));

test('spatial transfer keeps all attempts and verifies journals, delivered files and final sample pixels', async () => {
  assert.equal(createHash('sha256').update(read('summary.json')).digest('hex'),
    '1319dcc28534c53d3a70a6f0666faa9d4234cbd008475e0ca5c894a94b21c0bf');
  const audit = await verify({ media: process.env.RIFFGLASS_MEDIA_TEST === '1' });
  assert.equal(audit.models, 2);
  const items = Object.values(summary.deliveries);
  assert.equal(audit.deliveries, items.length);
  for (const file of new Set(items.map(x => x.glb))) {
    const result = await validator.validateBytes(read(file));
    assert.equal(result.issues.numErrors, 0, file);
    assert.equal(result.issues.numWarnings, 0, file);
  }
});

test('spatial transfer preserves denominators, shared fallback prompts and paired outcomes', () => {
  for (const name of ['1.5b','7b']) {
    const r = JSON.parse(read(name + '/results.json'));
    const model = summary.models[name];
    assert.equal(r.cases.length, 20);
    assert.equal(r.cases.flatMap(c => c.attempts).length, model.usage.attempts);
    assert.deepEqual(model.sharedFallback, ['t3a','t3b','t4a','t4b']);
    for (const k of ['primary','alternate','revisions']) {
      const slots = r.cases.filter(c => (c.variant ?? c.track) === k);
      const pairs = summary.pairs[name + '/inventory-v-review/' + k];
      assert.equal(pairs.scheduled, k === 'revisions' ? 2 : 4);
      for (const mode of ['inventory','review']) {
        const rows = slots.filter(c => c.mode === mode);
        const group = model.groups[mode + '/' + k];
        assert.equal(group.scheduled, rows.length);
        assert.equal(group.attempted, rows.filter(c => c.attempts.length).length);
        assert.equal(group.passed, rows.filter(c => c.status === 'passed').length);
        assert.equal(group.firstPass + group.repaired, group.passed);
      }
      for (const [stage,i] of [['first',0],['final',-1]]) {
        const expected = { both: 0, leftOnly: 0, rightOnly: 0, neither: 0 };
        for (const task of new Set(slots.map(c => c.task))) {
          const winners = slots.filter(c => c.task === task && c.attempts.at(i)?.check.passed);
          expected[!winners.length ? 'neither' : winners.length === 2 ? 'both' :
            winners[0].mode === 'inventory' ? 'leftOnly' : 'rightOnly']++;
        }
        assert.deepEqual(pairs[stage], expected);
      }
    }
  }
});

test('a reserved 1.5B edit that stopped before the first chunk remains an incomplete failure', () => {
  const r = JSON.parse(read('1.5b/results.json'));
  const edit = r.cases.find(c => c.task === 't1e' && c.mode === 'review');
  assert.equal(edit.status, 'failed');
  assert.equal(edit.attempts.length, 1);
  const [a] = edit.attempts;
  assert.deepEqual([a.stop,a.promptTokens,a.calls,a.input,a.output], ['interrupted',407,null,null,null]);
  const { usage, groups } = summary.models['1.5b'];
  assert.equal(groups['review/revisions'].interrupted, 1);
  assert.equal(groups['review/revisions'].attempted, 2);
  assert.equal(groups['inventory/revisions'].blocked, 2);
  assert.equal(usage.total, null);
  assert.deepEqual(usage.lowerBound, { calls: 30, input: 20764, output: 1316, inferenceMs: 796552 });
});
