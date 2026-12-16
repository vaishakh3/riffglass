// Visual review, separate from the protocol. Render the evaluated Model
// export under two inspection cameras. No mesh edits or project writes.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { layoutModel } from 'riffglass';
import { encodeGlb, meshBuffers, png } from '../../../src/artifacts.mjs';
import { hash } from '../../../src/project.mjs';
import { evaluateModel, grid, inspectionSheet } from './inspection.mjs';

const [, , output] = process.argv;
assert(output?.endsWith('.png'), 'Use node benchmarks/authoring/layout/views.mjs new-sheet.png');
const cases = readFileSync(new URL('cases.json', import.meta.url));
assert.equal(hash(cases), '651f1c02dfddc7ab64978f48907b4885e1bd95903fea5c9933ddd7740e10ab1b');
const { valid } = JSON.parse(cases);
// Face bearing, then oblique bearing and elevation in degrees. Front is +Z.
const angles = {
  marquee: [0, 32, 24], comb: [0, 58, 19], roller: [90, 123, -21], seal: [0, 38, 29],
  plumb: [0, 28, 27], junction: [-90, -150, 20], finial: [0, 31, 22], parapet: [0, 18, 25],
};
const { sheet, label, pair } = inspectionSheet();

label('Eight model layouts', 40, 39, 32, '#f1f5fc');
label('Orthographic views   ·   Each view fitted separately', 1580, 41, 17, '#b9cadc', true);
const rows = [];
for (const [i, { id, layout }] of valid.entries()) {
  const plan = layoutModel(layout);
  const mesh = evaluateModel(plan);
  const size = plan.height < 0.01 ? plan.height * 1000 + ' mm' :
    plan.height < 1 ? Math.round(plan.height * 100) + ' cm' : plan.height + ' m';
  const [face, oblique, elevation] = angles[id], seen = new Set();
  const poses = [[face, 0], [oblique, elevation]];
  const views = pair({ index: i, id, mesh, size, poses }).map(({ rect, hits }) => {
    for (const key of hits.keys()) seen.add(key);
    return { rect, seen: hits.size };
  });
  const data = meshBuffers(mesh);
  const glb = editable => hash(encodeGlb(data, 'Model', undefined, { editable }));
  rows.push({ id, views, seen: seen.size, missing: mesh.filter(p => !seen.has(p.key)).map(p => p.key),
    glb: { standard: glb(false), editable: glb(true) } });
}
const bytes = png(sheet);
writeFileSync(output, bytes, { flag: 'wx' });
console.log(JSON.stringify({ sha256: hash(bytes), grid, rows }, null, 2));
