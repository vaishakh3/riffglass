// Focused regressions on authored placement phrases. No model calls.
// The archived rows check replay fidelity, not new authoring success.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { graphics } from '../../src/artifacts.mjs';
import { compile, reachable } from '../../src/compiler.mjs';
import { composeModel } from '../../src/model-plan.mjs';
import { core, hash } from '../../src/project.mjs';

// Keep compilation and measurement fixed when comparing two readers.
const reader = process.argv[2] ? pathToFileURL(resolve(process.argv[2], 'src/brief.mjs')) : new URL('../../src/brief.mjs', import.meta.url);
const { draftModel } = await import(reader);
const near = (a, b) => Math.abs(a - b) < 1e-6;
function evaluate(source) {
  const program = compile('main.rg', () => source);
  const { id } = program.exports.get('Model');
  return core.createEvaluator([...reachable(program, id)]).evaluate(id);
}

const bytes = readFileSync(new URL('../../docs/release/agent-proof/fixed-15/pilot.json', import.meta.url));
assert.equal(hash(bytes), '1717fe7341cabcbeda448591134924909b3c6927802700c87b565d62bfe7ff2b');
const archive = {};
for (const { mode, attempts } of JSON.parse(bytes).cases) {
  const { plan, check } = attempts.at(-1);
  const source = composeModel(plan);
  assert.equal(hash(source), check.source.sha256);
  const mesh = evaluate(source);
  assert.equal(mesh.length, check.geometry.parts.length);
  for (const [i, part] of mesh.entries()) {
    const ref = check.geometry.parts[i];
    assert.equal(part.color.toLowerCase(), ref.color.toLowerCase());
    for (const [axis, [min, max]] of graphics.bounds([part]).entries()) {
      assert.ok(near((min + max) / 2, ref.at[axis]));
      assert.ok(near(max - min, ref.size[axis]));
    }
  }
  const row = archive[mode] ??= { matched: 0, allCentersAtY0: 0, attachments: 0, vertical: 0 };
  row.matched++;
  if (check.geometry.parts.every(p => near(p.at[1], 0))) row.allCentersAtY0++;
  for (const { place } of plan.parts) if (place) {
    row.attachments++;
    if (['above', 'below'].includes(place.side)) row.vertical++;
  }
}

// A matched pair of pins underneath a panel. Require the exact final mesh,
// including placement, count, colors, extents and editable part IDs.
const panel = 'A wide #1366bb box panel';
const pins = 'two narrow #a63a12 cylinders pins';
const expected = {
  height: 1,
  parts: [
    { id: 'panel', shape: 'box', color: '#1366bb', size: [12, 3, 5], at: [0, 0, 0] },
    { id: 'pins', shape: 'cylinder', color: '#a63a12', size: [1, 5], row: { count: 2, gap: 6.56 },
      place: { part: 'panel', side: 'below' } },
  ],
};
const correct = evaluate(composeModel(expected));
const trials = [
  panel + ' on ' + pins, panel + ' rests on ' + pins, panel + ' above ' + pins,
  panel + ' supported by ' + pins, pins + ' support ' + panel,
  panel + '. ' + pins + ' support the panel', panel + '. ' + pins + ' supporting it',
  panel + '. ' + pins + ' on the underside of the panel', panel + '. ' + pins + ' on its lower face',
  'A wide box panel (#1366bb) resting on two narrow cylinders pins (#a63a12)',
];
const controls = ['below it', 'under it', 'beneath the panel', 'underneath it'].map(end => panel + '. ' + pins + ' ' + end);
const ambiguous = ['support the panel from the left', 'support it from above', 'on its underside and left',
  'support the missing plate'].map(end => panel + '. ' + pins + ' ' + end);
function compare(phrases) {
  const results = phrases.map(text => {
    let draft;
    try { draft = draftModel(text + '.'); }
    catch (error) {
      if (error.code !== 'RG448') throw error;
      return { text, status: 'refused', message: error.message };
    }
    const actual = evaluate(composeModel(draft.plan));
    const status = JSON.stringify(actual) === JSON.stringify(correct) ? 'matched' : 'different';
    return { text, status };
  });
  const count = status => results.filter(r => r.status === status).length;
  return { n: results.length, matched: count('matched'), refused: count('refused'), results };
}
console.log(JSON.stringify({ archive, trials: compare(trials), controls: compare(controls),
  ambiguous: compare(ambiguous) }, null, 2));
