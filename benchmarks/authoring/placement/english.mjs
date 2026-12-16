// Run from a checkout of the reader being measured. Preserve every
// failure, classify semantics first and measure geometry separately.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { openProject } from 'riffglass';
import { initializeProject } from '../../../src/templates.mjs';
import { hash, loadProject } from '../../../src/project.mjs';
import { selectPlacement } from '../../../src/part-placement.mjs';

const transfer = process.argv[3] === '--transfer';
assert(process.argv.length === 3 || (transfer && process.argv.length === 4), 'Use OUTPUT [--transfer]');
const key = readFileSync(new URL(transfer ? 'transfer.json' : 'english.json', import.meta.url));
assert.equal(hash(key), transfer ? '6b52e0732f38790b2e52d0e87595c252ff73d290e9d98d09524f644aed42d749'
  : '599da6af28208cca3824bd6a15c005cfd662ec702cc3218c49c89a6232360656');
const tasks = JSON.parse(key);
const fixture = transfer ? { lamp: 't1a', camera: 'h2a', panel: 'h4b' }
  : { train: 'recheck-t4a', dispenser: 'recheck-t3a' };
assert.equal(tasks.length, transfer ? 36 : 24);
assert.equal(new Set(tasks.map(r => r.id)).size, tasks.length);
for (const name of Object.keys(fixture)) {
  const rows = tasks.filter(r => r.model === name);
  assert.equal(rows.length, 12);
  assert.equal(rows.filter(r => r.expect).length, 7);
}
const options = { compare: true, views: ['front', 'quarter', 'right', 'back'], size: '192x192' };
const dir = resolve(process.argv[2]);
mkdirSync(dir);
function inventory(root) {
  return readdirSync(root, { recursive: true, withFileTypes: true }).map(file => {
    const path = join(file.parentPath, file.name);
    return [path.slice(root.length), file.isDirectory() ? null : hash(readFileSync(path))];
  }).sort((a, b) => a[0].localeCompare(b[0]));
}

function record(task) {
  const { id, request, model } = task;
  const root = join(dir, id);
  const row = { id };
  const item = fixture[model];
  assert(Object.hasOwn(fixture, model) && /^[a-z]+-\d+$/.test(id));
  const src = readFileSync(new URL(`../../../docs/release/agent-proof/spatial/assets/${item}.rg`, import.meta.url));
  row.source = hash(src);
  initializeProject(root, 'asset');
  writeFileSync(join(root, 'main.rg'), src);
  const initial = inventory(root);
  const errors = [];
  function attempt(stage, fn) {
    try { return fn(); }
    catch (error) {
      errors.push([stage, error.code ?? error.name, error.message.replaceAll(dir, '<output>').slice(0, 200)]);
    } finally {
      if (!equal(initial, inventory(root))) errors.push([stage, 'project changed']);
    }
  }
  const target = 'Model';
  const baseline = attempt('literal', () => openProject(root).proposeControl(target, request));
  row.literal = baseline?.status === 'declined' ? null : baseline && { id: baseline.id, value: baseline.value };
  const sdk = openProject(root);
  const { sheetRevision } = sdk.placementSheet(target);
  const direction = { sheetRevision, move: request };
  const decision = attempt('read', () => {
    const files = new Map();
    const choice = selectPlacement(loadProject(root, files), files, target, direction);
    if (choice.status === 'declined') return null;
    const { child, support, side } = choice.request;
    return { child, support, side };
  });
  row.selected = decision;
  const actual = attempt('preview', () => sdk.previewPlacement(target, direction, options));
  if (actual?.status === 'proposed') {
    const { child, support, side, followers, edits, audit, fingerprint, previewFingerprint, comparison, inspection } = actual;
    row.move = { child, support, side, followers, edits, moved: audit.moved.map(({ key, delta }) => ({ key, delta })),
      contacts: audit.contacts, fingerprint, previewFingerprint, changedPixels: comparison.changedPixels,
      saved: hash(comparison.saved.png), draft: hash(inspection.png) };
    assert.deepEqual(decision, { child, support, side });
    writeFileSync(join(dir, id + '-before.png'), comparison.saved.png);
    writeFileSync(join(dir, id + '-after.png'), inspection.png);
  } else if (actual?.status === 'declined') {
    row.declined = { reason: actual.reason, ...(actual.audit && { audit: actual.audit }) };
    if (['edits', 'apply', 'inspection', 'comparison'].some(k => k in actual)) errors.push(['preview', 'unsafe refusal']);
  }
  // Only now reveal the key. The typed check starts from the original files.
  const { expect } = task;
  if (expect) {
    const typed = attempt('reference', () => openProject(root).previewPlacement(target, { sheetRevision, ...expect }, options));
    row.reference = typed?.status;
    row.matches = !!typed && equal(typed, actual);
    if (typed?.status === 'declined') row.referenceReason = typed.reason;
    if (equal(expect, decision) && !row.matches) errors.push(['comparison', 'different from typed']);
  }
  row.unchanged = equal(initial, inventory(root));
  row.errors = errors;
  return row;
}

const rows = tasks.map(task => {
  try { return record(task); }
  catch (err) {
    return { id: task.id, errors: [['exception', err.code ?? err.name, err.message.replaceAll(dir, '<output>').slice(0, 180)]] };
  }
});
const count = fn => rows.filter((r, i) => fn(r, tasks[i].expect)).length;
const positive = tasks.filter(t => t.expect).length;
const summary = {
  total: rows.length, positive, negative: rows.length - positive,
  literalEdits: count(r => !!r.literal),
  literalRefusals: count((r, e) => !e && r.literal === null && !r.errors.some(([k]) => k === 'literal')),
  exact: count((r, e) => e && !r.errors.length && equal(r.selected, e)),
  refused: count((r, e) => !e && !r.errors.length && r.selected === null && r.declined),
  wrong: count((r, e) => r.selected && !equal(r.selected, e)),
  typedPass: count(r => r.reference === 'proposed'),
  reviewed: count(r => r.matches && r.move && !r.errors.length),
  matchedDeclines: count(r => r.matches && r.reference === 'declined' && !r.errors.length),
  untouched: count(r => r.unchanged), failures: count(r => r.errors.length),
};
const data = { sha256: hash(key), options, summary, rows };
writeFileSync(join(dir, 'english.json'), JSON.stringify(data, null, 2) + '\n');
console.log(summary);
if (summary.failures || summary.exact < (transfer ? 18 : 12) || summary.refused !== (transfer ? 15 : 10) || summary.wrong) process.exitCode = 1;
