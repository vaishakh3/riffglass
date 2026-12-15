// This replay knows the published cases. Leave the original gate, judge,
// accepted artifacts and two frozen readers intact.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { compare, sha256 } from './judge.mjs';
import { draftModel } from '../../../src/brief.mjs';
import { Diagnostic } from '../../../src/diagnostic.mjs';

if (process.argv.length !== 3) throw Error('Supply the original engine archive.');
const root = process.argv[2];
const read = path => readFileSync(new URL(path, import.meta.url));
const verify = (value, digest) => { assert.equal(sha256(value), digest); return value; };
const freeze = verify(read('freeze.json'), '5436c98b6f206ef2a2e0b2d0ed86a89038e034bdc8718ffb30f010a7f6c734a9');
const seal = JSON.parse(freeze);
for (const [path, digest] of Object.entries(seal.files)) verify(read(path), digest);
verify(read('../../../src/diagnostic.mjs'), seal.diagnostic);
const published = name => read('../../../docs/release/agent-proof/face-trials/' + name);
const original = published('initial.json');
const history = JSON.parse(verify(original, '6fbe4e81c4e0dedd6c7ca16c868566163db44baeaf219343d7daaed675c21b70'));
const cases = JSON.parse(verify(published('rows.json'), history.suite));
verify(published('METHOD.md'), '5e0046c87cde79fe75dc815bdb6dcf965851818e54bca49742b635a6d6c25849');
const archived = path => readFileSync(resolve(root, path));
function tree(path) {
  return readdirSync(resolve(root, path), { withFileTypes: true }).flatMap(entry => {
    const file = path + '/' + entry.name;
    return entry.isDirectory() ? tree(file) : [file];
  });
}
const files = ['package.json', 'package-lock.json', ...tree('src'), ...tree('kernels')].sort();
verify(JSON.stringify(files.map(path => [path, sha256(archived(path))])), seal.engine);
const load = name => import(pathToFileURL(resolve(root, 'src', name + '.mjs')));
const before = { draftModel: (await load('brief')).draftModel, Diagnostic: (await load('diagnostic')).Diagnostic };
const { compile, reachable } = await load('compiler');
const engine = { compile, reachable, composeModel: (await load('model-plan')).composeModel,
  core: (await load('project')).core, graphics: (await load('artifacts')).graphics,
  partContacts: (await load('part-contact')).partContacts };
const { rows, summary: { complete, positive, negative } } = compare(cases, { before, after: { draftModel, Diagnostic } }, engine);
assert.equal(rows.length, history.rows.length);
for (const [i, row] of rows.entries()) {
  assert.equal(row.id, history.rows[i].id);
  assert.equal(row.negative, history.rows[i].negative);
  assert.deepEqual(JSON.parse(JSON.stringify(row.before)), history.rows[i].after);
}
console.log(JSON.stringify({ study: 'face-trials/development-recheck', original: sha256(original), suite: history.suite,
  engine: seal.engine, reader: sha256(read('../../../src/brief.mjs')), method: sha256(read('RECHECK.md')),
  script: sha256(read('recheck.mjs')), node: process.version, controlsReproduced: rows.length,
  complete, positive, negative, rows: rows.map(({ id, negative, before, after }) => ({
    id, negative, previous: before.pass, revised: after,
  })) }, null, 2));
