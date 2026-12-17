import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openProject } from 'riffglass';
import { initializeProject } from '../src/templates.mjs';

function stage(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-stage-guard-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  const view = { mode: 'perspective', eye: [0, 1, 4], target: [0, 0, 0], size: 45 };
  const samples = Array.from({ length: 5 }, (_, i) =>
    [view, '#123456', [['boat', 0, i * 0.4 - 0.8, 0, 0, 15 * i, 1]]]);
  const box = { kind: 'box', center: [0, 0, 0], size: [1, 0.5, 0.4], color: '#ff7a00' };
  writeFileSync(join(root, 'mini.take'), JSON.stringify({
    format: 'riffglass.stage-take/1', tickRate: 4, startTick: 0, endTick: 4,
    version: 'a'.repeat(64), game: 'Mini', binding: { name: 'boat', id: 'boat' },
    scene: { assets: [[box]] }, samples, schemas: [], events: [],
  }));
  return (body, quality = {}) => {
    writeFileSync(join(root, 'main.rg'), `
input run = takeFile("mini.take")
video Film {
    ${body}
}
export Film to "mini.mp4" at rate(9, 2)
`);
    const film = openProject(root).film('Film');
    const result = film.deliver({ size: '64x64', pngOnly: true, ...quality });
    const frames = Array.from({ length: result.frames }, (_, i) => {
      const file = 'frame-' + String(i).padStart(6, '0') + '.png';
      const bytes = readFileSync(join(root, result.sequence, file));
      assert(bytes.equals(film.framePng(i, 64, 64, quality)), file);
      return bytes;
    });
    const indexed = readdirSync(join(root, 'build/_frames')).some(name => name.endsWith('.shots.json'));
    return { frames, indexed, reused: result.reusedFrames, prior: result.reusedFromRevision };
  };
}

test('stage shots retain local shutter and aim after reordering at a fractional frame rate', t => {
  const show = stage(t);
  const cut = (order, angle = 0) => show(`
    let span = seconds(2, rate(9, 2))
    let a = run.window(0s, 0.5s).interpolated().fitDuration(span).aimedAt("boat", lag = 70ms)
        .withShutterTrack([shutterKey(0s, ${angle}deg), shutterKey(span, 360deg)]).shot("first")
    let b = run.window(0.5s, 1s).interpolated().fitDuration(span).shot("second")
    sequence [${order}]
  `, { temporal: 2, shutter: 320 });
  const first = cut('a, b');
  const swapped = cut('b, a');
  assert.equal(swapped.prior, 4);
  assert.deepEqual(swapped.frames, [...first.frames.slice(2), ...first.frames.slice(0, 2)]);
  const changed = cut('b, a', 270);
  assert.equal(changed.prior, 2);
  assert.notDeepEqual(changed.frames[2], swapped.frames[2]);
});

test('a lens shot survives a whole-frame shift but misses after a fractional shift', t => {
  const show = stage(t);
  const cut = duration => show(`
    let span = seconds(2, rate(9, 2))
    let a = run.window(0s, 0.5s).fitDuration(${duration}).shot("first")
    let b = run.window(0.5s, 1s).interpolated().fitDuration(span)
        .withLens(0.6m, 2m, 4, smooth = false).shot("second")
    sequence [a, b]
  `, { temporal: 2, shutter: 360 });
  const first = cut('span');
  const moved = cut('seconds(1, rate(9, 2))');
  assert.equal(moved.prior, 2);
  assert.deepEqual(moved.frames.slice(1), first.frames.slice(2));
  const shifted = cut('250ms');
  assert.equal(shifted.reused, 0);
  assert.notDeepEqual(shifted.frames[2], moved.frames[1]);
});

test('long exact shutter times skip the optional index and still permit ordinary resume', t => {
  const show = stage(t);
  const body = `
    let tiny = 0.${'0'.repeat(600)}1s
    let keys = range(64).map(i => shutterKey(tiny + (i + 1) * 1s, 90deg))
    sequence [run.window(0s, 0.5s).withShutterTrack(keys).shot("one"), run.window(0.5s, 1s).shot("two")]
  `;
  assert.equal(show(body).indexed, false);
  assert.equal(show(body).reused, 5);
});
