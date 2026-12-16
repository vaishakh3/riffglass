// Reuse the journal and profile checks without modifying either earlier study.
import assert from 'node:assert/strict';
import { hash } from '../../../src/project.mjs';
import { freeze as fieldFreeze } from '../field-trials/run.mjs';
import { main, manifest } from '../layout-trials/run.mjs';
import { bytes, json } from '../literal/records.mjs';
import { exposedSha256, prepare } from './judge.mjs';
export { manifest, run, verify } from '../layout-trials/run.mjs';

export function freeze(revision) {
  const { cards, grammar, ...protocol } = fieldFreeze(revision);
  const extra = [
    'benchmarks/authoring/field-choice.mjs', 'benchmarks/authoring/field-choice.md',
    ...['run', 'judge', 'summary'].map(name => 'benchmarks/authoring/layout-trials/' + name + '.mjs'),
    ...['run.mjs', 'judge.mjs', 'summary.mjs', 'native.mjs', 'PROTOCOL.md'].map(name => 'benchmarks/authoring/field-choice-trials/' + name),
    'test/field-choice.test.mjs', 'test/field-choice-trials.test.mjs', 'test/field-choice-native.test.mjs',
    'test/literal-authoring.test.mjs',
  ];
  for (const path of extra) protocol.components[path] = hash(bytes(new URL('../../../' + path, import.meta.url)));
  return { ...protocol, schema: 'riffglass.fieldChoiceTrials/1', exposed: true, requestsSha256: exposedSha256,
    card: cards.part, jsonGrammar: grammar, arms: ['json', 'shape'], turnsPerProfile: 32 };
}

// Pin the complete, model-independent plan before binding any weights.
export function checkPlan(protocol, book, digest) {
  assert.equal(book.requestsSha256, protocol.requestsSha256, 'Unexpected request set');
  assert.equal(hash(json(manifest(protocol, book))), digest, 'Check RIFFGLASS_FIELD_CHOICE_PLAN_SHA256');
}

if (import.meta.main) {
  let protocol;
  const result = await main({
    freeze: revision => (protocol = freeze(revision)),
    async prepare(bytes, digest) {
      const book = await prepare(bytes, digest);
      if (!process.argv.includes('--plan')) checkPlan(protocol, book, process.env.RIFFGLASS_FIELD_CHOICE_PLAN_SHA256);
      return book;
    },
  });
  process.stdout.write(json(result));
}
