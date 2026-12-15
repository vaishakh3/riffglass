// Run only on trusted, isolated archives. The case file is data, never a
// module. Verify both snapshots, the protocol and the scorer before reading it.
import { readFileSync, readdirSync, lstatSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { compare, sha256 } from './judge.mjs';

const [before, after, file, expected] = process.argv.slice(2);
if (process.argv.length !== 6 || !/^[0-9a-f]{64}$/.test(expected)) {
  throw Error('Usage: node run.mjs BEFORE AFTER CASES CASES_SHA256');
}
const lock = readFileSync(new URL('freeze.json', import.meta.url));
const seal = JSON.parse(lock);
function check(actual, wanted, which) {
  if (actual !== wanted) throw Error('SHA-256 mismatch for ' + which);
}
for (const path of ['PROTOCOL.md', 'run.mjs', 'judge.mjs', '../../../test/face-trials.test.mjs']) {
  check(sha256(readFileSync(new URL(path, import.meta.url))), seal.files[path], path);
}
function digest(root, path) {
  const file = resolve(root, path);
  if (!lstatSync(file).isFile()) throw Error('Expected a regular file in the frozen checkout.');
  return sha256(readFileSync(file));
}
function tree(directory) {
  if (!lstatSync(resolve(after, directory)).isDirectory()) throw Error('Expected a directory in the frozen checkout.');
  return readdirSync(resolve(after, directory), { withFileTypes: true }).flatMap(entry => {
    const path = directory + '/' + entry.name;
    return entry.isDirectory() ? tree(path) : [path];
  });
}
const files = ['package.json', 'package-lock.json', ...tree('src'), ...tree('kernels')].sort();
check(sha256(JSON.stringify(files.map(path => [path, digest(after, path)]))), seal.engine, 'shared engine');
for (const [arm, root] of Object.entries({ before, after })) {
  check(digest(root, 'src/brief.mjs'), seal[arm].reader, arm);
  check(digest(root, 'src/diagnostic.mjs'), seal.diagnostic, arm + ' diagnostic');
}
function load(root, name) { return import(pathToFileURL(resolve(root, 'src', name + '.mjs'))); }
async function reader(root) {
  return { draftModel: (await load(root, 'brief')).draftModel, Diagnostic: (await load(root, 'diagnostic')).Diagnostic };
}
const readers = { before: await reader(before), after: await reader(after) };
const { compile, reachable } = await load(after, 'compiler');
const { composeModel } = await load(after, 'model-plan');
const { core } = await load(after, 'project');
const { graphics } = await load(after, 'artifacts');
const { partContacts } = await load(after, 'part-contact');
const engine = { compile, reachable, composeModel, core, graphics, partContacts };
const stat = lstatSync(file);
if (!stat.isFile() || stat.size > 12 * 1024 * 1024) throw Error('Supply a regular JSON file up to 12 MiB.');
const bytes = readFileSync(file);
check(sha256(bytes), expected, 'cases');
const cases = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
const data = compare(cases, readers, engine);
console.log(JSON.stringify({ protocol: seal.protocol, freeze: sha256(lock), suite: expected,
  node: process.version, platform: process.platform, arch: process.arch,
  before: seal.before, after: seal.after, engine: seal.engine, ...data }, null, 2));
