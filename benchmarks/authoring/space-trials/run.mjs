import assert from 'node:assert/strict';
import { hash } from '../../../src/project.mjs';
import { freeze as fieldFreeze } from '../field-trials/run.mjs';
import { main, manifest } from '../layout-trials/run.mjs';
import { bytes, json } from '../literal/records.mjs';
import { arms, directions, prepare } from './judge.mjs';
export { manifest, run, verify } from '../layout-trials/run.mjs';

export function freeze(revision) {
  const { cards, rules, grammar, ...protocol } = fieldFreeze(revision);
  const files = [
    'benchmarks/authoring/field-choice.mjs', 'benchmarks/authoring/field-choice-trials/native.mjs',
    ...['run', 'judge', 'summary'].map(name => 'benchmarks/authoring/layout-trials/' + name + '.mjs'),
    ...['run.mjs', 'assets.mjs', 'cases.mjs', 'judge.mjs', 'summary.mjs', 'pack.mjs', 'native.mjs',
      'PROTOCOL.md', 'AUTHORS.md'].map(name => 'benchmarks/authoring/space-trials/' + name),
    'test/space-trials.test.mjs', 'test/field-choice.test.mjs', 'test/field-choice-native.test.mjs',
    'test/part-space.test.mjs', 'test/literal-authoring.test.mjs',
  ];
  for (const path of files) protocol.components[path] = hash(bytes(new URL('../../../' + path, import.meta.url)));
  return { ...protocol, schema: 'riffglass.spaceTrials/1', directions, arms, turnsPerProfile: 24 };
}

export function checkPlan(protocol, book, digest) {
  assert.equal(hash(json(manifest(protocol, book))), digest, 'Check RIFFGLASS_SPACE_PLAN_SHA256');
}

if (import.meta.main) {
  let protocol;
  const result = await main({
    freeze: revision => (protocol = freeze(revision)),
    async prepare(bytes, digest) {
      const book = await prepare(bytes, digest);
      if (!process.argv.includes('--plan')) checkPlan(protocol, book, process.env.RIFFGLASS_SPACE_PLAN_SHA256);
      return book;
    },
  });
  process.stdout.write(json(result));
}
