// Same journal, verified model profiles, limits and CLI as layout-trials.
import { hash } from '../../../src/project.mjs';
import { bytes, json } from '../literal/records.mjs';
import { freeze as original, main } from '../layout-trials/run.mjs';
import { card, layoutGrammar } from '../typed-layout.mjs';
import { prepare } from './judge.mjs';
export { manifest, run, verify } from '../layout-trials/run.mjs';

export function freeze(revision) {
  const { grammar, cards, rules, ...protocol } = original(revision);
  const extra = [
    'benchmarks/authoring/typed-layout.mjs', 'benchmarks/authoring/typed-layout.md',
    ...['run', 'judge', 'summary'].map(name => 'benchmarks/authoring/typed-layout-trials/' + name + '.mjs'),
    'test/typed-layout.test.mjs', 'test/typed-layout-trials.test.mjs',
  ];
  for (const file of extra) protocol.components[file] = hash(bytes(new URL('../../../' + file, import.meta.url)));
  return { ...protocol, schema: 'riffglass.typedLayoutTrials/1', card, grammars: { json: grammar, fields: layoutGrammar } };
}

if (import.meta.main) process.stdout.write(json(await main({ freeze, prepare })));
