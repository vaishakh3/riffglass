import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openProject } from 'riffglass';
import { pngPixels } from '../src/png-input.mjs';
import { hash } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

const source = `use "palette.rg"
use "spare.rg"
const face = box(1m, 1m, 0.3m).paint("#ce7823").namedPart("case")
const insert = box(0.4m, 0.5m, 0.1m).paint(enamel).place(face, "back").namedPart("key")
const Panel = merge([face, insert])
const shotLength: Time = control(2s, min = 1s, max = 4s, step = 1s)
video Spin { sequence [Panel.turntable(shotLength).shot("orbit")] }
export Panel to "panel.glb"
export Spin to "spin.mp4" at 12fps
`;
const palette = 'pub const enamel: String = control("#005396", label = "Enamel", aliases = ["Body color"], choices = [choice("Indigo", "#4255a1")])\r\n';
const request = 'Set body color to Indigo';
const selection = ['palette.rg#enamel', '#4255a1'];

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'preview-control-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  initializeProject(root, 'asset');
  const save = (path, text) => writeFileSync(join(root, path), text);
  const read = path => readFileSync(join(root, path), 'utf8');
  const disk = () => readdirSync(root).sort().map(path => [path, hash(read(path))]);
  save('main.rg', source);
  save('palette.rg', palette);
  save('spare.rg', 'pub const extra = 3\n');
  const project = openProject(root);
  const choose = (target, selection, preserveTargets = []) => ({
    sheetRevision: project.controlSheet(target).sheetRevision, selection, preserveTargets,
  });
  return { root, save, read, disk, project, choose };
}

// Decode the public sheets independently. Count only the image rectangles,
// excluding the bottom labels even when the warnings change.
function changes({ inspection, comparison }) {
  const decode = ({ png, report }) => pngPixels(png, report.width, report.height);
  const a = decode(inspection), b = decode(comparison.saved);
  const { width, tile, tiles } = inspection.report;
  return tiles.map(({ x, y }) => {
    let n = 0;
    for (let row = y; row < y + tile.height; row++) for (let col = x; col < x + tile.width; col++) {
      const offset = (row * width + col) * 4;
      if (a.readUInt32LE(offset) !== b.readUInt32LE(offset)) n++;
    }
    return n;
  });
}

test('draft an imported control, report consumers and compare only visible changes', t => {
  const { root, save, disk, project, choose } = setup(t);
  const original = disk();
  const options = { size: '128x112', views: ['back', 'front', 'quarter'], contacts: ['case', 'key'] };
  const asked = project.previewControl('Panel', request, { ...options, compare: true });
  const { inspection, comparison, ...proposal } = asked;
  assert.equal(asked.status, 'proposed');
  assert.deepEqual(proposal, project.proposeControl('Panel', request));
  assert.deepEqual(new Set(asked.affectedTargets), new Set(['Panel', 'Spin']));
  assert.deepEqual(comparison.saved, project.inspect('Panel', options));
  assert.deepEqual(changes(asked), comparison.changedPixels);
  assert.ok(comparison.changedPixels[0] > 0);
  assert.equal(comparison.changedPixels[1], 0);
  const typed = project.previewControl('Panel', choose('Panel', selection), options);
  assert.deepEqual(typed, { ...proposal, inspection });
  typed.inspection.png.fill(0);
  assert.deepEqual(disk(), original);
  save('palette.rg', palette.replace('#005396', '#4255a1'));
  assert.deepEqual(inspection, openProject(root).inspect('Panel', options));
});

test('keep the proposed film frames in order and refuse missing comparison frames', t => {
  const { project, choose, disk } = setup(t);
  const original = disk();
  const adjust = seconds => choose('Spin', ['main.rg#shotLength', seconds]);
  for (const sample of [{ count: 4 }, { frames: [11, 0, 3] }]) {
    const options = Object.freeze({ size: '160x96', shot: 'orbit', compare: true, ...sample });
    const result = project.previewControl('Spin', adjust(1), options);
    assert.equal(result.status, 'proposed');
    const frames = result.inspection.report.tiles.map(tile => tile.frame);
    assert.equal(result.inspection.report.frames, 12);
    assert.deepEqual(result.comparison.saved, project.inspect('Spin', { size: options.size, shot: 'orbit', frames }));
    assert.deepEqual(changes(result), result.comparison.changedPixels);
    assert.equal(result.comparison.changedPixels[frames.indexOf(0)], 0);
    assert.ok(result.comparison.changedPixels.some(x => x > 0));
  }
  assert.equal(project.previewControl('Spin', adjust(4), { frames: [41] }).inspection.report.frames, 48);
  assert.throws(() => project.previewControl('Spin', adjust(4), { compare: true, count: 2 }), { code: 'RG405' });
  assert.deepEqual(disk(), original);
});

test('return refusals without evaluation, reject malformed preview options and never write', t => {
  const { project, choose, disk } = setup(t);
  const original = disk();
  for (const input of ['Leave everything alone', choose('Panel', selection, ['Spin']), choose('Panel', null)]) {
    const result = project.previewControl('Panel', input, { size: '1x1' });
    assert.equal(result.status, 'declined');
    assert.deepEqual(result, project.proposeControl('Panel', input));
  }
  for (const options of [[true], null, { compare: 1 }, { apply: true }, { frames: [0] }]) {
    assert.throws(() => project.previewControl('Panel', request, options), { code: 'RG405' });
  }
  assert.deepEqual(disk(), original);
});

test('detect same-size edits to any loaded source, manifest and lock, including the overlaid path', t => {
  const { project, choose, read, save, disk } = setup(t);
  const typed = choose('Panel', selection);
  for (const file of ['palette.rg', 'main.rg', 'spare.rg', 'riffglass.json', 'riffglass.lock.json']) {
    const prior = read(file);
    save(file, prior.replace(/[A-Za-z]/, ch => ch === 'x' ? 'y' : 'x'));
    const changed = disk();
    assert.throws(() => project.previewControl('Panel', typed), { code: 'RG411' });
    assert.deepEqual(disk(), changed);
    save(file, prior);
  }
  assert.equal(project.previewControl('Panel', typed, { views: ['back'] }).status, 'proposed');
});
