import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openProject } from 'riffglass';
import { initializeProject } from '../src/templates.mjs';

function preview(t, key) {
  const directory = mkdtempSync(join(tmpdir(), 'riffglass-orbit-limits-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  initializeProject(directory, 'asset');
  // The handle forces the camera back beyond the scene limit at -30° only.
  const source = `const Model = merge([
    box(0.1m, 0.2m, 0.02m).at(9999m, 0m, 0m).namedPart("${key}"),
    box(0.15m, 0.25m, 0.01m).at(9999m, 0m, 0.3m).namedPart("cover"),
    box(0.2m, 0.2m, 0.2m).at(9996m, 0m, 0m).namedPart("handle")
])
const bearing: Angle = control(0deg, min = -180deg, max = 180deg, step = 1deg)
const length: Time = control(1s, min = 0.1s, max = 2s, step = 0.01s)
const angle: Angle = control(0deg, min = -89deg, max = 89deg, step = 1deg)
const border: Float = control(0.1, min = 0, max = 0.45, step = 0.01)
const backdrop: String = control("#182339")
const detail = Model.orbit(length, yaw = angle, start = bearing, elevation = angle,
    padding = border, aspect = 1, part = "lens", background = backdrop).shot("look")
video Film { sequence [detail] }
export Film to "film.mp4" at 1fps
`;
  const file = join(directory, 'main.rg');
  writeFileSync(file, source);
  const sdk = openProject(directory);
  const { sheetRevision } = sdk.controlSheet('Film');
  const result = sdk.previewOrbit('Film', {
    sheetRevision, shot: 'look', part: 'lens', control: 'main.rg#bearing', size: '80x80', limit: 30,
  });
  assert.equal(readFileSync(file, 'utf8'), source);
  return result;
}

test('a stale mesh key discovered during evaluation declines without a source patch', t => {
  const result = preview(t, 'other');
  assert.equal(result.status, 'declined');
  assert.match(result.reason, /missing mesh part lens/);
  assert.ok(!('after' in result));
});

test('one out-of-range camera cannot hide a safe turn in the other direction', t => {
  const result = preview(t, 'lens');
  assert.equal(result.status, 'proposed');
  const { trials, winner } = result.search;
  assert.deepEqual(trials.map(trial => trial.offset), [0, -30, 30]);
  assert.equal(trials[1].eligible, false);
  assert.match(trials[1].reason, /scene limits/);
  assert.deepEqual(trials[1].samples, []);
  assert.equal(winner, 2);
  assert.equal(result.after, '30deg');
});
