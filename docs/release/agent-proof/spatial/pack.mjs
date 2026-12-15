// Local assembly from trusted, complete deterministic reference sessions.
// Output is a new folder of files relative to spatial/. Never overwrite evidence.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync, gunzipSync } from 'node:zlib';
import { summarizeStudy } from '../../../../benchmarks/authoring/study-summary.mjs';
import { verify } from './verify.mjs';

const args = process.argv.slice(2);
const extend = args[0] === '--extend';
if (extend) args.shift();
const [output, ...data] = args;
assert.ok(output && data.length, 'Usage: node pack.mjs [--extend] NEW_FOLDER NAME=SESSION ...');
const base = dirname(fileURLToPath(import.meta.url));
const order = ['transfer-v2', 'transfer-v1', 'holdout-v2', 'pilot-v2', 'transfer-recheck', 'holdout-recheck', 'pilot-recheck'];
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const json = data => JSON.stringify(data, null, 2) + '\n';
const save = (name, bytes) => writeFileSync(join(output, name), bytes, { flag: 'wx', mode: 0o600 });
const assets = { source: 'project/main.rg', glb: 'project/build/model.glb', mp4: 'project/build/film.mp4' };
const input = new Map();
for (const pair of data) {
  const i = pair.indexOf('=');
  const run = pair.slice(0, i);
  assert.ok(i > 0 && order.includes(run) && !input.has(run) && pair.length > i + 1);
  input.set(run, realpathSync(pair.slice(i + 1)));
}

// These files are local research records. Reject suspect text for manual
// review, never redact or otherwise modify original bytes to make them pass.
function reviewed(bytes) {
  const s = bytes.toString('utf8');
  assert.ok(Buffer.from(s).equals(bytes), 'Non-UTF-8 record.');
  const paths = /(?:^|[\s"'(=:])(?:\/|[a-z]:[\\/]|~[\\/])|\\|:\/\/|[\x00-\x08\x0b-\x1f]/i;
  const credentials = /(?:secret|api[_-]?key|password|passwd|private.key|bearer\s|authorization|ssh-rsa|sk-[\w-]{12,}|gh[pousr]_|github_pat_|@\w+\.\w+)/i;
  // Embedded plans are JSON strings in the report. Allow escaped quotes only.
  if (paths.test(s.replace(/\\"/g, '"')) || credentials.test(s)) throw Error('Review record locally before sharing.');
  return s;
}

const registry = new Map();
function register(path) {
  registry.set(digest(readFileSync(join(base, path))), path);
}
for (const id of ['buoy', 'stool', 'signal']) {
  for (const ext of ['rg', 'glb', 'mp4']) register('../fixed/' + id + '.' + ext);
}
let deliveries = {}, journals = {}, frameHashes = {};
if (extend) {
  verify();
  deliveries = JSON.parse(readFileSync(join(base, 'deliveries.json')));
  ({ journals, frameHashes } = JSON.parse(gunzipSync(readFileSync(join(base, 'journals.json.gz')))));
  for (const jobs of Object.values(deliveries)) for (const entry of Object.values(jobs)) {
    for (const path of Object.values(entry)) register(path);
  }
}
mkdirSync(output, { mode: 0o700 });
mkdirSync(join(output, 'assets'));

for (const name of order) {
  if (!input.has(name)) continue;
  assert.ok(!Object.hasOwn(deliveries, name), 'Run has already been published.');
  const root = input.get(name);
  function load(path) {
    const full = join(root, path);
    assert.ok(lstatSync(full).isFile() && realpathSync(full).startsWith(root + sep));
    return readFileSync(full);
  }
  const results = load('results.json'), manifest = load('manifest.json');
  const report = JSON.parse(reviewed(results));
  reviewed(manifest);
  const [suite, version] = name.split('-');
  assert.ok(report.reference && report.complete && report.suite === suite);
  assert.equal(report.protocol.id, 'riffglass-fixed-inventory/' + (version === 'v1' ? 1 : 2));
  summarizeStudy(report, { root });
  const entries = deliveries[name] = {};
  mkdirSync(join(output, name));
  save(name + '/manifest.json', manifest);
  save(name + '/results.json', results);
  for (const c of report.cases) {
    assert.match(c.task, /^[a-z0-9]+$/);
    assert.equal(c.seed, 17);
    assert.equal(c.attempts.length, 1);
    const a = c.attempts[0];
    const folder = c.task + '-reference-17-1/';
    for (const [path, hash] of Object.entries(a.evidence)) {
      if (Object.values(assets).includes(path)) continue;
      assert.match(path, /^(?:generation\.json|proposal\.json|response\.txt|checking\.json|check\.json|timing\.jsonl)$/);
      const bytes = load(folder + path);
      assert.equal(digest(bytes), hash);
      journals[hash] = reviewed(bytes);
    }
    if (!a.check.passed) continue;
    const files = entries[c.task] = {};
    for (const [type, path] of Object.entries(assets)) {
      const bytes = load(folder + path);
      const hash = digest(bytes);
      assert.equal(hash, a.check[type].sha256);
      if (type === 'source') reviewed(bytes);
      if (!registry.has(hash)) {
        const file = 'assets/' + (version === 'v2' ? '' : version + '-') + c.task + path.slice(path.lastIndexOf('.'));
        save(file, bytes);
        registry.set(hash, file);
      }
      files[type] = registry.get(hash);
    }
    const dir = folder + 'project/build/_frames/';
    const names = readdirSync(join(root, dir));
    assert.equal(names.length, 1);
    assert.match(names[0], /^[a-f0-9]+$/);
    const ordered = Array.from({ length: 48 }, (_, i) => {
      const path = dir + names[0] + '/frame-' + String(i).padStart(6, '0') + '.png';
      const sha = digest(load(path));
      assert.equal(load(path + '.sha256').toString('ascii').trim(), sha);
      return sha;
    });
    const hash = digest(ordered.join(''));
    assert.equal(hash, a.check.mp4.frameDigest);
    frameHashes[hash] = ordered;
    for (const s of a.check.samples) {
      assert.equal(s.sha256, ordered[s.frame]);
      assert.equal(digest(load(folder + 'project/sample-' + s.frame + '.png')), s.sha256);
    }
  }
}
save('deliveries.json', json(deliveries));
save('journals.json.gz', gzipSync(json({ journals, frameHashes }), { level: 9 }));
