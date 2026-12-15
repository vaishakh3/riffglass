// Offline development checks. Only the draft reader changes between runs.
// Compare evaluated meshes to independently specified layouts including copy
// IDs, faces, swatches, spacing and scale. No inference or writes.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { compile, reachable } from '../../src/compiler.mjs';
import { composeModel } from '../../src/model-plan.mjs';
import { core, hash } from '../../src/project.mjs';
import { partContacts } from '../../src/part-contact.mjs';

const file = process.argv[2] ? pathToFileURL(resolve(process.argv[2], 'src/brief.mjs')) : new URL('../../src/brief.mjs', import.meta.url);
const { draftModel } = await import(file);
const mast = 'A tall #225599 box mast. ';
const rungs = 'three small #ffba12 boxes rungs';
const base = 'A broad #225599 box base. ';
const pin = 'A small #ffba12 box pin';
const stud = 'A small #31ab56 box stud';
const support = (id, size, shape = 'box') => ({ id, shape, color: '#225599', size, at: [0, 0, 0] });
const block = (id, place, color = '#ffba12') => ({ id, shape: 'box', color, size: [2, 2, 2], place });
const row = (anchor, side, axis, gap) => [anchor, {
  ...block('rungs', { part: anchor.id, side }), row: { count: 3, gap, ...(axis ? { axis } : {}) },
}];
const top = support('mast', [2, 12, 2]);
const plate = support('base', [10, 5, 8]);
const right = row(top, 'right', 'y', 2.28);
const column = support('column', [1, 12], 'cylinder');
const spindle = 'A tall #225599 cylinder column. ';
const rows = [
  [mast + rungs + ' in a vertical row on the right face of the mast', right],
  [mast + 'A vertical row of ' + rungs + ' on its right face', right],
  [mast + 'On the right face of the mast, put ' + rungs + ' in a vertical row', right],
  [mast + rungs + ' on the right face of the mast', right],
  [spindle + rungs + ' in a vertical row on the back of the column', row(column, 'back', 'y', 2.28)],
  [spindle + rungs + ' on the front of the column', row(column, 'front', 'y', 2.28)],
  ['A deep #225599 box case. ' + rungs + ' in a horizontal row on the left face of the case',
    row(support('case', [3, 4, 10]), 'left', 'z', 1.4)],
  [base + rungs + ' in a horizontal row on the front face of the base', row(plate, 'front', undefined, 1.4)],
];
const siblings = ['above', 'below', 'front', 'back'].map(side => {
  const at = ['front', 'back'].includes(side) ? 'on the ' + side + ' of' : side;
  return [base + pin + ' ' + at + ' the base, shifted left. ' + stud + ' ' + at + ' the base, shifted right',
    [plate, block('pin', { part: 'base', side, align: [-0.85, 0, 0] }),
      block('stud', { part: 'base', side, align: [0.85, 0, 0] }, '#31ab56')]];
});
// A free row, a neighbor with no mounting request, a conventional shelf,
// one lateral offset and two unqualified attachments stay unchanged. The
// last two pieces still coincide. Their intended order is unknown.
const controls = [
  [rungs, [{ ...support('rungs', [2, 2, 2]), color: '#ffba12', row: { count: 3, gap: 2 } }]],
  [mast + rungs + ' to the right of the mast', row(top, 'right', undefined, 2)],
  [base + rungs + ' below the base', row(plate, 'below', undefined, 1.4)],
  [base + pin + ' above the base, shifted left', [plate, block('pin', { part: 'base', side: 'above', offset: [-0.6, 0, 0] })]],
  [base + pin + ' on the front of the base. ' + stud + ' on the front of the base', [plate,
    block('pin', { part: 'base', side: 'front' }), block('stud', { part: 'base', side: 'front' }, '#31ab56')]],
];
const ambiguous = [mast + rungs + ' on the missing box', base + rungs + ' on its left and right',
  base + rungs + ' support it from above', base + rungs + ' on its underside and left'];

function evaluate(source) {
  const program = compile('main.rg', () => source);
  const { id } = program.exports.get('Model');
  return core.createEvaluator([...reachable(program, id)]).evaluate(id);
}
function measure([phrase, parts]) {
  const text = phrase + '. Overall height 50 cm.';
  try {
    const { plan } = draftModel(text);
    const source = composeModel(plan);
    const mesh = evaluate(source);
    const expected = evaluate(composeModel({ height: 0.5, parts }));
    const { counts, unchecked } = partContacts(mesh, true);
    return { text, exact: JSON.stringify(mesh) === JSON.stringify(expected), source: hash(source), counts, unchecked };
  } catch (error) {
    if (error.code !== 'RG448') throw error;
    return { text, exact: false, refusal: error.message };
  }
}
function compare(cases) {
  const results = cases.map(measure);
  return { n: results.length, exact: results.filter(r => r.exact).length, results };
}
const refusals = ambiguous.map(text => {
  try { draftModel(text); }
  catch (error) { assert.equal(error.code, 'RG448'); return { text, refusal: error.message }; }
  return { text };
});
console.log(JSON.stringify({ reader: hash(readFileSync(file)), rows: compare(rows), siblings: compare(siblings),
  controls: compare(controls), ambiguous: { n: refusals.length, refused: refusals.filter(r => r.refusal).length, results: refusals } }, null, 2));
