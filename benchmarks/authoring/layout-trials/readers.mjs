// Score a deterministic draft, never a model call. See READER.md for scope.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { hash } from '../../../src/project.mjs';
import { prepare, score } from './judge.mjs';

const [oldDir, newDir, unseen] = process.argv.slice(2);
assert.equal(process.argv.length, 5, 'Supply trusted baseline and candidate directories and the second request file.');
const pins = {
  before: ['334598712894356a7d42ae9d231c496623df4c82', '4bc10fdd1497a5644e2f6156e65f2fa826506de7a766c64975da14a63ee8f9bf'],
  after: ['f69f41204396aa24768192afedbf3750a690fcbb', '4f526f0bbb104d908512ac710d2c4b508e0d03e4727574077301ef81b8ef024b'],
};
const read = url => readFileSync(url);
for (const [name, expected] of [
  ['judge.mjs', '9974ba3f9d95ea49c665ff7501f80062bbdd70725c9fae4048b9f618fb7f95bf'],
  ['cases.mjs', '274687f33f77ea6a7cab8f6c3685d5abcaf415384d775dfd4f42bddd32060ee0'],
]) assert.equal(hash(read(new URL(name, import.meta.url))), expected);

async function reader(dir, side) {
  const path = name => pathToFileURL(resolve(dir, 'src', name + '.mjs'));
  assert.equal(hash(read(path('brief'))), pins[side][1]);
  assert.equal(hash(read(path('diagnostic'))), '0e7509808d1ba836c0312fa6b5832a3b51c6cb5b9580407736729597e2953fc6');
  const { draftModel } = await import(path('brief'));
  const { Diagnostic } = await import(path('diagnostic'));
  return brief => {
    try {
      const { plan } = draftModel(brief);
      return { plan };
    } catch (error) {
      if (error instanceof Diagnostic && error.code === 'RG448') return { refusal: error.message };
      throw error;
    }
  };
}

const before = await reader(oldDir, 'before'), after = await reader(newDir, 'after');

async function evaluate(file, digest) {
  const bytes = read(file);
  const book = await prepare(bytes, digest);
  assert.equal(book.references.size, 6);
  for (const ref of book.references.values()) assert.equal(ref.result.status, 'pass');
  const rows = [];
  for (const { id, brief, expected } of JSON.parse(bytes)) {
    const index = book.schedule.findIndex(r => r.id === id && r.arm === 'compose');
    assert.ok(index >= 0);
    const judge = async fn => {
      const { plan, refusal } = fn(brief);
      // Reuse the frozen scoring entry point. This envelope selects the
      // completed-input branch. No token usage or timings are inferred.
      const text = JSON.stringify(plan ?? { decline: true });
      const { completed, schemaValid, ...outcome } = await score(book, index, {
        text, calls: 1, stop: 'eogToken', input: 0, output: 0, promptTokens: 0, contextMs: 0, inferenceMs: 0,
      });
      assert.ok(completed);
      return { plan, refusal, ...outcome };
    };
    rows.push({ id, kind: expected ? 'build' : 'refuse', before: await judge(before), after: await judge(after) });
  }
  const summarize = kind => {
    const set = rows.filter(r => r.kind === kind);
    const paired = (a, b) => set.filter(r =>
      (r.before.status === 'pass') === a && (r.after.status === 'pass') === b).map(r => r.id);
    const passes = side => set.filter(r => r[side].status === 'pass').length;
    return { total: set.length, before: passes('before'), after: passes('after'),
      gained: paired(false, true), lost: paired(true, false), unresolved: paired(false, false) };
  };
  const build = summarize('build'), refuse = summarize('refuse');
  const target = build.after > build.before && !build.lost.length && refuse.after === 2;
  return { requests: digest, build, refuse, target, rows };
}

const development = await evaluate(new URL('../../../docs/release/agent-proof/layout/requests.json', import.meta.url),
  '5f9eea8e8a1dcc5aad579c1597dd137734c1b2f6aaaf0f3dd3615ec6c299c555');
const independent = await evaluate(unseen, 'c3e2611bc338b0bd63e2bc15133294953257cbfda5ee223803940fc5eb630478');
console.log(JSON.stringify({
  schema: 'riffglass.assemblyReaders/1', node: process.version, pins, development, independent,
}, null, 2));
