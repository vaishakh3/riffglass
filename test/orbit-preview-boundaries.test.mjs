import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openProject } from 'riffglass';
import { initializeProject } from '../src/templates.mjs';

function fixture(t, source) {
  const directory = mkdtempSync(join(tmpdir(), 'riffglass-bearing-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  initializeProject(directory, 'asset');
  const file = join(directory, 'main.rg');
  writeFileSync(file, source);
  const sdk = openProject(directory);
  return { sdk, file };
}

function preview(t, { x = 0, surface = '', start = 0, min = -180, max = 180 } = {}) {
  const source = `const lens = box(0.1m, 0.2m, 0.02m).paint("#189eba").namedPart("lens")
const cover = box(0.15m, 0.25m, 0.01m).at(${x}m, 0m, 0.3m).paint("#606b91")${surface}.namedPart("cover")
const Model = merge([lens, cover])
export Model to "model.glb"
const bearing: Angle = control(${start}deg, min = ${min}deg, max = ${max}deg, step = 1deg)
const duration: Time = control(1s, min = 0.1s, max = 2s, step = 0.01s)
const sweep: Angle = control(0deg, min = -180deg, max = 180deg, step = 1deg)
const height: Angle = control(0deg, min = -89deg, max = 89deg, step = 1deg)
const border: Float = control(0.1, min = 0, max = 0.45, step = 0.01)
const backdrop: String = control("#182339")
const detail = Model.orbit(duration, yaw = sweep, start = bearing, elevation = height,
    padding = border, aspect = 1, part = "lens", background = backdrop).shot("look")
video Film { sequence [detail] }
export Film to "film.mp4" at 1fps
`;
  const { sdk, file } = fixture(t, source);
  const { sheetRevision } = sdk.controlSheet('Film');
  const result = sdk.previewOrbit('Film', {
    sheetRevision, shot: 'look', part: 'lens', control: 'main.rg#bearing', size: '80x80', limit: 30,
  });
  assert.equal(readFileSync(file, 'utf8'), source);
  return result;
}

test('an exact tie keeps the first tested bearing and affects only the film', t => {
  const result = preview(t);
  assert.equal(result.status, 'proposed');
  const { trials, winner } = result.search;
  assert.deepEqual(trials.map(trial => trial.offset), [0, -30, 30]);
  assert.deepEqual(trials.map(trial => trial.eligible), [false, true, true]);
  const counts = trial => trial.samples.map(({ subject }) => [subject.visible, subject.potential]);
  assert.deepEqual(counts(trials[1]), counts(trials[2]));
  assert.equal(winner, 1);
  assert.equal(result.after, '-30deg');
  assert.deepEqual(result.affectedTargets, ['Film']);
});

test('the only 30 degree move can land exactly on a decimal control limit', t => {
  // Binary addition gives 13.600000000000001 and its negative.
  for (const sign of [1, -1]) {
    const result = preview(t, { x: -0.09 * sign, start: -16.4 * sign,
      min: sign > 0 ? -17 : -13.6, max: sign > 0 ? 13.6 : 17 });
    assert.equal(result.status, 'proposed');
    assert.deepEqual(result.search.trials.map(trial => trial.offset), [0, 30 * sign]);
    assert.equal(result.after, (13.6 * sign) + 'deg');
  }
});

test('never offer a 32 degree change under a 30 degree limit', t => {
  const result = preview(t, { start: 36000000000000000, min: 0, max: 72000000000000000 });
  assert.equal(result.status, 'declined');
  assert.ok(!('after' in result));
});

for (const surface of ['.mirroring().clear(2m)', '.waving([wave(0.2m, 0.001m)])']) {
  test('decline a cover with ' + surface + ' before measuring visibility', t => {
    const result = preview(t, { surface });
    assert.equal(result.status, 'declined');
    assert.ok(!result.search?.trials.some(trial => trial.samples.length));
    assert.ok(!('after' in result));
  });
}

test('a clear box without stored polygons or normals can still be inspected', t => {
  const { sdk } = fixture(t, `const Water = box(0.1m, 0.1m, 0.1m).mirroring().clear(2m)
video Film { sequence [Water.orbit(1s)] }
export Film to "film.mp4" at 1fps
`);
  const { report } = sdk.inspect('Film', { frames: [0], size: '64x64' });
  assert.deepEqual(report.tiles.map(tile => tile.frame), [0]);
});
