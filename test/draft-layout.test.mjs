import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkSource, composeModel, draftLayout, draftModel, layoutModel } from 'riffglass';

const mast = 'A tall #192a36 box column.';
const paired = 'Put a vertical row of 4 tiny #d85240 spheres (bulbs) on the front of the column. ' +
  'The root is column, a tall box in #192a36. Make the whole model 84cm high.';

test('the named layout preserves every byte of a supported numeric draft and can be revised', () => {
  const layout = draftLayout(paired);
  assert.deepEqual(layout, {
    height: 0.84, parts: [
      { id: 'column', shape: 'box', color: '#192a36', proportion: 'tall' },
      { id: 'bulbs', shape: 'sphere', color: '#d85240', proportion: 'tiny',
        on: 'column', side: 'front', count: 4, axis: 'y' },
    ],
  });
  const numeric = draftModel(paired).plan;
  const plan = layoutModel(layout);
  assert.deepEqual(plan, numeric);
  assert.equal(composeModel(plan), composeModel(numeric));
  layout.parts[1].count = 8;
  const revised = layoutModel(layout);
  assert.ok(revised.parts[1].size[0] < plan.parts[1].size[0]);
  assert.equal(revised.parts[1].row.count, 8);
  assert.deepEqual(revised.parts[0], plan.parts[0]);
  assert.deepEqual(checkSource(composeModel(revised)), []);
  assert.equal(draftLayout(paired).parts[1].count, 4);
});

test('layout defaults follow the numeric reader, and implicit placements and offsets cannot silently migrate', () => {
  const one = draftLayout('A #114477 sphere bead.');
  assert.deepEqual(one, { height: 1, parts: [{ id: 'bead', shape: 'sphere', color: '#114477', proportion: 'medium' }] });
  for (const brief of [
    mast + ' A #3f7339 cylinder hat.',
    mast + ' A #3f7339 cone hat above it, shifted to the left.',
    mast + ' A tiny #387262 sphere badge on the front of the column, shifted left.',
    'A deep #246875 cylinder drum. A vertical row of two small #798867 spheres marks on the left face of drum.',
    'A wide #a89573 box shelf. A pair of tall #c357bd boxes (risers) on the shelf. A wide #9876ff box lid above risers.',
    'A row of three #e77938 spheres (beads).',
  ]) {
    const draft = draftModel(brief);
    assert.deepEqual(checkSource(composeModel(draft.plan)), [], brief);
    assert.throws(() => draftLayout(brief), e => ['RG446', 'RG448'].includes(e.code), brief);
  }
  for (const v of [null, 'A cube', {}, ' ', 'x'.repeat(8193)]) {
    assert.throws(() => draftLayout(v), { code: 'RG448' });
  }
});

test('CLI can pipe compact layouts straight into layout and then compose', () => {
  const bin = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
  function run(args, input, status = 0) {
    const r = spawnSync(process.execPath, [bin, ...args], { input, encoding: 'utf8' });
    assert.equal(r.status, status, r.stderr || r.stdout);
    return status ? r.stderr : r.stdout;
  }
  const layout = run(['draft', '-', '--layout'], paired);
  const parsed = draftLayout(paired);
  assert.deepEqual(JSON.parse(layout), parsed);
  assert.deepEqual(JSON.parse(run(['draft', '-', '--json', '--layout'], paired)), { layout: parsed });
  const plan = run(['layout', '-'], layout);
  assert.equal(run(['compose', '-'], plan).trimEnd(), composeModel(draftModel(paired).plan).trimEnd());
  for (const args of [['layout', '-', '--layout'], ['draft', '-', '--layout', '--layout']]) {
    assert.match(run(args, paired, 2), /RG000/);
  }
});
