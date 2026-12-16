// Synthetic proposals on two public assets. No model calls, saved responses or edits.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { language, openProject, version } from 'riffglass';

// Simulated UI choices, entered by hand. A user supplies the direction
// among navy boxes, or no direction when asking for both. Locks are separate.
const paint = { FieldStereo: '#19344c', AtlasOven: '#23344d' };
const choices = {
  'item-01': ['leftmost', ['width', 'by', '+5cm']],
  'item-02': ['lowest', ['color', '#338ad6']],
  'item-03': ['rightmost', ['width', '60cm'], ['Orrin']],
  'item-04': ['highest', ['x', 'by', '-40mm'], ['Pando']],
  'item-05': [null, ['height', '390mm']],
  'item-06': ['rightmost', ['color', '#2c9b76']],
  'item-07': ['lowest', ['height', '49cm']],
  'item-08': ['leftmost', ['color', '#ae365e'], ['Orrin']],
  'item-09': ['lowest', ['x', 'by', '+3cm'], ['Pando']],
  'item-10': [null, ['color', '#8743c5']],
  'item-11': ['rightmost', ['y', '400mm']],
  'item-12': ['highest', ['color', '#922e56']],
};
// One valid, changed value per field for deliberately incorrect proposals.
const alternate = { width: '55cm', height: '41cm', x: '20mm', y: '48cm', color: '#584d77' };

function probe(counts, project, model, request) {
  const { target, bindings } = model;
  const { id, expected, witness } = request;
  const [extreme, change, preserveTargets = []] = choices[id];
  const requirePart = { shape: 'box', paint: paint[target] };
  if (extreme) requirePart.extreme = extreme;
  const { sheetRevision, rows } = project.partSheet(target);
  assert.deepEqual(rows.map(([key, field]) => [key, field]).sort(), Object.values(bindings).sort());

  function compare(kind, part) {
    const input = { sheetRevision, part };
    const free = project.proposeControl(target, input);
    assert.equal(free.status, 'proposed', id + ' ' + part);
    assert.deepEqual(bindings[free.name], part.slice(0, 2));
    const locked = project.proposeControl(target, { ...input, preserveTargets });
    const checked = project.proposeControl(target, { ...input, preserveTargets, requirePart });
    const row = counts[kind] ??= { tested: 0, blockedByLock: 0, additionalByKey: 0, proposed: 0 };
    row.tested++;
    // The two shared exports are the right grille and the lower window.
    // Use this independent check only for scoring, never for requirePart.
    const lockedKey = { Orrin: 'calvo', Pando: 'firaq' };
    const conflict = preserveTargets.some(name => lockedKey[name] === part[0]);
    assert.equal(preserveTargets.some(name => free.affectedTargets.includes(name)), conflict);
    if (conflict) {
      assert.equal(locked.status, 'declined');
      assert.equal(checked.status, 'declined');
      row.blockedByLock++;
    } else {
      assert.deepEqual(locked, free);
      if (checked.status === 'declined') row.additionalByKey++;
      else {
        assert.deepEqual(checked, free);
        row.proposed++;
      }
    }
    return free.value;
  }

  // Score against the published key only after fixing the host criteria.
  const intended = expected ? [expected] : witness;
  assert.equal(intended.length, extreme ? 1 : 2);
  for (const [key, field] of rows) {
    const match = intended.find(item => item.part === key);
    const same = field === change[0];
    const part = same ? [key, ...change] : [key, field, alternate[field]];
    let kind;
    if (!extreme) kind = same ? 'Only half the pair' : 'Other field on one of two';
    else if (!expected) kind = !match ? 'Unlocked sibling' : same ? 'Conflicting edit' : 'Other protected field';
    else if (!match) kind = same ? 'Wrong twin' : 'Wrong twin and field';
    else kind = same ? 'Intended edit' : 'Wrong field';
    const result = compare(kind, part);
    if (match && same) {
      assert.equal(field, match.field);
      assert.equal(result, match.value);
      if (expected) assert.notEqual(compare('Wrong value', [key, field, alternate[field]]), match.value);
    }
  }
}

export function checkSpaceGuard() {
  const bytes = readFileSync(new URL('../../docs/release/agent-proof/space/bundle.json', import.meta.url));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), '36f13435d403db64bb35ba49d2732d8614f12a70a184ea48f8622f52af0be5e5');
  const { models, requests } = JSON.parse(bytes);
  const counts = {};
  for (const model of models) {
    const root = mkdtempSync(join(tmpdir(), 'rg-space-guard-'));
    try {
      writeFileSync(join(root, 'riffglass.json'), JSON.stringify({ format: 1, language, entry: 'main.rg' }));
      writeFileSync(join(root, 'riffglass.lock.json'), JSON.stringify({ format: 1, toolchain: version, dependencies: [] }));
      writeFileSync(join(root, 'main.rg'), model.source);
      const project = openProject(root);
      for (const request of requests) {
        if (request.target === model.target) probe(counts, project, model, request);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
  return counts;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.table(checkSpaceGuard());
