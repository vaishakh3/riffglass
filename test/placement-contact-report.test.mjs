import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openProject } from 'riffglass';
import { touches } from '../benchmarks/authoring/placement/rigid-check.mjs';
import { initializeProject } from '../src/templates.mjs';

test('a capped list of gaps still requires all seven touches on the original and moved cake', t => {
  const root = mkdtempSync(join(tmpdir(), 'rg-fitted-moves-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  const source = readFileSync(new URL('../benchmarks/authoring/placement/fresh/gateau.rg', import.meta.url), 'utf8');
  writeFileSync(join(root, 'main.rg'), source);
  const sdk = openProject(root);
  const { sheetRevision } = sdk.placementSheet('Model');
  const { inspection, comparison, edits } = sdk.previewPlacement('Model', {
    sheetRevision, child: 'plaque', support: 'tier', side: 'front', keepPartSizes: true,
  }, { size: '96x96', views: ['quarter'], contacts: true, compare: true });
  const saved = comparison.saved.report;
  assert.ok(saved.contacts.shown.length && saved.contacts.shown.every(r => r.kind === 'gap'));
  assert.equal(saved.contacts.counts.touch, 7);
  const prior = touches(root, source, saved);
  assert.equal(prior.length, 7);
  assert.ok(prior.includes('cake plaque'));
  const text = edits.toReversed().reduce((s, { offset, before, after }) =>
    s.slice(0, offset) + after + s.slice(offset + before.length), source);
  const moved = touches(root, text, inspection.report);
  assert.deepEqual(moved, [...prior.filter(key => key !== 'cake plaque'), 'plaque tier'].sort());
  assert.throws(() => touches(root, source, inspection.report));
  saved.contacts.counts.touch--;
  assert.throws(() => touches(root, source, saved));
});
