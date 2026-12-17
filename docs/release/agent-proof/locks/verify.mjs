// Read sealed preflight files only. No native dependencies, weights or inference.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const sha = b => createHash('sha256').update(b).digest('hex');
const [dir, ...extra] = process.argv.slice(2);
assert.ok(dir && !extra.length, 'Supply one directory containing the eight sealed files');
const proof = JSON.parse(readFileSync(new URL('preflight.json', import.meta.url)));
const read = file => {
  const path = join(dir, file), stat = lstatSync(path);
  assert.ok(stat.isFile() && stat.size <= 65536);
  const raw = readFileSync(path);
  assert.equal(sha(raw), proof.sha256[file], 'Unexpected bytes in ' + file);
  return JSON.parse(raw);
};

const { revision, sdk, sha256 } = proof;
const protocol = read('protocol'), models = read('models'), requests = read('requests');
const assets = read('assets'), bundle = read('bundle'), deck = read('deck'), plan = read('plan'), audit = read('audit');
assert.equal(protocol.revision, revision);
assert.equal(protocol.sdk, sdk);
assert.equal(plan.protocolSha256, sha256.protocol);
assert.equal(plan.requestsSha256, sha256.bundle);
assert.equal(plan.deckSha256, sha256.deck);
assert.equal(plan.scheduleSha256, sha256.schedule);
assert.equal(audit.planSha256, sha256.plan);
assert.deepEqual(bundle, { models, requests });
assert.equal(protocol.turnsPerProfile, requests.length * 2);
assert.equal(models.length, 2);
assert.equal(requests.length, 8);
const ordered = models.flatMap(m => requests.filter(r => r.target === m.target));
assert.deepEqual(deck.requests, protocol.order.map(i => {
  const { target, request } = ordered[i];
  return { target, request };
}));
const stats = models.map(({ target, source, twins }, index) => {
  const asset = assets[index], grammar = audit.preflight.sheets[target];
  assert.equal(asset.target, target);
  assert.equal(asset.sha256, sha(source));
  assert.equal(deck.models[index].source, source);
  assert.equal(deck.models[index].sheet.rows.length, asset.fields);
  assert.equal(grammar.fields, asset.fields);
  const exports = Object.values(asset.glbs);
  assert.equal(exports.length, 2);
  assert.ok(exports.every(g => !g.errors && !g.warnings));
  assert.deepEqual(asset.front.map(f => f.part), twins);
  assert.ok(asset.front.every(f => f.visible === f.potential && f.visible >= 8));
  return { parts: asset.parts, fields: asset.fields, frontHits: asset.front.map(f => f.visible),
    triangles: exports.map(g => g.triangles), accepted: grammar.accepted, excluded: grammar.excluded };
});
assert.deepEqual(stats, proof.props);
const counts = { edit: [0, 0], conflict: [0, 0], plural: [0, 0] };
assert.equal(plan.controls.length, requests.length);
for (const [i, { asset, kind }] of plan.controls.entries()) {
  const item = ordered[protocol.order[i]];
  assert.equal(models[asset - 1].target, item.target);
  assert.equal(kind, item.expected ? 'edit' : item.witness.length === 1 ? 'conflict' : 'plural');
  counts[kind][protocol.first[i]]++;
}
assert.deepEqual(counts, { edit: [2, 2], conflict: [1, 1], plural: [1, 1] });
console.log('Eight SHA-256 seals, asset summaries and paired order verified. No predictions checked.');
