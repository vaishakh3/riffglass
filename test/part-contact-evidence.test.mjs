import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = name => readFileSync(new URL('../docs/release/agent-proof/' + name, import.meta.url));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const id = r => [r.task, r.mode, r.seed].join('/');

test('contact replay accounts for every evaluated final plan, omitted pair and unchanged six-view sheet', () => {
  const { inputs, summary, rows, excluded, reference } = JSON.parse(read('contact-audit.json'));
  const selected = new Set(), skipped = new Set();
  for (const [name, digest] of Object.entries(inputs)) {
    const source = read(name + '.json');
    assert.equal(hash(source), digest);
    const visibility = JSON.parse(read(name + '-visibility.json'));
    assert.equal(visibility.input, digest);
    for (const plan of JSON.parse(source).cases) {
      if (!['plan', 'absolute', 'relative'].includes(plan.mode)) continue;
      const { check } = plan.attempts.at(-1);
      if (!check?.evaluated || !check?.samples?.length) { skipped.add(id(plan)); continue; }
      selected.add(id(plan));
      const row = rows.find(r => id(r) === id(plan));
      assert.equal(row.sourceFile, name);
      assert.equal(row.source, check.source.sha256);
      assert.equal(row.sheet, visibility.rows.find(r => r.final && id(r) === id(row)).modelSheet);
      const { contacts, parts } = row;
      const { total, checked, separatedByBounds, unchecked, counts, surfaceGroups, shown } = contacts;
      assert.equal(total, parts.length * (parts.length - 1) / 2);
      assert.equal(total, checked + separatedByBounds + unchecked);
      assert.equal(checked, Object.values(counts).reduce((a, b) => a + b, 0));
      assert.equal(!!surfaceGroups, unchecked === 0);
      if (surfaceGroups) assert.deepEqual(surfaceGroups.flat().sort((a, b) => a - b), parts.map((_, i) => i));
      assert.ok(shown.length <= 12 && shown.length <= checked && contacts.tests <= 120000);
      const bytes = Buffer.byteLength(JSON.stringify(contacts));
      assert.ok(bytes <= 4800);
      assert.equal(row.bytes.added, bytes + ',"contacts":'.length);
    }
  }
  assert.equal(selected.size, 24);
  assert.equal(rows.length, selected.size);
  assert.deepEqual(excluded.map(id).sort(), [...skipped].sort());
  for (const [field, metric] of Object.entries({ pairs: 'total', measured: 'checked', separatedByBounds: 'separatedByBounds', unchecked: 'unchecked' })) {
    assert.equal(summary[field], rows.reduce((n, r) => n + r.contacts[metric], 0));
  }
  assert.equal(summary.allRelations, rows.filter(r => !r.contacts.unchecked).length);
  assert.equal(summary.fullyChecked, rows.filter(r => r.contacts.total === r.contacts.checked).length);
  for (const row of [reference.triangle, reference.rotatedBox]) {
    assert.equal(row.pairs, 5000);
    assert.ok(row.maxDistanceError < 5e-12 && row.maxWitnessError < 1e-11);
  }
});

test('manual bench repair ties both editable assemblies, pictures and verified turntable to the review', () => {
  const { before, after, draft, result, calls } = JSON.parse(read('contact-repair.json'));
  const audit = JSON.parse(read('contact-audit.json'));
  const original = audit.rows.find(row => id(row) === 'stool/plan/17');
  assert.equal(original.source, draft.expectedSha256);
  assert.equal(original.sheet, before.sheet);
  assert.deepEqual(original.contacts, before.contacts);
  assert.deepEqual(before.contacts.surfaceGroups, [[0], [1], [2]]);
  assert.deepEqual(after.contacts.surfaceGroups, [[0, 1, 2]]);
  assert.deepEqual(before.contacts.shown.filter(r => r.parts.includes('seat')).map(r => r.distance), [0.075, 0.075]);
  assert.deepEqual(after.contacts.shown.filter(r => r.parts.includes('seat')).map(r => r.touchAxes), [['y'], ['y']]);
  for (const [stage, report] of Object.entries({ before, after })) {
    assert.equal(hash(read('contact-' + stage + '.png')), report.sheet);
    assert.equal(hash(read('contact-' + stage + '.glb')), report.glb.sha256);
    assert.equal(report.glb.errors + report.glb.warnings, 0);
    for (const { parts, gap } of report.distances) {
      const match = report.contacts.shown.find(r => r.parts.join(',') === parts.join(','));
      assert.ok(Math.abs(match.distance - gap) < 1e-7);
    }
  }
  assert.equal(hash(read('contact-turntable.mp4')), result.mp4.sha256);
  assert.equal(result.passed, true);
  assert.equal(result.mp4.frames, 48);
  assert.equal(result.mp4.comparedSamples, 96000);
  assert.equal(calls.at(-1).requestBytes, Buffer.byteLength(JSON.stringify({ ...draft, target: 'Model', previewFingerprint: after.fingerprint })));
});
