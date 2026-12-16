// Development review of published requests. Render supplied numeric plans
// verbatim, independently of any reader, score or authored Film camera.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { graphics, png } from '../../../src/artifacts.mjs';
import { partContacts } from '../../../src/part-contact.mjs';
import { hash } from '../../../src/project.mjs';
import { evaluateModel, grid, inspectionSheet } from './inspection.mjs';

const [, , input, output] = process.argv;
assert(input && output?.endsWith('.png'), 'Use node benchmarks/authoring/layout/reader-views.mjs plans.json new-sheet.png');
const source = readFileSync(input);
const plans = JSON.parse(source);
// Bearing and elevation in degrees. Opposite faces of the seed counter
// carry different rows. A side view exposes the call station's back arm.
const angles = {
  estuary: [[0, 0], [31, 34]],
  'seed-counter': [[-68, 16], [64, 27]],
  'clockwork-bird': [[0, 0], [-38, 25]],
  'call-station': [[90, 0], [-44, 19]],
  'incense-stand': [[0, 0], [32, 32]],
  'orchard-gate': [[0, 0], [35, 22]],
  footlights: [[0, 0], [33, 22]],
};
assert.deepEqual(plans.map(row => row.id), Object.keys(angles));

// The original task required single supports. Only this additional plan
// claims two touches under one lintel. Check the surfaces separately.
function checkGate(mesh) {
  const posts = ['copy1/posts', 'copy2/posts'];
  assert.deepEqual(mesh.map(p => p.key).sort(), [...posts, 'lintel', 'threshold']);
  for (const key of posts) {
    const result = partContacts(mesh, [key, 'lintel']);
    assert.equal(result.checked, 1);
    const [hit] = result.shown;
    assert.equal(hit.kind, 'touch');
    assert.deepEqual(hit.touchAxes, ['y']);
    const top = graphics.bounds(mesh.filter(p => p.key === key))[1][1];
    const bottom = graphics.bounds(mesh.filter(p => p.key === 'lintel'))[1][0];
    assert(Math.abs(top - bottom) <= hit.tolerance);
  }
  return posts;
}

const { sheet, label, pair } = inspectionSheet();
label('Six assemblies and a gate', 40, 39, 32, '#f1f5fc');
label('Published requests   ·   Development review   ·   Each orthographic view fitted separately', 1580, 41, 17, '#b9cadc', true);
let regular = 0;
const rows = plans.map(({ id, plan }) => {
  const mesh = evaluateModel(plan);
  const [lo, hi] = graphics.bounds(mesh)[1];
  assert(Math.abs(hi - lo - plan.height) < 1e-8);
  const gate = id === 'orchard-gate';
  const index = gate ? 6 : regular++;
  const size = plan.height < 1 ? Math.round(plan.height * 1000) + ' mm' : plan.height + ' m';
  const keys = mesh.map(p => p.key);
  const views = pair({ index, id, mesh, size, poses: angles[id], wide: gate })
    .map(({ bearing, elevation, rect, exposure }) => ({ bearing, elevation, rect, rays: keys.map(exposure) }));
  for (const [i, key] of keys.entries()) {
    assert(views.every(view => view.rays[i][1] >= 4), id + ' undersampled ' + key);
    assert(views.some(view => view.rays[i][0] >= 4), id + ' hidden ' + key);
  }
  return { id, keys, views, ...(gate && { lintelTouches: checkGate(mesh) }) };
});

label('Beyond the original task', 836, 970, 19, '#ffbf7b');
label('One lintel touches both posts', 836, 1014, 30, '#f1f5fc');
label('The original rules allowed one support per attachment.', 836, 1060, 20, '#b9cadc');
label('A separate surface check verifies both contacts.', 836, 1091, 20, '#b9cadc');
const bytes = png(sheet);
writeFileSync(output, bytes, { flag: 'wx' });
console.log(JSON.stringify({ review: 'development', inputSha256: hash(source), sha256: hash(bytes),
  projection: 'orthographic', grid, rays: ['visible', 'isolated'], rows }));
