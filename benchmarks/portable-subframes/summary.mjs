import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { hash } from '../authoring/portable/inspect.mjs';

const folder = process.argv[2];
const read = file => readFileSync(join(folder, file));
const report = JSON.parse(read('three.json'));
const groups = {};
for (const item of report.cases) {
  const imported = JSON.parse(read('blender-' + item.id + '.json'));
  assert.equal(imported.id, item.id);
  assert.equal(imported.rows.length, item.rows.length);
  assert.equal(imported.blender, '4.3.2');
  for(const [i,row] of item.rows.entries()){
    const second = imported.rows[i];
    assert.equal(row.sha256, hash(read(row.file)));
    assert.equal(row.sha256, second.sha256);
    assert.equal(row.file, second.file);
    if (row.n <= 1) assert.equal(second.matchesArchive, true);
    const group = row.family + row.n;
    (groups[group] ??= []).push({ ...row, ...second });
  }
}
assert.equal(Object.keys(groups).length, 10);
console.log('group keys payloadBytes clipBytes passedBlender originalBlenderMm originalThreeMm interiorThreeMm interiorBlenderMm tailThreeMm tailBlenderMm');
for (const [id, rows] of Object.entries(groups)) {
  assert.equal(rows.length, 6);
  for (let i = 0; i < 6; i += 2) {
    const a = rows[i], b = rows[i + 1];
    for (const field of ['three', 'blender', 'original', 'keys', 'angularTrack']) {
      assert.deepEqual(a[field], b[field], a.file + ': ' + field + ' differs after recolor');
    }
  }
  const max = key => Math.max(...rows.map(key));
  const line = {
    id, keys: rows[0].keys, payload: rows[0].payload, bytes: rows.map(r=>r.bytes),
    blenderPassed: rows.filter(r=>r.original.passed).length,
    blenderOriginalMm: max(r=>r.original.maxVertexErrorMetres)*1000,
    threeOriginalMm: max(r=>r.threeOriginalMm),
    threeInteriorMm: max(r=>r.three.interior[0]), blenderInteriorMm: max(r=>r.blender.interior[0]),
    threeTailMm: max(r=>r.three.tail[0]), blenderTailMm: max(r=>r.blender.tail[0])
  };
  console.log(Object.values(line).map(x=>Array.isArray(x)?x.join('/'):typeof x==='number'&&!Number.isInteger(x)?x.toFixed(7):x).join(' '));
}
