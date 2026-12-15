// Package only the two complete, frozen sessions. No model calls or renders.
// Usage: node pack.mjs NEW_FOLDER FROZEN_DIR SESSION_1.5B SESSION_7B
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { digest, frozenEngine, json, replay } from './replay.mjs';
import { models, products, reader, reference, session, slot, textFile, validate, verify } from './verify.mjs';
import { describe } from './summary.mjs';
import { sheets } from './sheets.mjs';

// Reject suspicious local records for manual review. Never rewrite them.
function reviewed(bytes) {
  const text = bytes.toString('utf8');
  assert.ok(Buffer.from(text).equals(bytes));
  assert.doesNotMatch(text, /(?:^|[\s"'(=:])(?:\/(?:dev|home|tmp|mnt|workspace|root)\/|[a-z]:[\\/]|~[\\/])|:\/\/|\.gguf|\.abandoned|api[_-]?key|password|private.key|bearer\s|authorization|sk-[\w-]{12,}|gh[pousr]_|github_pat_/i);
  return text;
}

const [out, engine, ...sessions] = process.argv.slice(2);
assert.ok(out && engine && sessions.length === 2, 'Use pack.mjs NEW_FOLDER FROZEN_DIR SESSION_1.5B SESSION_7B');
const inputs = models.map((name,i) => session(name, reader(sessions[i])));
const frozen = await frozenEngine(engine, reference);
const reports = {}, deliveries = {}, journals = {}, samples = {}, frameHashes = {};
const files = new Map();
const save = (file, bytes) => writeFileSync(join(out, file), bytes, { flag: 'wx', mode: 0o600 });
mkdirSync(out, { mode: 0o700 });
for (const name of [...models,'assets','frames']) mkdirSync(join(out,name));

for (const [index,name] of models.entries()) {
  const root = sessions[index], read = reader(root);
  const { results, manifest } = inputs[index];
  const r = reports[name] = JSON.parse(reviewed(results));
  reviewed(manifest);
  validate(name, r, root);
  assert.deepEqual(r.protocol, frozen.protocol);
  save(name + '/manifest.json', manifest);
  save(name + '/results.json', results);
  for (const c of r.cases) {
    const parent = c.parent && r.cases.find(p => p.task === c.parent && p.mode === c.mode).attempts.at(-1);
    for (const [i,a] of c.attempts.entries()) {
      const folder = slot(c,i), load = file => read(folder + '/' + file);
      assert.equal(load('attempt.json').toString(), json(a));
      for (const [file, hash] of Object.entries(a.evidence)) {
        if (Object.values(products).includes(file)) continue;
        assert.match(file, textFile);
        const bytes = load(file);
        assert.equal(digest(bytes), hash);
        journals[hash] = reviewed(bytes);
      }
      replay(c, i, parent, file => journals[a.evidence[file]], frozen);
      for (const sample of a.check.samples ?? []) {
        assert.ok(Number.isInteger(sample.frame));
        const bytes = load('project/sample-' + sample.frame + '.png');
        assert.equal(digest(bytes), sample.sha256);
        samples[sample.sha256] = bytes.toString('base64');
      }
      if (!a.check.passed) continue;
      const entry = deliveries[name + '/' + c.task + '/' + c.mode] = {};
      for (const [kind,file] of Object.entries(products)) {
        const bytes = load(file), hash = digest(bytes);
        assert.equal(hash, a.check[kind].sha256);
        if (kind === 'source') reviewed(bytes);
        if (!files.has(hash)) {
          const path = 'assets/' + [name,c.task,c.mode].join('-') + file.slice(file.lastIndexOf('.'));
          save(path, bytes);
          files.set(hash, path);
        }
        entry[kind] = files.get(hash);
      }
      const cache = 'project/build/_frames/';
      const dirs = readdirSync(join(root, folder, cache));
      assert.equal(dirs.length, 1);
      assert.match(dirs[0], /^[0-9a-f]+$/);
      const hashes = Array.from({ length:48 }, (_,n) => {
        const file = cache + dirs[0] + '/frame-' + String(n).padStart(6,'0') + '.png';
        const sha = digest(load(file));
        assert.equal(load(file + '.sha256').toString().trim(), sha);
        return sha;
      });
      assert.equal(digest(hashes.join('')), a.check.mp4.frameDigest);
      frameHashes[a.check.mp4.frameDigest] = hashes;
    }
  }
}
save('journals.json.gz', gzipSync(json({ journals, samples, frameHashes }), { level: 9 }));
const panels = sheets(reports, samples, null, save, digest);
save('summary.json', json(describe(reports, reference, deliveries, panels)));
console.log(await verify({ directory: out, engine }));
