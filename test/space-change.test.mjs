import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openProject } from 'riffglass';
import { initializeProject } from '../src/templates.mjs';

// Repeat the public space-guard substitutions with independent UI inputs.
// Each row gives direction, candidate edit, designer's requirement and any lock.
// The designer uses other units or swatch case, and supplies no part keys.
const choices = {
  'item-01': ['leftmost', ['width', 'by', '+5cm'], ['width', 'by', '+50mm']],
  'item-02': ['lowest', ['color', '#338ad6'], ['color', '#338AD6']],
  'item-03': ['rightmost', ['width', '60cm'], ['width', '0.6m'], ['Orrin']],
  'item-04': ['highest', ['x', 'by', '-40mm'], ['x', 'by', '-4cm'], ['Pando']],
  'item-05': [null, ['height', '390mm'], ['height', '39cm']],
  'item-06': ['rightmost', ['color', '#2c9b76'], ['color', '#2C9B76']],
  'item-07': ['lowest', ['height', '49cm'], ['height', '490mm']],
  'item-08': ['leftmost', ['color', '#ae365e'], ['color', '#AE365E'], ['Orrin']],
  'item-09': ['lowest', ['x', 'by', '+3cm'], ['x', 'by', '+30mm'], ['Pando']],
  'item-10': [null, ['color', '#8743c5'], ['color', '#8743C5']],
  'item-11': ['rightmost', ['y', '400mm'], ['y', '0.4m']],
  'item-12': ['highest', ['color', '#922e56'], ['color', '#922E56']],
};
const alternate = { width: '55cm', height: '41cm', x: '20mm', y: '48cm', color: '#584d77' };
const navy = { FieldStereo: '#19344c', AtlasOven: '#23344d' };

test('the same 80 synthetic proposals distinguish export, part, field and value checks', t => {
  const path = new URL('../docs/release/agent-proof/space/bundle.json', import.meta.url);
  const { models, requests } = JSON.parse(readFileSync(path));
  const proposed = [0, 0, 0, 0, 0];
  for (const { target, source } of models) {
    const root = mkdtempSync(join(tmpdir(), 'rg-space-change-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    initializeProject(root, 'asset');
    writeFileSync(join(root, 'main.rg'), source);
    const project = openProject(root);
    const { sheetRevision, rows } = project.partSheet(target);
    for (const { id, target: model, expected } of requests) {
      if (model !== target) continue;
      const [extreme, change, requireChange, preserveTargets = []] = choices[id];
      const requirePart = { shape: 'box', paint: navy[target] };
      if (extreme) requirePart.extreme = extreme;

      function check(part, intended) {
        const locked = { sheetRevision, part, preserveTargets };
        const keyed = { ...locked, requirePart };
        const stages = [{ sheetRevision, part }, locked, keyed,
          { ...keyed, requireChange: [requireChange[0]] }, { ...keyed, requireChange }];
        const edits = stages.map(input => project.proposeControl(target, input));
        assert.equal(edits[0].status, 'proposed');
        for (const [i, result] of edits.entries()) {
          if (result.status === 'proposed') {
            proposed[i]++;
            if (i) assert.deepEqual(result, edits[i - 1]);
          } else if (i >= 3) assert.deepEqual(result.candidates, []);
        }
        assert.equal(edits.at(-1).status, intended ? 'proposed' : 'declined', id + ' ' + part);
        if (intended) assert.equal(edits.at(-1).value, expected.value);
      }

      // The published key scores each candidate and locates eight extra
      // wrong-value controls. It supplies none of the host requirements.
      for (const [key, field] of rows) {
        const wrongValue = [key, field, alternate[field]];
        const intended = key === expected?.part && field === expected?.field;
        check(field === change[0] ? [key, ...change] : wrongValue, intended);
        if (intended) check(wrongValue, false);
      }
    }
  }
  assert.deepEqual(proposed, [80, 68, 32, 16, 8]);
});
