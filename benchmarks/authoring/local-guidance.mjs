// Compare frozen first errors. No generated repairs or model inference.
// Usage: node benchmarks/authoring/local-guidance.mjs OLD_TREE [--tokens DIR]
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { compile, encodeProgram } from '../../src/compiler.mjs';
import { cases } from './call-trials/cases.mjs';
import { controls } from '../../test/fixtures/local-guidance.mjs';

const { positionals, values } = parseArgs({ allowPositionals: true, options: { tokens: { type: 'string' } } });
assert.equal(positionals.length, 1, 'Specify a trusted baseline checkout at b7bbd56.');
const before = resolve(positionals[0]);
const sha = value => createHash('sha256').update(value).digest('hex');
const file = 'main.rg';
for (const [path, hash] of [
  ['src/parser.mjs', 'b90a23e790cce9ea732ae5068ad1b5f158f16e216617dadb413ecd5d7d6d27dc'],
  ['src/compiler.mjs', 'c04c931d10df6c5ca240ee7d32bfc3530a81f0fac6075e8feaa2c68f25f0f99f'],
]) assert.equal(sha(readFileSync(join(before,path))), hash);
const { compile: legacy, encodeProgram: encodeBefore } = await import(pathToFileURL(join(before, 'src/compiler.mjs')));
const bytes = readFileSync(new URL('../../docs/release/agent-proof/pilot-1.json', import.meta.url));
assert.equal(sha(bytes), '4e5e86f2d8bd9e7902710a939d82fbb2d53da11ec5c30342f9b46f48df36efd3');
assert.equal(sha(readFileSync(new URL('./call-trials/cases.mjs', import.meta.url))),
  '2ae885e8b8624a2768d2a2710952e8071a44d6487cba12f72b37ee308fe49aa5');
const pilot = JSON.parse(bytes).cases.filter(c => c.mode === 'direct').map(({ task,seed,attempts }) => {
  const [a,b] = attempts;
  assert.equal(a.text,b.text);
  const source = a.text.replace(/^\x60{3}riffglass\n([\s\S]*)\n\x60{3}$/, '$1');
  assert.equal(sha(source), a.check.source.sha256);
  return [task + '-' + seed, source];
});
assert.equal(pilot.length, 9);
// All six valid originals retain the same compiled program and targets.
const valid = cases.map(({ id, broken, before, after }) => {
  const source = broken.replace(before, () => after);
  const old = legacy(file, () => source), current = compile(file, () => source);
  assert.deepEqual(current.exports, old.exports);
  const result = encodeProgram([...current.declarations]);
  assert.deepEqual(result, encodeBefore([...old.declarations]));
  return { id, programSha256: sha(result.language) };
});
const groups = {
  direct: pilot,
  calls: cases.map(c => [c.id,c.broken]),
  context: controls.filter(c => c[3]), absent: controls.filter(c => !c[3]),
};

let tokenizer;
if (values.tokens) {
  const local = createRequire(resolve(values.tokens, 'package.json'));
  assert.equal(JSON.parse(readFileSync(resolve(values.tokens, 'node_modules/js-tiktoken/package.json'))).version, '1.0.21');
  const { Tiktoken } = local('js-tiktoken/lite');
  tokenizer = new Tiktoken(local('js-tiktoken/ranks/o200k_base'));
}
const measure = text => ({ bytes: Buffer.byteLength(text),
  ...(tokenizer && { tokens: tokenizer.encode(text, [], []).length }) });

function observe(compiler, text) {
  try { compiler(file, () => text); }
  catch (e) {
    assert.match(e.code, /^RG[0-9]{3}$/);
    const { code, location, message } = e;
    const note = e.context?.suggestion ?? '';
    return { key: { code, location, message }, note, size: {
      note: measure(note), formatted: measure(e.format(new Map([[file,text]]))), json: measure(JSON.stringify(e)),
    } };
  }
  assert.fail('A negative fixture compiled.');
}
function compare([id, text, code, expected]) {
  const old = observe(legacy,text), current = observe(compile,text);
  assert.deepEqual(old.key, current.key);
  if (code) assert.equal(current.key.code,code);
  if (expected) assert.match(current.note,expected);
  if (expected === null) assert.equal(current.note,'');
  return { id, code: current.key.code, before: old.note, after: current.note, old: old.size, current: current.size };
}
function totals(rows, side) {
  const result = {};
  for (const row of rows) for (const [kind,sizes] of Object.entries(row[side])) {
    result[kind] ??= {};
    for (const [unit, n] of Object.entries(sizes)) result[kind][unit] = (result[kind][unit] ?? 0) + n;
  }
  return result;
}

const result = {};
for (const [key, suite] of Object.entries(groups)) {
  const rows = suite.map(compare);
  result[key] = { cases: rows.length, changed: rows.filter(r => r.before !== r.after).length,
    before: totals(rows,'old'), after: totals(rows,'current'), rows };
}
console.log(JSON.stringify({ baseline: 'b7bbd563e5a3560f1c5c371918dc2bed7cda511d',
  tokenizer: tokenizer ? 'js-tiktoken@1.0.21/o200k_base' : null, valid, groups: result },null,2));
