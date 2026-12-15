// Compare equivalent facts before picking a wire format. The unit is the
// tokenizer's raw text count. A vendor may add chat framing and image costs.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { compareDefinitions } from './repetition.mjs';
import { builtins, methods } from '../../src/builtins.mjs';
import { compactReference, quickGuide, shortSignature } from '../../src/reference.mjs';
import { hash, json } from '../../src/project.mjs';

const home = resolve(process.argv[2]);
const require = createRequire(resolve(home, 'package.json'));
assert.equal(JSON.parse(readFileSync(resolve(home, 'node_modules/js-tiktoken/package.json'))).version, '1.0.21');
const tokenizer = require('js-tiktoken').getEncoding('o200k_base');
const measure = text => ({ tokens: tokenizer.encode(text, [], []).length, bytes: Buffer.byteLength(text), sha256: hash(text) });
const all = [...Object.entries(builtins), ...Object.entries(methods).flatMap(([type, group]) =>
  Object.entries(group).map(([name, fn]) => [type + '.' + name, fn]))];
const compact = all.map(([name, fn]) => shortSignature(name, fn));
const records = all.map(([name, { params, result }]) => ({
  name, params: params.map(({ name, annotation, fallback }) => ({ name, type: annotation, default: fallback?.value })), result,
}));
const tuples = records.map(({ name, params, result }) => [name, params.map(p =>
  p.default === undefined ? [p.name, p.type] : [p.name, p.type, p.default]), result]);
const probe = {};
for (const query of ['', 'object3d', 'poseKey', 'sceneShot', 'geometry', 'motion']) {
  probe[query || 'start'] = measure(JSON.stringify({ ok: true, data: compactReference(query), diagnostics: [] }));
}
const manual = /const hub = [\s\S]+?video Spin [^\r\n]+/.exec(quickGuide())[0];
const turntable = { manual: measure(manual), fitted: measure('video Spin { sequence [Rotor.turntable(3s, id = "blade")] }') };
console.log(json({ repetition: compareDefinitions(measure), turntable, tokenizer: 'js-tiktoken@1.0.21/o200k_base', functions: all.length,
  records: measure(JSON.stringify(records)), tuples: measure(JSON.stringify(tuples)),
  signatures: measure(compact.join('\n')), guide: measure(quickGuide()), probe }).trim());
